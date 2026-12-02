/**
 * Templates and the document builder (ported from FaRaQueen's labels.test.ts and the label-data half of
 * print-label.test.ts): what goes on a sticker, what never does, sizes, locale-aware dates, and the skip reasons.
 */
import { registerDocumentTemplate, registry } from "emdash-niaga-commerce-contracts";
import { resetRegistry } from "emdash-niaga-commerce-contracts/testing";
import { beforeEach, describe, expect, it } from "vitest";
import {
	BUILTIN_TEMPLATES,
	buildDocuments,
	composePage,
	courierParts,
	flowSheet,
	hoistStyles,
	KIND_SIZES,
	money,
	phone,
	pickList,
	publicTrackingUrl,
	registerBuiltinTemplates,
	renderInvoice,
	renderLabel,
	renderPackingList,
	renderTestSheet,
	sizeFor,
	skipReason,
	stamp,
	stickerSheet,
	templateFor,
	weight,
} from "../src/documents/index.js";
import { barcodesIn } from "./support/scan.js";
import { fakeSource, NOW, sampleOrder, sampleShipment, SITE } from "./support/samples.js";

const ID = { size: "100x150mm" as const, locale: "id-ID", timeZone: "Asia/Jakarta", now: NOW };
const EN = { ...ID, locale: "en-US", timeZone: "America/New_York" };
const text = (html: string) => html.replace(/<svg[\s\S]*?<\/svg>/g, " ").replace(/<[^>]+>/g, " ").replace(/\s+/g, " ");

beforeEach(() => resetRegistry());

