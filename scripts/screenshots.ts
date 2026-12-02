/**
 * Screenshots for the README and docs, written to docs/screenshots/.
 *
 *   pnpm docs:shots                                   # stickers, invoice, list, test sheet (sample data, no server)
 *   BASE=http://localhost:4420 pnpm docs:shots        # also the station and print pages in a running example store
 *
 * Needs an installed Chromium (npx playwright-core install chromium). The admin screenshots sign in with EmDash's
 * dev bypass, so they only work against a dev server (examples/station-store). Never point it at a real store.
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { chromium, type APIRequestContext, type Page } from "playwright-core";
import { PNG } from "pngjs";
import { buildDocuments, flowSheet, stickerSheet, type BuildRequest } from "../src/documents/index.js";
import { fitStickers } from "../src/documents/page.js";
import { scanPage } from "../test/support/scan.js";
import { CSS_PX_PER_MM, DPI_203_SCALE, elementBitmap, openPrintPage } from "../test/support/browser.js";
import { fakeSource, NOW, sampleOrder, sampleShipment } from "../test/support/samples.js";

const OUT = new URL("../docs/screenshots/", import.meta.url);
mkdirSync(OUT, { recursive: true });
const file = (name: string) => new URL(name, OUT).pathname;

const source = fakeSource([
	{ order: sampleOrder({ id: "1" }), shipment: sampleShipment({ shipmentId: "101" }) },
	{ order: sampleOrder({ id: "2", buyerNote: undefined, shipTo: { ...sampleOrder().shipTo, name: "Rina Wulandari", phone: "+6281299998888" } }), shipment: sampleShipment({ shipmentId: "102", previousPrints: 1, label: { waybill: "JP4012345678", courierCode: "jnt", courierName: "J&T", serviceName: "EZ", serviceCode: "ez", routingCode: undefined } }) },
	{ order: sampleOrder({ id: "3" }), shipment: null },
	{
		order: sampleOrder({
			id: "4",
			buyer: { name: "Jamie Rivera", phone: "+12125550143" },
			shipTo: { name: "Jamie Rivera", phone: "+12125550143", line1: "350 Fifth Avenue, Apt 21B", locality: "New York", region: "NY", postalCode: "10118", country: "US" },
			buyerNote: "Leave with the doorman, please.",
			lines: [{ sku: "TEE-BLK-M", name: "Organic Cotton Tee", variantLabel: "Black, M", quantity: 2, unitPrice: { amount: 2400, currency: "USD" }, lineTotal: { amount: 4800, currency: "USD" }, weightGrams: 180 }],
			totalWeightGrams: 360,
		}),
		shipment: sampleShipment({ shipmentId: "104", label: { waybill: "1Z999AA10123456784", courierCode: "ups", courierName: "UPS", serviceName: "Ground", serviceCode: "gnd", routingCode: "NY 100 9-02" } }),
	},
]);

const ID = { locale: "id-ID", timeZone: "Asia/Jakarta", now: NOW };

/** A document page shot at twice the CSS size (sharp in a README), one element. */
async function shoot(name: string, req: Omit<BuildRequest, "locale" | "timeZone" | "now"> & Partial<BuildRequest>, selector: string, index = 0) {
	const doc = await buildDocuments(source, { ...ID, ...req });
	// Print media fills the page box, so the viewport is the paper's width.
	const widthMm = (req.kind === "invoice" || req.kind === "packing_list" ? flowSheet(doc.size) : stickerSheet(doc.size)).pageW;
	const page = await openPrintPage(doc.html, { widthMm, scale: 2 });
	await page.locator(selector).nth(index).screenshot({ path: file(name) });
	await page.close();
	console.log(`wrote docs/screenshots/${name}`);
}

const browser = await chromium.launch();
try {
	await shoot("label-100x150-id.png", { kind: "shipping_label", orderIds: ["1"], size: "100x150mm" }, ".sl");
	await shoot("label-4x6-en.png", { kind: "shipping_label", orderIds: ["4"], size: "4x6in", locale: "en-US", timeZone: "America/New_York" }, ".sl");
	await shoot("label-reprint-a6.png", { kind: "shipping_label", orderIds: ["2"], size: "A6" }, ".sl");
	await shoot("packing-slip.png", { kind: "packing_slip", orderIds: ["3"], size: "100x150mm" }, ".sl");
	await shoot("a4-4up.png", { kind: "shipping_label", orderIds: ["1", "2", "3", "4"], size: "A4-4up", slips: true }, ".np-sheet");
	await shoot("invoice-a6.png", { kind: "invoice", orderIds: ["1"], size: "A6" }, ".iv");
	await shoot("packing-list-a4.png", { kind: "packing_list", orderIds: ["1", "2", "3"], size: "A4" }, ".pl");
	await shoot("test-sheet.png", { kind: "test_sheet", orderIds: [], size: "100x150mm", storeName: "FaRaQueen" }, ".ts");

	// What a 203 dpi thermal head prints: 8 dots per mm, black or white, read back with ZXing.
	const doc = await buildDocuments(source, { ...ID, kind: "shipping_label", orderIds: ["1"], size: "100x150mm" });
	const page = await openPrintPage(doc.html, { widthMm: 100, scale: DPI_203_SCALE });
	const bitmap = await elementBitmap(page, ".sl");
	await page.close();
	const png = new PNG({ width: bitmap.width, height: bitmap.height });
	for (let i = 0; i < bitmap.data.length; i++) {
		const v = bitmap.data[i] ?? 255;
		png.data.set([v, v, v, 255], i * 4);
	}
	writeFileSync(file("label-203dpi-1bit.png"), PNG.sync.write(png));
	const found = scanPage(bitmap);
	console.log(`wrote docs/screenshots/label-203dpi-1bit.png (${bitmap.width}x${bitmap.height}); read back: Code 128 ${JSON.stringify(found.code128)}, QR ${JSON.stringify(found.qr)}`);

	if (process.env.BASE) await adminShots(process.env.BASE);
} finally {
	await browser.close();
}

