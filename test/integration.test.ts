/**
 * Integration with the commerce core (emdash-niaga-commerce 0.1.1, from GitHub until it is on npm) and its mock
 * providers, on core's own schema: checkout, payment, courier booking and cancel happen in core; core's outbox
 * dispatcher delivers order.paid and shipment.booked to the station's subscription; the station claims and renders
 * the label through core's OrderDocumentSource, and the barcodes on it scan at 203 dpi. The station never calls the
 * carrier: the mock shipping provider counts every label data call.
 */
import { registerPaymentProvider, registerShippingProvider, registry, type ShippingProvider } from "emdash-niaga-commerce-contracts";
import { createFakeRuntime, MockPaymentProvider, MockShippingProvider, resetRegistry } from "emdash-niaga-commerce-contracts/testing";
import { bind, bookShipment, cancelShipment, createDocumentSource, deepMerge, DEFAULT_SETTINGS, dispatchEvents, markOrderPaid, placeOrder, type StoreSettings } from "emdash-niaga-commerce/server";
import { createTestDb } from "emdash-niaga-commerce/testing";
import { beforeEach, describe, expect, it } from "vitest";
import { all, first, type Db } from "../src/db.js";
import { buildDocuments } from "../src/documents/index.js";
import { claimNext, completeJob, labelPrints, migrate, pending, saveStation } from "../src/queue/index.js";
import { createPrintStation, printSubscription } from "../src/station.js";
import { barcodesIn, scan } from "./support/scan.js";

const NOW = "2026-11-28T03:00:00.000Z";

const settings = (): StoreSettings =>
	deepMerge(structuredClone(DEFAULT_SETTINGS), {
		name: "Toko Contoh",
		siteUrl: "https://toko.example",
		orderPrefix: "TC",
		origin: { name: "Gudang Toko Contoh", phone: "+6281200000000", line1: "Jl. Contoh No. 1", areaId: "MOCK-40132", postalCode: "40132", country: "ID" },
		shipping: { provider: "mock-shipping", couriers: ["jne", "sicepat"] },
		payment: { provider: "mock-payment" },
	});

async function seedCatalog(db: Db) {
	await db.batch([
		db.prepare(`INSERT INTO niaga_categories (id, slug, name, position, created_at, updated_at) VALUES (1, 'kaos', 'Kaos', 1, '${NOW}', '${NOW}')`),
		db.prepare(`INSERT INTO niaga_products (id, slug, name, category_id, status, base_price, weight_grams, option1_name, option2_name, created_at, updated_at)
			VALUES (1, 'kaos-polos-katun', 'Kaos Polos Katun', 1, 'active', 59000, 200, 'Warna', 'Ukuran', '${NOW}', '${NOW}')`),
		db.prepare(`INSERT INTO niaga_variants (id, product_id, sku, option1, option2, price, stock, position, created_at, updated_at) VALUES
			(11, 1, 'KPK-HTM-M', 'Hitam', 'M', NULL, 50, 1, '${NOW}', '${NOW}'),
			(12, 1, 'KPK-PTH-L', 'Putih', 'L', 62000, 50, 2, '${NOW}', '${NOW}')`),
	]);
}

const buyer = (over: Record<string, unknown> = {}) => ({
	lines: [
		{ variantId: 11, qty: 2 },
		{ variantId: 12, qty: 1 },
	],
	name: "Siti Aminah",
	phone: "0812-3456-7890",
	address: { line1: "Jl. Dago No. 12", areaId: "MOCK-40132", areaLabel: "Coblong, Bandung, Jawa Barat. 40132", postalCode: "40132" },
	courier: { code: "jne", service: "reg" },
	...over,
});

async function world() {
	resetRegistry();
	const db = await createTestDb();
	await migrate(db);
	await seedCatalog(db);
	const s = settings();
	// The mocks refuse to start without a webhook credential; this placeholder is not a secret and verifies nothing here.
	const rt = () => createFakeRuntime({ credentials: { webhookToken: "placeholder-for-mocks" }, now: NOW, fallback: () => ({ status: 404 }) });
	const pay = bind(new MockPaymentProvider(), rt());
	const mock = new MockShippingProvider();
	let labelCalls = 0;
	const labelData = mock.labelData.bind(mock);
	mock.labelData = async (...args: Parameters<ShippingProvider["labelData"]>) => {
		labelCalls++;
		return labelData(...args);
	};
	const ship = bind(mock, rt());
	registerPaymentProvider(pay.provider);
	registerShippingProvider(ship.provider);
	const source = createDocumentSource({ db: () => db, settings: () => s, shipping: async () => ship });
	registry().documentSource = source;
	const subscription = printSubscription(async () => db);
	const dispatch = () => dispatchEvents(db, [subscription], { now: NOW });
	const deps = { db, payment: pay, shipping: ship, settings: s, now: NOW };
	const ctx = { settings: s, now: NOW };
	const paidOrder = async (over: Record<string, unknown> = {}) => {
		const o = await placeOrder(deps, buyer(over) as never);
		await markOrderPaid(db, o.orderId, { method: "QRIS", family: "qris" }, ctx);
		return o;
	};
	return { db, s, ship, source, dispatch, ctx, paidOrder, labelCalls: () => labelCalls };
}

