/**
 * The EmDash plugin surface: descriptor, admin entry, the registry wiring (templates, the event subscription, the
 * PrintStation), and the private admin API driven the way the station page drives it.
 */
import { registry } from "emdash-niaga-commerce-contracts";
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { createTestDb, type TestDb } from "./support/d1.js";
import { booked, fakeSource, NOW, paid, sampleOrder, sampleShipment } from "./support/samples.js";

const host = vi.hoisted(() => ({ env: {} as Record<string, unknown> }));
vi.mock("cloudflare:workers", () => ({ env: host.env }));

const { niagaAutoprint, ADMIN_PAGES, PLUGIN_ID } = await import("../src/index.js");
const { createPlugin, printStation } = await import("../src/plugin.js");
const admin = await import("../src/admin/index.js");
const { SUBSCRIBER_ID } = await import("../src/station.js");

type Route = { methods: string[]; permission: string; response?: string; handler: (ctx: unknown) => Promise<unknown> };

let db: TestDb;
let routes: Record<string, Route>;
const packer = { email: "packer@example.com", role: 20 };

const call = <T = Record<string, unknown>>(name: string, user: { email: string; role: number } | null, opts: { query?: string; input?: unknown } = {}) =>
	routes[name]!.handler({
		user: user ? { id: user.email, name: null, ...user } : null,
		request: new Request(`http://store.test/_emdash/api/plugins/${PLUGIN_ID}/${name}${opts.query ?? ""}`),
		input: opts.input ?? {},
	}) as Promise<T>;

const source = fakeSource([
	{ order: sampleOrder({ id: "1" }), shipment: sampleShipment({ shipmentId: "101" }) },
	{ order: sampleOrder({ id: "2" }), shipment: sampleShipment({ shipmentId: "102", label: { waybill: "JP4012345678" } }) },
	{ order: sampleOrder({ id: "3" }), shipment: null },
]);

beforeAll(async () => {
	db = await createTestDb({ migrate: false });
	host.env.DB = db;
	const plugin = createPlugin({ locale: "id-ID", timeZone: "Asia/Jakarta" }) as unknown as { id: string; capabilities: string[]; routes: Record<string, Route> };
	routes = plugin.routes;
	registry().documentSource = source;
});

beforeEach(() => {
	registry().documentSource = source;
});

describe("descriptor, admin entry and registry wiring", () => {
	it("points EmDash at the runtime and admin entries and lists the station and print pages", () => {
		const d = niagaAutoprint({ locale: "en-US" });
		expect(d).toMatchObject({ id: "niaga-autoprint", format: "native", entrypoint: "emdash-niaga-autoprint/runtime", adminEntry: "emdash-niaga-autoprint/admin", options: { locale: "en-US" } });
		expect(ADMIN_PAGES.map((p) => p.path)).toEqual(["/", "/print"]);
		expect(Object.keys(admin.pages).sort()).toEqual(["/", "/print"]);
		for (const C of Object.values(admin.pages)) expect(typeof C).toBe("function");
	});

	it("every route needs an EmDash login (Contributor and up) and none is raw", () => {
		for (const [name, r] of Object.entries(routes)) {
			expect(r.permission, name).toBe("content:read_drafts");
			expect(r.response, name).toBeUndefined();
		}
		expect(Object.keys(routes).sort()).toEqual(["document", "job", "print/record", "station", "station/claim", "station/complete", "station/reprint", "station/save"]);
	});

	it("registers the templates, one event subscription and the PrintStation, also when created twice", () => {
		createPlugin({});
		const r = registry();
		expect([...r.templates.keys()]).toEqual(expect.arrayContaining(["niaga.shipping_label", "niaga.packing_slip", "niaga.invoice", "niaga.packing_list", "niaga.test_sheet"]));
		const subs = r.subscriptions.filter((s) => s.subscriber === SUBSCRIBER_ID);
		expect(subs).toHaveLength(1);
		expect(subs[0]!.types).toEqual(expect.arrayContaining(["order.paid", "shipment.booked"]));
		expect(typeof printStation()?.claimNext).toBe("function");
	});

	it("refuses a subscriber-level user and a missing login", async () => {
		await expect(call("station", { email: "reader@example.com", role: 10 })).rejects.toMatchObject({ status: 403 });
		await expect(call("station", null)).rejects.toMatchObject({ status: 403 });
	});
});