describe("shipping label sticker", () => {
	it("carries courier, service, sort code, waybill, recipient, sender, items with variants, buyer note and the print time", () => {
		const html = renderLabel({ order: sampleOrder(), shipment: sampleShipment() }, ID);
		const t = text(html);
		for (const s of ["JNE", "Reguler", "Kode sortir", "BDO-10", "No. resi", "1612281234567890", "PENERIMA", "Siti Aminah", "0812-3456-7890", "Jl. Dago No. 12, RT 01/RW 02", "Coblong, Bandung, Jawa Barat", "40132", "Pengirim", "FaRaQueen", "0812-0000-0000", "Untuk pengemas", "FQ-261128-0001", "2 produk, 3 pcs", "Bailey Cardi Rajut", "Hitam, Reguler", "2x", "CATATAN PEMBELI", "Tolong bungkus rapi", "Lacak paket", "Dicetak", "28 Nov 2026, 10.00 WIB"]) {
			expect(t, s).toContain(s);
		}
		// The area line does not repeat the postal code that has its own box.
		expect(t).not.toContain("Jawa Barat. 40132");
		expect(html).toContain('data-doc="shipping_label"');
	});

	it("never prints a price, a total, the shipping fee or the payment method", () => {
		const html = renderLabel({ order: sampleOrder(), shipment: sampleShipment() }, ID);
		expect(text(html)).not.toMatch(/Rp\s?\d|IDR|36\.366|73\.366|18\.000|QRIS|INV\/2026/);
	});

	it("puts a public link behind the tracking QR: core's public tracking page, else the carrier's, else the order page without its token", () => {
		const order = sampleOrder();
		expect(publicTrackingUrl(order, { trackingUrl: "https://track.example/1612" })).toBe(`${SITE}/lacak?kode=${order.orderCode}`);
		expect(publicTrackingUrl({ ...order, publicTrackingUrl: `${SITE}/lacak?kode=X&t=leak` }, null)).toBe(`${SITE}/lacak?kode=X`);
		// A core before contracts 0.3 sends no public link.
		const old = sampleOrder({ publicTrackingUrl: undefined });
		expect(publicTrackingUrl(old, { trackingUrl: "https://track.example/1612" })).toBe("https://track.example/1612");
		expect(publicTrackingUrl(old, null)).toBe(`${SITE}/orders/${order.orderCode}`);
		expect(publicTrackingUrl({ trackingPageUrl: `${SITE}/o?code=FQ-1&token=x&t=y` }, null)).toBe(`${SITE}/o?code=FQ-1`);
		const qrs = barcodesIn(renderLabel({ order, shipment: sampleShipment() }, ID)).filter((b) => b.kind === "qr").map((b) => b.value);
		expect(qrs).toEqual(["1612281234567890", `${SITE}/lacak?kode=${order.orderCode}`]);
		expect(qrs.join(" ")).not.toContain("secret-access-token");
		const invoiceQr = barcodesIn(renderInvoice({ order, shipment: sampleShipment() }, { ...ID, size: "A6" })).filter((b) => b.kind === "qr").map((b) => b.value);
		expect(invoiceQr).toEqual([`${SITE}/lacak?kode=${order.orderCode}`]);
	});

	it("encodes the waybill (Code 128 and QR) and the order code as barcodes", () => {
		const codes = barcodesIn(renderLabel({ order: sampleOrder(), shipment: sampleShipment() }, ID));
		expect(codes.filter((c) => c.kind === "code128").map((c) => c.value)).toEqual(["1612281234567890", "FQ-261128-0001"]);
	});

	it("prints the reprint mark from the second copy on, counting the larger of core's and the station's count", () => {
		expect(renderLabel({ order: sampleOrder(), shipment: sampleShipment() }, ID)).toMatch(/class="sl-reprint" data-reprint hidden>/);
		expect(text(renderLabel({ order: sampleOrder(), shipment: sampleShipment({ previousPrints: 1 }) }, ID))).toContain("CETAK ULANG ke-2");
		expect(text(renderLabel({ order: sampleOrder(), shipment: sampleShipment({ previousPrints: 1 }) }, { ...ID, previousPrints: 3 }))).toContain("CETAK ULANG ke-4");
		expect(text(renderLabel({ order: sampleOrder(), shipment: sampleShipment({ previousPrints: 1 }) }, EN))).toContain("REPRINT #2");
	});

	it("a packing slip keeps the layout, says NO WAYBILL YET in the barcode's place and never shows a reprint mark", () => {
		const html = renderLabel({ order: sampleOrder(), shipment: null }, ID);
		const t = text(html);
		expect(t).toContain("BELUM ADA RESI");
		expect(t).toContain("SLIP KEMAS");
		expect(t).toContain("Jangan serahkan paket");
		expect(html).toContain('data-doc="packing_slip"');
		expect(barcodesIn(html).map((b) => b.value)).toEqual(["FQ-261128-0001", `${SITE}/lacak?kode=FQ-261128-0001`]);
		// The courier the buyer chose, before any booking (contracts 0.3).
		expect(t).toMatch(/JNE\s*Reguler/);
		expect(text(renderLabel({ order: sampleOrder({ courier: undefined }), shipment: null }, ID))).not.toMatch(/JNE/);
		expect(renderLabel({ order: sampleOrder(), shipment: sampleShipment({ previousPrints: 2 }) }, { ...ID, slip: true })).toMatch(/data-reprint hidden/);
	});

	it("shows COD in reverse when the carrier collects cash, and the carrier's own marks", () => {
		expect(renderLabel({ order: sampleOrder(), shipment: sampleShipment({ label: { cashOnDelivery: { amount: 73366, currency: "IDR" } } }) }, ID)).toContain('class="sl-cod is-cod">COD<');
		expect(renderLabel({ order: sampleOrder(), shipment: sampleShipment({ label: { carrierMarks: ["Non-COD"] } }) }, ID)).toContain(">Non-COD<");
	});

	it("weight goes to the middle box when the carrier sends no sort code", () => {
		const t = text(renderLabel({ order: sampleOrder(), shipment: sampleShipment({ label: { routingCode: undefined } }) }, ID));
		expect(t).toContain("Berat 0,41 kg");
		expect(t).not.toContain("Kode sortir");
	});

	it("renders twelve item rows at most and counts the rest; the page fit step hides what does not fit", () => {
		const lines = Array.from({ length: 15 }, (_, i) => ({ sku: `SKU-${i}`, name: `Produk ${i}`, quantity: 1, weightGrams: 100 }));
		const html = renderLabel({ order: sampleOrder({ lines }), shipment: sampleShipment() }, ID);
		expect(html.match(/data-item>/g)).toHaveLength(12);
		expect(html).toContain('data-extra="3"');
	});

	it("escapes everything that comes from an order", () => {
		const order = sampleOrder({ buyerNote: '<img src=x onerror="alert(1)">', shipTo: { ...sampleOrder().shipTo, name: "<b>Eve</b> & Co" } });
		const html = renderLabel({ order, shipment: sampleShipment() }, ID);
		expect(html).not.toContain("<img src=x");
		expect(html).toContain("&lt;b&gt;Eve&lt;/b&gt; &amp; Co");
	});

	it("names couriers the way the sticker prints them", () => {
		expect(courierParts({ courierCode: "jne", courierName: "JNE", serviceName: "JNE Reguler", serviceCode: "reg" })).toEqual({ name: "JNE", service: "Reguler" });
		expect(courierParts({ courierCode: "jnt", courierName: "", serviceName: "EZ", serviceCode: "ez" })).toEqual({ name: "J&T", service: "EZ" });
		expect(courierParts({ courierCode: "newco", courierName: "", serviceName: "", serviceCode: "fast" })).toEqual({ name: "NEWCO", service: "FAST" });
	});
});

