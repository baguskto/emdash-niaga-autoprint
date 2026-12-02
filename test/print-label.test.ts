/**
 * The print queue (ported from FaRaQueen's print-label.test.ts, "automatic printing queue"): event intake from core's
 * outbox, exactly-once claims across stations, closing a job once, reprints, packing slips, the backlog, and
 * cancellations. Events are the contracts' CommerceEvent shapes, delivered at least once.
 */
import { describe, expect, it } from "vitest";
import { all, first, run } from "../src/db.js";
import { applyEvent, backlog, claimNext, completeJob, ensureSchema, labelPrints, migrate, migrationScript, pending, recentJobs, recordPrints, reprintJob, saveStation, toPrintJob } from "../src/queue/index.js";
import { createTestDb } from "./support/d1.js";
import { booked, event, LATER, NOW, paid } from "./support/samples.js";

const SINCE = NOW;

/** Paid orders 1, 2, 3; 1 and 2 booked with a waybill, 3 paid only. Station A started at NOW. */
async function setup(opts: { slips?: boolean } = {}) {
	const db = await createTestDb();
	for (const id of ["1", "2", "3"]) await applyEvent(db, paid(id, NOW), NOW);
	await applyEvent(db, booked("1", "101", "1612281234567890", LATER), LATER);
	await applyEvent(db, booked("2", "102", "JP4012345678", LATER), LATER);
	const a = await saveStation(db, { id: "station-a", name: "Meja A", includeSlips: !!opts.slips, since: SINCE }, { now: NOW });
	return { db, a };
}

describe("schema", () => {
	it("applies once, records itself in niaga_migrations beside core's, and prints a deploy script", async () => {
		const db = await createTestDb({ migrate: false });
		expect(await migrate(db)).toEqual(["autoprint:0001_print"]);
		expect(await migrate(db)).toEqual([]);
		await ensureSchema(db);
		expect(await first(db, "SELECT id FROM niaga_migrations")).toEqual({ id: "autoprint:0001_print" });
		const sql = migrationScript("2026-12-02T00:00:00.000Z");
		expect(sql).toContain("CREATE TABLE IF NOT EXISTS niaga_print_jobs");
		expect(sql).toContain("job_key TEXT NOT NULL UNIQUE");
		expect(sql).toContain("INSERT OR IGNORE INTO niaga_migrations (id, applied_at) VALUES ('autoprint:0001_print'");
		// Re-runnable: the whole script applied twice on a fresh database is harmless.
		const fresh = await createTestDb({ migrate: false });
		fresh.sqlite.exec(sql);
		fresh.sqlite.exec(sql);
		expect(await all(fresh, "SELECT id FROM niaga_migrations")).toEqual([{ id: "autoprint:0001_print" }]);
	});
});

describe("event intake (at least once)", () => {
	it("queues a slip per paid order and a label per booking, and a redelivered event changes nothing", async () => {
		const { db } = await setup();
		const again = booked("1", "101", "1612281234567890", LATER);
		expect(await applyEvent(db, again)).toBe("ignored");
		expect(await applyEvent(db, paid("1", NOW))).toBe("ignored");
		expect(await all(db, "SELECT doc_key, kind, waybill, state FROM niaga_print_queue ORDER BY doc_key")).toEqual([
			{ doc_key: "label:101", kind: "shipping_label", waybill: "1612281234567890", state: "waiting" },
			{ doc_key: "label:102", kind: "shipping_label", waybill: "JP4012345678", state: "waiting" },
			{ doc_key: "slip:1", kind: "packing_slip", waybill: null, state: "waiting" },
			{ doc_key: "slip:2", kind: "packing_slip", waybill: null, state: "waiting" },
			{ doc_key: "slip:3", kind: "packing_slip", waybill: null, state: "waiting" },
		]);
	});

	it("a booking without a waybill waits until shipment.waybill arrives", async () => {
		const { db, a } = await setup();
		await applyEvent(db, booked("3", "103", undefined, LATER));
		expect((await pending(db, { since: SINCE })).map((c) => c.key)).toEqual(["label:101", "label:102"]);
		await applyEvent(db, event("shipment.waybill", { orderId: "3", shipmentId: "103", waybill: "SPXID01320989330A" }, "2026-11-28T03:10:00.000Z"));
		expect((await pending(db, { since: SINCE })).map((c) => [c.key, c.waybill])).toEqual([
			["label:101", "1612281234567890"],
			["label:102", "JP4012345678"],
			["label:103", "SPXID01320989330A"],
		]);
		expect(a.paused).toBe(0);
	});

	it("ignores return labels and late payments flagged for the admin", async () => {
		const db = await createTestDb();
		expect(await applyEvent(db, event("shipment.booked", { orderId: "9", orderCode: "FQ-9", shipmentId: "909", provider: "mock", waybill: "RET1", kind: "return" }))).toBe("ignored");
		expect(await applyEvent(db, paid("9", NOW, { needsAttention: true }))).toBe("ignored");
		expect(await all(db, "SELECT * FROM niaga_print_queue")).toEqual([]);
	});

	it("drops a label when the shipment is cancelled or picked up, and everything of a cancelled order", async () => {
		const { db } = await setup({ slips: true });
		await applyEvent(db, event("shipment.cancelled", { orderId: "1", shipmentId: "101", reason: "wrong courier" }));
		await applyEvent(db, event("shipment.status", { orderId: "2", shipmentId: "102", status: "picked_up" }));
		await applyEvent(db, event("order.cancelled", { orderId: "3", orderCode: "FQ-3", reason: "refunded" }));
		expect(await all(db, "SELECT doc_key, state FROM niaga_print_queue ORDER BY doc_key")).toEqual([
			{ doc_key: "label:101", state: "cancelled" },
			{ doc_key: "label:102", state: "picked_up" },
			{ doc_key: "slip:1", state: "waiting" },
			{ doc_key: "slip:2", state: "waiting" },
			{ doc_key: "slip:3", state: "cancelled" },
		]);
		// Order 1's slip is printable again (its label was cancelled); order 2 has a label, so no slip.
		expect((await pending(db, { since: SINCE, slips: true })).map((c) => c.key)).toEqual(["slip:1"]);
	});
});