describe("the station page's flow through the API", () => {
	it("creates the station, takes events from core's outbox, claims, prints and closes each document once", async () => {
		const s = await call<{ id: string; name: string }>("station/save", packer, { input: {}, query: "?lang=id" });
		expect(s.name).toBe("Komputer packing");
		await call("station/save", packer, { input: { id: s.id, name: "Meja 1", since: "2026-11-28T00:00:00.000Z" } });

		// Core's dispatcher delivers events to the subscription.
		const sub = registry().subscriptions.find((x) => x.subscriber === SUBSCRIBER_ID)!;
		for (const e of [paid("1"), paid("2"), paid("3"), booked("1", "101", "1612281234567890"), booked("2", "102", "JP4012345678")]) await sub.handle(e as never);

		const state = await call<{ pending: { key: string }[]; station: { name: string }; capabilities: Record<string, boolean> }>("station", packer, { query: `?id=${s.id}` });
		expect(state.station.name).toBe("Meja 1");
		expect(state.pending.map((p) => p.key)).toEqual(["label:101", "label:102"]);
		expect(state.capabilities).toEqual({ browser: true, printnode: false, reportToCore: true, source: true });

		const first = await call<{ job: { id: number; job_key: string }; html: string; documents: { waybill: string }[] }>("station/claim", packer, { input: { stationId: s.id } });
		expect(first.job.job_key).toBe("label:101:0");
		expect(first.html).toContain('data-code128="1612281234567890"');
		expect(first.html).toContain("@page { size: 100mm 150mm; margin: 0; }");
		// The station API closes the job and records the print in core, server side (no browser call to core).
		expect(await call("station/complete", packer, { input: { jobId: first.job.id, ok: true } })).toMatchObject({ ok: true, core: { recorded: true, printCount: 1 } });
		expect(source.prints).toEqual([{ orderId: "1", kind: "shipping_label", station: "Meja 1", reprint: false }]);
		await expect(call("station/complete", packer, { input: { jobId: first.job.id, ok: true } })).rejects.toMatchObject({ status: 409 });

		const second = await call<{ job: { id: number; job_key: string } }>("station/claim", packer, { input: { stationId: s.id } });
		expect(second.job.job_key).toBe("label:102:0");
		// A failed print is not reported.
		expect(await call("station/complete", packer, { input: { jobId: second.job.id, ok: false, error: "Printer offline" } })).toMatchObject({ core: null });
		expect(source.prints).toHaveLength(1);
		expect(await call("station/claim", packer, { input: { stationId: s.id } })).toEqual({ job: null });

		// Pause stops claims; slips on prints order 3's packing slip.
		await call("station/save", packer, { input: { id: s.id, paused: true, includeSlips: true } });
		expect(await call("station/claim", packer, { input: { stationId: s.id } })).toEqual({ job: null, paused: true });
		await call("station/save", packer, { input: { id: s.id, paused: false } });
		const slip = await call<{ job: { job_key: string }; html: string }>("station/claim", packer, { input: { stationId: s.id } });
		expect(slip.job.job_key).toBe("slip:3");
		expect(slip.html).toContain("BELUM ADA RESI");

		// Reprint from the history: the next copy says CETAK ULANG ke-2.
		const again = await call<{ job: { job_key: string; copy: number }; html: string }>("station/reprint", packer, { input: { jobId: first.job.id, stationId: s.id } });
		expect(again.job).toMatchObject({ job_key: "label:101:1", copy: 2 });
		expect(again.html).toContain("CETAK ULANG ke-2");

		const history = await call<{ recent: { job_key: string; status: string }[] }>("station", packer, { query: `?id=${s.id}` });
		expect(history.recent.map((j) => [j.job_key, j.status])).toEqual(
			expect.arrayContaining([
				["label:101:0", "printed"],
				["label:102:0", "failed"],
				["slip:3", "claimed"],
				["label:101:1", "claimed"],
			]),
		);
	});

	it("never auto prints a label core says was printed by hand, and records that as the reason", async () => {
		registry().documentSource = fakeSource([{ order: sampleOrder({ id: "7" }), shipment: sampleShipment({ shipmentId: "107", previousPrints: 1 }) }]);
		const s = await call<{ id: string }>("station/save", packer, { input: { since: NOW } });
		const sub = registry().subscriptions.find((x) => x.subscriber === SUBSCRIBER_ID)!;
		await sub.handle(booked("7", "107", "IDE701234567890") as never);
		expect(await call("station/claim", packer, { input: { stationId: s.id } })).toEqual({ job: null });
		const job = (await db.prepare("SELECT status, error FROM niaga_print_jobs WHERE job_key = 'label:107:0'").first())!;
		expect(job).toEqual({ status: "failed", error: "already_printed" });
	});

	it("the print page: documents as JSON with skip reasons, then records what it printed", async () => {
		const res = await call<{ html: string; documents: { orderId: string; shipmentId?: string }[]; skipped: { reason: string }[] }>("document", packer, { query: "?kind=shipping_label&ids=1,3&size=A4-4up" });
		expect(res.html).toContain("@page { size: 210mm 297mm; margin: 0; }");
		expect(res.documents.map((d) => d.orderId)).toEqual(["1"]);
		expect(res.skipped.map((s) => s.reason)).toEqual(["no_waybill"]);
		// Label 101 printed once (the reprint was claimed, never confirmed): the page builds copy 2.
		expect(res.html).toContain("CETAK ULANG ke-2");
		const rec = await call<{ recorded: number; jobs: { job_key: string; source: string }[] }>("print/record", packer, { input: { documents: res.documents.map((d) => ({ kind: "shipping_label", ...d })), size: "A4-4up" } });
		expect(rec).toMatchObject({ recorded: 1, jobs: [{ job_key: "label:101:2", source: "manual" }], core: [{ recorded: true }] });
		expect(source.prints.at(-1)).toEqual({ orderId: "1", kind: "shipping_label", station: packer.email, reprint: true });
		await expect(call("document", packer, { query: "?kind=bogus" })).rejects.toMatchObject({ status: 400 });
		await expect(call("document", packer, { query: "?kind=invoice&size=100x150mm&ids=1" })).rejects.toMatchObject({ status: 400 });
	});

	it("prints a test sheet without the commerce plugin, but nothing else", async () => {
		registry().documentSource = undefined;
		const r = await call<{ html: string }>("document", packer, { query: "?kind=test_sheet&size=4x6in" });
		expect(r.html).toContain("@page { size: 101.6mm 152.4mm; margin: 0; }");
		await expect(call("document", packer, { query: "?kind=shipping_label&ids=1" })).rejects.toMatchObject({ status: 412 });
	});
});