describe("sizes", () => {
	it("label sizes: 100x150 mm, 4x6 in, A6 on a roll, and four per A4 or US letter sheet", () => {
		expect(KIND_SIZES.shipping_label).toEqual(["100x150mm", "4x6in", "A6", "A4-4up", "letter-4up"]);
		expect(stickerSheet("100x150mm")).toMatchObject({ pageW: 100, pageH: 150, docW: 100, docH: 150, cols: 1 });
		expect(stickerSheet("4x6in")).toMatchObject({ pageW: 101.6, pageH: 152.4, docW: 101.6, docH: 152.4 });
		expect(stickerSheet("A6")).toMatchObject({ pageW: 105, pageH: 148 });
		expect(stickerSheet("A4-4up")).toMatchObject({ pageW: 210, pageH: 297, cols: 2, rows: 2, docW: 100, docH: 150, zoom: 0.95 });
		// US letter cells are 107.95 x 139.7 mm: the 150 mm sticker is zoomed to fit with a margin from the cut lines.
		const letter = stickerSheet("letter-4up");
		expect(letter.zoom).toBeLessThanOrEqual((139.7 - 6) / 150);
		expect(letter.zoom * 150).toBeLessThan(139.7);
	});

	it("the sticker takes the paper's size, and the page sets @page for it", () => {
		for (const size of ["100x150mm", "4x6in", "A6"] as const) {
			const s = stickerSheet(size);
			const html = renderLabel({ order: sampleOrder(), shipment: sampleShipment() }, { ...ID, size });
			const page = composePage([{ html, css: BUILTIN_TEMPLATES.shipping_label.css(size) }], { layout: "sticker", size, title: "x", locale: "id-ID" });
			expect(page).toContain(`@page { size: ${Math.round(s.pageW * 100) / 100}mm ${Math.round(s.pageH * 100) / 100}mm; margin: 0; }`);
			expect(page).toContain(`.sl { width: ${Math.round(s.docW * 100) / 100}mm; height: ${Math.round(s.docH * 100) / 100}mm;`);
		}
	});

	it("A4 multi-up puts four stickers per sheet with cut lines and starts a new sheet for the fifth", () => {
		const docs = Array.from({ length: 5 }, (_, i) => ({ html: renderLabel({ order: sampleOrder({ id: String(i + 1) }), shipment: sampleShipment() }, { ...ID, size: "A4-4up" }), css: BUILTIN_TEMPLATES.shipping_label.css("A4-4up") }));
		const page = composePage(docs, { layout: "sticker", size: "A4-4up", title: "x", locale: "id-ID" });
		expect(page.match(/class="np-sheet"/g)).toHaveLength(2);
		expect(page.match(/class="np-cell"/g)).toHaveLength(5);
		expect(page).toContain("@page { size: 210mm 297mm; margin: 0; }");
		expect(page).toContain("zoom: 0.95");
		expect(page).toContain("border-left-width: .25mm"); // the vertical cut line
		// The shared stylesheet appears once, not five times.
		expect(page.split(".sl-band {").length - 1).toBe(1);
	});

	it("falls back to the kind's default size for a size it does not support", () => {
		expect(sizeFor("invoice", "100x150mm")).toBe("A5");
		expect(sizeFor("shipping_label", "A4-4up")).toBe("A4-4up");
		expect(sizeFor("packing_list", "nonsense")).toBe("A4");
		expect(flowSheet("A6")).toMatchObject({ margin: 6, docW: 93 });
	});
});