describe("claims", () => {
	it("claims every booked label exactly once across stations polling at the same time", async () => {
		const { db, a } = await setup();
		const stations = await Promise.all(["Meja 1", "Meja 2", "Meja 3", "Meja 4"].map((name, i) => saveStation(db, { id: `station-${i + 1}`, name, since: SINCE })));
		expect((await pending(db, { since: SINCE })).map((q) => q.orderId)).toEqual(["1", "2"]);
		// Four stations, three claims each, all in flight together.
		const claims = await Promise.all(Array.from({ length: 12 }, (_, i) => claimNext(db, { station: stations[i % 4]!, now: LATER })));
		const won = claims.filter((j) => j !== null);
		expect(won.map((j) => j!.order_id).sort()).toEqual(["1", "2"]);
		expect(won.map((j) => j!.job_key).sort()).toEqual(["label:101:0", "label:102:0"]);
		expect(await pending(db, { since: SINCE })).toEqual([]);
		expect(await claimNext(db, { station: a })).toBeNull();
	});

	it("a station that saw a candidate a moment ago cannot claim it after another station did; UNIQUE is the second guard", async () => {
		const { db, a } = await setup();
		const b = await saveStation(db, { id: "station-b", name: "Meja B", since: SINCE });
		expect(await pending(db, { since: SINCE })).toHaveLength(2);
		const byB1 = await claimNext(db, { station: b });
		const byB2 = await claimNext(db, { station: b });
		expect([byB1?.order_id, byB2?.order_id].sort()).toEqual(["1", "2"]);
		expect(await claimNext(db, { station: a })).toBeNull();
		await expect(run(db, "INSERT INTO niaga_print_jobs (job_key, kind, order_id, station, claimed_at) VALUES (?, 'shipping_label', ?, 'X', ?)", byB1!.job_key, byB1!.order_id, NOW)).rejects.toThrow(/UNIQUE/);
	});

	it("labels go before slips, oldest first, and slips only for a station that opted in", async () => {
		const { db, a } = await setup({ slips: true });
		const plain = await saveStation(db, { id: "plain", name: "Labels only", since: SINCE });
		expect(await claimNext(db, { station: plain })).toMatchObject({ kind: "shipping_label" });
		const jobs = [];
		for (let i = 0; i < 3; i++) jobs.push(await claimNext(db, { station: a }));
		expect(jobs.map((j) => (j ? [j.kind, j.order_id] : null))).toEqual([["shipping_label", "2"], ["packing_slip", "3"], null]);
		expect(await claimNext(db, { station: plain })).toBeNull();
	});

	it("skips what became printable before the station's window and offers it as a backlog", async () => {
		const { db } = await setup();
		const late = await saveStation(db, { id: "late", name: "Started later", since: "2026-11-28T04:00:00.000Z" });
		expect(await claimNext(db, { station: late })).toBeNull();
		expect((await backlog(db, late.since)).map((c) => c.orderId)).toEqual(["1", "2"]);
		// "Start from now" moves the window; a backdated window prints them.
		const back = await saveStation(db, { id: "late", since: NOW });
		expect((await claimNext(db, { station: back }))?.order_id).toBe("1");
		expect((await backlog(db, "2026-11-28T04:00:00.000Z")).map((c) => c.orderId)).toEqual(["2"]);
	});

	it("never auto prints a label printed by hand first, and never a slip once the order has a label", async () => {
		const { db, a } = await setup({ slips: true });
		await recordPrints(db, [{ kind: "shipping_label", orderId: "1", orderCode: "FQ-1", shipmentId: "101", waybill: "1612281234567890" }], { source: "manual", station: { name: "owner@example.com" } });
		await recordPrints(db, [{ kind: "packing_slip", orderId: "3" }], { source: "manual", station: { name: "owner@example.com" } });
		expect((await pending(db, { since: SINCE, slips: true })).map((c) => c.key)).toEqual(["label:102"]);
		const j = await claimNext(db, { station: a });
		expect(j?.job_key).toBe("label:102:0");
		expect(await claimNext(db, { station: a })).toBeNull();
	});
});