async function adminShots(base: string) {
	const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 }, deviceScaleFactor: 1 });
	const page = await ctx.newPage();
	const errors: string[] = [];
	page.on("console", (m) => m.type() === "error" && errors.push(m.text()));
	page.on("pageerror", (e) => errors.push(e.message));
	await page.goto(`${base}/_emdash/api/setup/dev-bypass`);
	await page.goto(`${base}/_emdash/api/auth/dev-bypass?redirect=/_emdash/admin`);
	const api = page.request;
	const H = { "X-EmDash-Request": "1" };
	const P = `${base}/_emdash/api/plugins/niaga-autoprint`;
	const CORE = `${base}/_emdash/api/plugins/niaga-commerce`;
	const json = async <T>(r: Awaited<ReturnType<APIRequestContext["get"]>>) => ((await r.json()) as { data: T }).data;

	// A paused station with two labels waiting, so the queue shows what will print.
	const station = await json<{ id: string }>(await api.post(`${P}/station/save`, { headers: H, data: { name: "Packing desk 1", paused: true } }));
	// A dev server that just started may reload the admin once while Vite optimises dependencies: retry.
	for (let attempt = 0; ; attempt++) {
		try {
			await page.waitForLoadState("networkidle").catch(() => undefined);
			await page.evaluate((id) => localStorage.setItem("niaga-autoprint-station", id), station.id);
			break;
		} catch (err) {
			if (attempt >= 4) throw err;
			await page.waitForTimeout(2000);
		}
	}
	const ids: number[] = [];
	for (const [name, phone] of [
		["Siti Aminah", "081234567890"],
		["Rina Wulandari", "081299998888"],
	] as const) {
		const buyer = await chromium.launch().then((b) => b.newContext());
		const b = buyer.request;
		const product = (await (await b.get(`${base}/api/niaga/products/kaos-polos-katun`)).json()) as { variants: { id: number; sku: string }[] };
		const variant = product.variants.find((v) => v.sku === "KPK-HTM-M")!.id;
		await b.post(`${base}/api/niaga/cart`, { data: { action: "add", variantId: variant, qty: 1 } });
		const order = (await (await b.post(`${base}/api/niaga/checkout`, { data: { name, phone, address: { line1: "Jl. Dago No. 12", areaId: "MOCK-40132", areaLabel: "Coblong, Bandung, Jawa Barat. 40132", postalCode: "40132" }, courier: { code: "jne", service: "reg" } } })).json()) as { code: string; paymentUrl: string };
		await b.post(`${base}${order.paymentUrl}`, { headers: { origin: base }, maxRedirects: 0 });
		const rows = await json<{ rows: { id: number }[] }>(await api.get(`${CORE}/orders?tab=needs_courier&q=${order.code}`, { headers: H }));
		ids.push(rows.rows[0]!.id);
		await buyer.browser()?.close();
	}
	await api.post(`${CORE}/orders/action`, { headers: H, data: { action: "book", ids } });
	await api.post(`${CORE}/maintenance/run`, { headers: H, data: { task: "minute" } });

	const shotAdmin = async (path: string, name: string, width: number, height: number, ready: (p: Page) => Promise<unknown>) => {
		await page.setViewportSize({ width, height });
		await page.goto(`${base}/_emdash/admin/plugins/niaga-autoprint${path}`);
		// EmDash greets a new dev user once with a dialog; close it so it does not cover the page.
		await page.getByRole("button", { name: "Close", exact: true }).click({ timeout: 3000 }).catch(() => undefined);
		await ready(page);
		await page.waitForTimeout(600);
		await page.screenshot({ path: file(name) });
		console.log(`wrote docs/screenshots/${name}`);
	};
	const stationReady = (p: Page) => p.getByRole("button", { name: /^(Resume|Lanjutkan)$/ }).waitFor();
	await shotAdmin("/", "station-desktop.png", 1280, 1500, stationReady);
	await shotAdmin("/", "station-mobile.png", 390, 1700, stationReady);
	const printReady = (p: Page) => p.locator("iframe.na-preview").waitFor();
	await shotAdmin(`/print?kind=shipping_label&ids=${ids.join(",")}&size=100x150mm`, "print-desktop.png", 1280, 1400, printReady);
	await shotAdmin(`/print?kind=shipping_label&ids=${ids.join(",")}&size=A4-4up`, "print-mobile.png", 390, 1500, printReady);
	console.log(errors.length ? `console errors:\n${errors.join("\n")}` : "no console errors");
	await ctx.close();
}

export { CSS_PX_PER_MM, fitStickers };