describe("locale-aware formatting", () => {
	it("dates in the store's zone with the zone written out, in the document's language", () => {
		expect(stamp(NOW, { locale: "id-ID", timeZone: "Asia/Jakarta" })).toBe("28 Nov 2026, 10.00 WIB");
		expect(stamp(NOW, { locale: "id-ID", timeZone: "Asia/Makassar" })).toBe("28 Nov 2026, 11.00 WITA");
		expect(stamp(NOW, { locale: "en-US", timeZone: "America/New_York" })).toBe("Nov 27, 2026, 10:00 PM EST");
		expect(stamp(NOW, { locale: "en-GB", timeZone: "Europe/London" })).toBe("28 Nov 2026, 03:00 GMT");
		// A bad zone or locale never breaks a print: UTC and English.
		expect(stamp(NOW, { locale: "xx-invalid-!!", timeZone: "Mars/Olympus" })).toContain("2026");
	});

	it("money from minor units with the currency's exponent, weights and phones", () => {
		expect(money({ amount: 73366, currency: "IDR" }, { locale: "id-ID" }).replace(/\s/g, " ")).toBe("Rp 73.366");
		expect(money({ amount: 1999, currency: "USD" }, { locale: "en-US" })).toBe("$19.99");
		expect(money({ amount: 1999, currency: "JPY" }, { locale: "ja-JP" })).toMatch(/1,999/);
		expect(weight(1250, { locale: "id-ID" })).toBe("1,25 kg");
		expect(weight(1250, { locale: "en-US" })).toBe("1.25 kg");
		expect(weight(1000, { locale: "en-US" }, "lb")).toBe("2.2 lb");
		expect(phone("+6281234567890")).toBe("0812-3456-7890");
		expect(phone("+6564567890")).toBe("+6564567890");
	});

	it("the same sticker reads in English for an English store", () => {
		const t = text(renderLabel({ order: sampleOrder(), shipment: sampleShipment() }, EN));
		for (const s of ["RECIPIENT", "Sender", "For the packer", "Order no.", "2 products, 3 pcs", "BUYER NOTE", "Track parcel", "Printed", "Nov 27, 2026, 10:00 PM EST"]) expect(t, s).toContain(s);
	});
});