describe("closing and reprinting", () => {
	it("closes a job once, keeps the actor and station, and a reprint is a new job with the next copy number", async () => {
		const { db, a } = await setup();
		const job = (await claimNext(db, { station: a, actor: "packer@example.com", now: LATER }))!;
		expect(await completeJob(db, job.id, { ok: true, now: LATER })).toMatchObject({ ok: true, job: { status: "printed", printed_at: LATER } });
		expect(await completeJob(db, job.id, { ok: true })).toEqual({ ok: false, error: "closed" });
		expect(await completeJob(db, 9999, { ok: true })).toEqual({ ok: false, error: "not_found" });
		expect(await labelPrints(db, ["101", "102"])).toEqual(new Map([["101", 1]]));

		const again = (await reprintJob(db, job.id, { station: { id: a.id, name: a.name }, actor: "packer@example.com" }))!;
		expect(again).toMatchObject({ job_key: "label:101:1", source: "reprint", reprint_of: job.id, copy: 2, status: "claimed" });
		await completeJob(db, again.id, { ok: true });
		expect(await labelPrints(db, ["101"])).toEqual(new Map([["101", 2]]));
		const hist = await recentJobs(db);
		expect(hist.map((h) => [h.job_key, h.status, h.station, h.claimed_by])).toContainEqual(["label:101:0", "printed", "Meja A", "packer@example.com"]);
		expect(toPrintJob(job)).toMatchObject({ id: String(job.id), jobKey: "label:101:0", kind: "shipping_label", orderId: "1", shipmentId: "101", station: "Meja A", status: "claimed" });
	});

	it("a failed print stays failed and is not handed out again", async () => {
		const { db, a } = await setup();
		const job = (await claimNext(db, { station: a }))!;
		await completeJob(db, job.id, { ok: false, error: "Printer tidak menjawab" });
		expect(await first(db, "SELECT status, error FROM niaga_print_jobs WHERE id = ?", job.id)).toEqual({ status: "failed", error: "Printer tidak menjawab" });
		const next = await claimNext(db, { station: a });
		expect(next?.job_key).not.toBe(job.job_key);
		expect(await claimNext(db, { station: a })).toBeNull();
	});

	it("two people printing the same label at once get two copy numbers, never the same key", async () => {
		const { db } = await setup();
		const doc = { kind: "shipping_label" as const, orderId: "1", orderCode: "FQ-1", shipmentId: "101", waybill: "1612281234567890" };
		const [x, y] = await Promise.all([recordPrints(db, [doc], { source: "manual", station: { name: "A" } }), recordPrints(db, [doc], { source: "manual", station: { name: "B" } })]);
		expect([x[0]!.job_key, y[0]!.job_key].sort()).toEqual(["label:101:0", "label:101:1"]);
		expect([x[0]!.copy, y[0]!.copy].sort()).toEqual([1, 2]);
	});

	it("station settings: name, paper, slips, pause and window", async () => {
		const db = await createTestDb();
		const s = await saveStation(db, { name: "  Komputer   packing  " }, { now: NOW });
		expect(s).toMatchObject({ name: "Komputer packing", paper: "100x150mm", include_slips: 0, paused: 0, since: NOW });
		expect(s.id).toMatch(/^st_[0-9a-f]{16}$/);
		const u = await saveStation(db, { id: s.id, paper: "A4-4up", includeSlips: true, paused: true, since: "now" }, { now: LATER });
		expect(u).toMatchObject({ id: s.id, name: "Komputer packing", paper: "A4-4up", include_slips: 1, paused: 1, since: LATER });
		expect((await saveStation(db, { id: s.id, name: "" })).name).toBe("Komputer packing");
	});
});