beforeEach(() => resetRegistry());

describe("with emdash-niaga-commerce and its mock providers", () => {
	it("paid and booked orders reach the station through core's outbox, print once, and the sticker scans", async () => {
		const w = await world();
		const a = await w.paidOrder();
		const b = await w.paidOrder({ phone: "0812-9999-8888", name: "Rina" });
		const c = await w.paidOrder({ phone: "0812-7777-6666", name: "Dewi" });
		expect(await bookShipment(w.db, w.ship, a.orderId, w.ctx)).toMatchObject({ ok: true });
		expect(await bookShipment(w.db, w.ship, b.orderId, w.ctx)).toMatchObject({ ok: true });

		const report = await w.dispatch();
		expect(report).toMatchObject({ delivered: 5, parked: 0 });
		expect(await all(w.db, "SELECT kind, order_code, waybill IS NOT NULL AS has_waybill FROM niaga_print_queue ORDER BY doc_key")).toEqual([
			{ kind: "shipping_label", order_code: a.code, has_waybill: 1 },
			{ kind: "shipping_label", order_code: b.code, has_waybill: 1 },
			{ kind: "packing_slip", order_code: a.code, has_waybill: 0 },
			{ kind: "packing_slip", order_code: b.code, has_waybill: 0 },
			{ kind: "packing_slip", order_code: c.code, has_waybill: 0 },
		]);
		// A second dispatch (core retries, or the cron runs again) delivers nothing new.
		expect(await w.dispatch()).toMatchObject({ delivered: 0 });

		const station = await saveStation(w.db, { id: "packing-1", name: "Meja packing", includeSlips: true, since: NOW });
		expect((await pending(w.db, { since: NOW, slips: true })).map((p) => [p.kind, p.orderCode])).toEqual([
			["shipping_label", a.code],
			["shipping_label", b.code],
			["packing_slip", c.code],
		]);

		const job = (await claimNext(w.db, { station, actor: "packer@example.com" }))!;
		expect(job).toMatchObject({ kind: "shipping_label", order_code: a.code, job_key: expect.stringMatching(/^label:\d+:0$/) });
		const doc = await buildDocuments(w.source, { kind: "shipping_label", orderIds: [job.order_id!], size: station.paper, locale: "id-ID", timeZone: "Asia/Jakarta", now: NOW });
		expect(doc.documents).toEqual([expect.objectContaining({ kind: "shipping_label", orderCode: a.code, waybill: job.waybill, previousPrints: 0 })]);
		const text = doc.html.replace(/<svg[\s\S]*?<\/svg>/g, " ").replace(/<[^>]+>/g, " ");
		for (const s of ["JNE", "BDO-10", job.waybill!, "Siti Aminah", "0812-3456-7890", "Gudang Toko Contoh", "Kaos Polos Katun", "Hitam, M", "Putih, L", "2 produk, 3 pcs", "28 Nov 2026, 10.00 WIB"]) expect(text, s).toContain(s);
		expect(text).not.toMatch(/Rp\s?\d|59\.000|62\.000|QRIS/);

		// Every barcode on the real sticker reads back at 203 dpi, 1-bit, and the tracking QR carries no access token.
		const codes = barcodesIn(doc.html);
		expect(codes.map((x) => x.kind)).toEqual(["code128", "qr", "code128", "qr"]);
		for (const code of codes) expect(scan(code.svg, code.kind), code.value).toBe(code.value);
		expect(codes.some((x) => /[?&]t=/.test(x.value))).toBe(false);

		await completeJob(w.db, job.id, { ok: true });
		expect((await claimNext(w.db, { station }))?.order_code).toBe(b.code);
		expect((await claimNext(w.db, { station }))?.job_key).toBe(`slip:${c.orderId}`);
		expect(await claimNext(w.db, { station })).toBeNull();
	});

	it("reads label data from core, never from the carrier more than core caches it", async () => {
		const w = await world();
		const a = await w.paidOrder();
		await bookShipment(w.db, w.ship, a.orderId, w.ctx);
		await w.dispatch();
		for (let i = 0; i < 3; i++) await buildDocuments(w.source, { kind: "shipping_label", orderIds: [String(a.orderId)], locale: "en-US", timeZone: "UTC" });
		// Core fetched the carrier's label data once and cached it on the shipment; the station made no carrier call.
		expect(w.labelCalls()).toBe(1);
	});

	it("a printed label is recorded in core server side, so core's work queue and both reprint counts agree", async () => {
		const w = await world();
		const a = await w.paidOrder();
		const booking = await bookShipment(w.db, w.ship, a.orderId, w.ctx);
		const shipmentId = (booking as { shipmentId: number }).shipmentId;
		await w.dispatch();
		const station = createPrintStation({ db: async () => w.db, source: () => w.source });
		const meja = await saveStation(w.db, { name: "Meja packing", since: NOW });
		const job = (await station.claimNext(meja.id, { includeSlips: false }))!;
		expect(job).toMatchObject({ kind: "shipping_label", orderId: String(a.orderId) });
		expect(await first(w.db, "SELECT label_printed_at, label_print_count FROM niaga_shipments WHERE id = ?", shipmentId)).toEqual({ label_printed_at: null, label_print_count: 0 });
		// The PrintStation closes the job and calls core's recordPrint: no browser, no admin API.
		await station.complete(job.id, { ok: true });
		expect(await first(w.db, "SELECT label_print_count FROM niaga_shipments WHERE id = ?", shipmentId)).toEqual({ label_print_count: 1 });
		expect(await first(w.db, "SELECT status FROM niaga_orders WHERE id = ?", a.orderId)).toEqual({ status: "ready_to_ship" });
		expect((await all<{ message: string }>(w.db, "SELECT message FROM niaga_order_events WHERE type = 'label_printed'")).map((e) => e.message)).toEqual(["Label dicetak (Meja packing)"]);
		const counts = await labelPrints(w.db, [String(shipmentId)]);
		const doc = await buildDocuments(w.source, { kind: "shipping_label", orderIds: [String(a.orderId)], locale: "id-ID", timeZone: "Asia/Jakarta", stationPrints: counts });
		expect(doc.documents[0]?.previousPrints).toBe(1);
		expect(doc.html).toContain("CETAK ULANG ke-2");
		// A packer reprints by hand: core counts the second copy as a reprint.
		await station.recordManualPrint("shipping_label", [String(a.orderId)], "packer@example.com");
		expect(await first(w.db, "SELECT label_print_count FROM niaga_shipments WHERE id = ?", shipmentId)).toEqual({ label_print_count: 2 });
		expect((await all<{ message: string }>(w.db, "SELECT message FROM niaga_order_events WHERE type = 'label_printed' ORDER BY id")).map((e) => e.message)).toEqual([
			"Label dicetak (Meja packing)",
			"Label dicetak ulang, salinan ke-2 (packer@example.com)",
		]);
	});

	it("the order documents carry core's public tracking link and the courier the buyer chose", async () => {
		const w = await world();
		const a = await w.paidOrder();
		await w.dispatch();
		const slip = await buildDocuments(w.source, { kind: "packing_slip", orderIds: [String(a.orderId)], locale: "id-ID", timeZone: "Asia/Jakarta", now: NOW });
		const qrs = barcodesIn(slip.html).filter((b) => b.kind === "qr").map((b) => b.value);
		expect(qrs).toEqual([`https://toko.example/orders/${a.code}`]);
		expect(slip.html.replace(/<[^>]+>/g, " ")).toMatch(/JNE\s+Reguler/);
	});

	it("a cancelled booking leaves the queue before any station prints it", async () => {
		const w = await world();
		const a = await w.paidOrder();
		const booking = (await bookShipment(w.db, w.ship, a.orderId, w.ctx)) as { shipmentId: number };
		await w.dispatch();
		expect(await cancelShipment(w.db, w.ship, booking.shipmentId, "wrong courier", "owner@example.com", w.ctx)).toBe(true);
		await w.dispatch();
		expect(await first_(w.db, `label:${booking.shipmentId}`)).toEqual({ state: "cancelled" });
		const station = await saveStation(w.db, { id: "s", name: "S", since: NOW });
		expect(await claimNext(w.db, { station })).toBeNull();
		// The paid order's packing slip is printable again for a station that prints slips.
		const slips = await saveStation(w.db, { id: "s2", name: "S2", includeSlips: true, since: NOW });
		expect((await claimNext(w.db, { station: slips }))?.job_key).toBe(`slip:${a.orderId}`);
	});

	it("packing list and invoice from core's order data", async () => {
		const w = await world();
		const a = await w.paidOrder();
		const b = await w.paidOrder({ phone: "0812-9999-8888", lines: [{ variantId: 11, qty: 1 }] });
		const list = await buildDocuments(w.source, { kind: "packing_list", orderIds: [String(a.orderId), String(b.orderId)], locale: "id-ID", timeZone: "Asia/Jakarta" });
		expect(list.html).toMatch(/Hitam, M<\/td><td class="num q">3<\/td><td class="sku">KPK-HTM-M</);
		const inv = await buildDocuments(w.source, { kind: "invoice", orderIds: [String(a.orderId)], locale: "id-ID", timeZone: "Asia/Jakarta" });
		const invoiceNo = (await first<{ invoice_no: string }>(w.db, "SELECT invoice_no FROM niaga_orders WHERE id = ?", a.orderId))!.invoice_no;
		expect(inv.html).toContain(invoiceNo);
		expect(inv.html.replace(/ /g, " ")).toContain("Rp 180.000");
	});
});

const first_ = (db: Db, docKey: string) => first<{ state: string }>(db, "SELECT state FROM niaga_print_queue WHERE doc_key = ?", docKey);