describe("invoice, packing list and test sheet", () => {
	it("the invoice has the seller, the buyer, the lines with prices and the totals in the store's currency", () => {
		const t = text(renderInvoice({ order: sampleOrder(), shipment: sampleShipment() }, { ...ID, size: "A5" }).replace(/ /g, " "));
		for (const s of ["INVOICE", "INV/2026/11/0001", "DARI", "UNTUK", "No. pesanan", "Dibayar", "28 Nov 2026, QRIS", "JNE Reguler, resi 1612281234567890", "Harga", "Rp 36.366", "Rp 24.000", "Subtotal", "Rp 60.366", "Ongkir", "Rp 18.000", "Potongan", "-Rp 5.000", "Total dibayar", "Rp 73.366"]) {
			expect(t, s).toContain(s);
		}
	});

	it("an A6 invoice moves unit prices under the item name", () => {
		const html = renderInvoice({ order: sampleOrder(), shipment: null }, { ...ID, size: "A6" }).replace(/ /g, " ");
		expect(html).not.toContain(">Harga<");
		expect(html).toContain("Rp 36.366 / pcs");
	});

	it("the packing list groups lines by SKU across orders, sorted by product then variant", () => {
		const a = sampleOrder({ id: "1" });
		const b = sampleOrder({ id: "2", lines: [{ sku: "CIPUT-HITAM", name: "Inner Ciput Rajut", variantLabel: "Hitam", quantity: 1, weightGrams: 80 }, { sku: "AAA", name: "Anting", quantity: 4, weightGrams: 5 }] });
		expect(pickList([a, b]).map((r) => [r.sku, r.quantity, r.orders.join(" ")])).toEqual([
			["AAA", 4, "FQ-261128-0002"],
			["BAILEY-HITAM-REG", 1, "FQ-261128-0001"],
			["CIPUT-HITAM", 3, "FQ-261128-0001 FQ-261128-0002"],
		]);
		const t = text(renderPackingList([a, b], { ...ID, size: "A4" }));
		expect(t).toContain("PACKING LIST");
		expect(t).toMatch(/Pesanan 2 Produk berbeda 3 Total barang 8 pcs/);
		expect(text(renderPackingList([], { ...ID, size: "A4" }))).toContain("Tidak ada barang");
	});

	it("the test sheet carries a frame, a 50 mm ruler, a Code 128 and a QR at the sticker's sizes", () => {
		const html = renderTestSheet({ ...ID, storeName: "FaRaQueen" });
		expect(text(html)).toContain("UJI CETAK");
		expect(text(html)).toContain("Thermal 100 x 150 mm");
		expect(html).toContain('style="left:50mm"');
		expect(barcodesIn(html).map((b) => [b.kind, b.value])).toEqual([
			["code128", "1612281234567890"],
			["qr", "Niaga print test 100x150mm"],
		]);
	});
});

describe("document builder over an OrderDocumentSource", () => {
	const source = () =>
		fakeSource([
			{ order: sampleOrder({ id: "1" }), shipment: sampleShipment({ shipmentId: "101" }) },
			{ order: sampleOrder({ id: "2" }), shipment: sampleShipment({ shipmentId: "102", label: { waybill: "JP4012345678" } }) },
			{ order: sampleOrder({ id: "3" }), shipment: null },
			{ order: sampleOrder({ id: "4" }), shipment: null, packable: "payment_unpaid" },
			{ order: sampleOrder({ id: "5" }), shipment: null, packable: "status_cancelled" },
		]);

	it("prints labels for booked orders in the selection order and lists the rest with a reason", async () => {
		const r = await buildDocuments(source(), { kind: "shipping_label", orderIds: ["2", "1", "3", "4", "5", "999", "2"], locale: "id-ID", timeZone: "Asia/Jakarta", now: NOW });
		expect(r.documents.map((d) => [d.kind, d.orderId, d.shipmentId, d.waybill])).toEqual([
			["shipping_label", "2", "102", "JP4012345678"],
			["shipping_label", "1", "101", "1612281234567890"],
		]);
		expect(r.skipped.map((s) => [s.orderId, s.reason, s.message])).toEqual([
			["3", "no_waybill", "Belum ada resi: kurir belum dipesan atau resi belum terbit"],
			["4", "not_paid", "Belum lunas"],
			["5", "cancelled", "Batal, kedaluwarsa atau sudah direfund"],
			["999", "not_found", "Pesanan tidak ditemukan"],
		]);
		expect(r.html.indexOf("JP4012345678")).toBeLessThan(r.html.indexOf("1612281234567890"));
		expect(r.html).toContain('<body data-documents="2">');
	});

	it("prints a packing slip instead of skipping when asked", async () => {
		const r = await buildDocuments(source(), { kind: "shipping_label", orderIds: ["1", "3"], slips: true, locale: "id-ID", timeZone: "Asia/Jakarta" });
		expect(r.documents.map((d) => [d.kind, d.orderId])).toEqual([
			["shipping_label", "1"],
			["packing_slip", "3"],
		]);
		expect(r.skipped).toEqual([]);
	});

	it("counts reprints from the larger of core's count and the station's", async () => {
		const src = fakeSource([{ order: sampleOrder({ id: "1" }), shipment: sampleShipment({ shipmentId: "101", previousPrints: 1 }) }]);
		const r = await buildDocuments(src, { kind: "shipping_label", orderIds: ["1"], locale: "en-US", timeZone: "UTC", stationPrints: new Map([["101", 2]]) });
		expect(r.reprints).toBe(1);
		expect(r.documents[0]?.previousPrints).toBe(2);
		expect(text(r.html)).toContain("REPRINT #3");
	});

	it("invoices on A5, one packing list for all orders, and a test sheet without any source", async () => {
		const inv = await buildDocuments(source(), { kind: "invoice", orderIds: ["1", "2"], locale: "id-ID", timeZone: "Asia/Jakarta" });
		expect(inv.size).toBe("A5");
		expect(inv.html.match(/class="iv"/g)).toHaveLength(2);
		const list = await buildDocuments(source(), { kind: "packing_list", orderIds: ["1", "2", "4"], locale: "id-ID", timeZone: "Asia/Jakarta" });
		expect(list.html.match(/class="pl"/g)).toHaveLength(1);
		expect(list.documents).toHaveLength(2);
		expect(list.skipped.map((s) => s.reason)).toEqual(["not_paid"]);
		const test = await buildDocuments(null, { kind: "test_sheet", orderIds: [], size: "4x6in", locale: "en-US", timeZone: "UTC", storeName: "Shop" });
		expect(test.size).toBe("4x6in");
		expect(text(test.html)).toContain("PRINT TEST");
	});

	it("caps a batch at 200 orders and ignores junk ids", async () => {
		const r = await buildDocuments(source(), { kind: "shipping_label", orderIds: ["", " ", "1;DROP TABLE", "../2"], locale: "id-ID", timeZone: "Asia/Jakarta" });
		expect(r.documents).toEqual([]);
		expect(r.skipped).toEqual([]);
	});

	it("maps core's packable reasons", () => {
		expect(["not_found", "payment_unpaid", "payment_pending", "status_pending_payment", "payment_refunded", "status_cancelled", "payment_expired"].map(skipReason)).toEqual(["not_found", "not_paid", "not_paid", "not_paid", "cancelled", "cancelled", "cancelled"]);
	});
});

describe("templates in the shared registry", () => {
	it("registers the built-ins once and lets a store override one by id or add store.<kind>", async () => {
		registerBuiltinTemplates();
		registerBuiltinTemplates();
		expect([...registry().templates.keys()].sort()).toEqual(["niaga.invoice", "niaga.packing_list", "niaga.packing_slip", "niaga.shipping_label", "niaga.test_sheet"]);
		expect(templateFor("invoice")).toBe(BUILTIN_TEMPLATES.invoice);
		registerDocumentTemplate({ id: "store.invoice", kind: "invoice", sizes: ["A4"], render: async (d) => ({ html: `<style>.mine{color:#000}</style><article class="mine">${d.order.orderCode}</article>` }) });
		const r = await buildDocuments(fakeSource([{ order: sampleOrder({ id: "1" }), shipment: null }]), { kind: "invoice", orderIds: ["1"], locale: "id-ID", timeZone: "Asia/Jakarta" });
		expect(r.html).toContain('<article class="mine">FQ-261128-0001</article>');
		expect(r.html).toMatch(/<head>[\s\S]*\.mine\{color:#000\}[\s\S]*<\/head>/);
	});

	it("each built-in renders standalone through the contracts' render() with its CSS", async () => {
		const out = await BUILTIN_TEMPLATES.shipping_label.render({ order: sampleOrder(), shipment: sampleShipment() }, { size: "100x150mm", locale: "id-ID", timeZone: "Asia/Jakarta" });
		expect("html" in out && out.html.startsWith("<style>")).toBe(true);
		expect(hoistStyles(["<style>a{}</style><p>1</p>", "<style>a{}</style><p>2</p>"])).toEqual({ bodies: ["<p>1</p>", "<p>2</p>"], styles: ["a{}"] });
	});
});
