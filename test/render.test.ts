/**
 * The scannability check on the whole sticker, as printed: the real print page rendered in Chromium at 203 dpi with
 * print media, thresholded to 1-bit (a thermal head has no grey), and every Code 128 and QR on it read back with
 * ZXing. Also checks the layout holds: the footer stays inside the 3 mm margin on a long order.
 */
import type { PaperSize } from "emdash-niaga-commerce-contracts";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { buildDocuments, publicTrackingUrl, stickerSheet, TEST_BARCODE } from "../src/documents/index.js";
import { browser, closeBrowser, elementBitmap, openPrintPage } from "./support/browser.js";
import { bleed, scanPage } from "./support/scan.js";
import { fakeSource, NOW, sampleOrder, sampleShipment } from "./support/samples.js";

let available = false;
beforeAll(async () => {
	available = !!(await browser());
	if (!available) console.warn("render.test: no Chromium installed (npx playwright-core install chromium); browser checks skipped");
}, 60_000);
afterAll(() => closeBrowser());

const WAYBILLS = ["1612281234567890", "SPXID01320989330A", "JP4012345678"];
const longLines = Array.from({ length: 14 }, (_, i) => ({ sku: `SKU-${i}`, name: `Gamis Rayon Premium Motif ${i + 1}`, variantLabel: "Navy, XL", quantity: 1 + (i % 3), weightGrams: 300 }));

const source = fakeSource(
	WAYBILLS.map((w, i) => ({
		order: sampleOrder({
			id: String(i + 1),
			...(i === 2
				? {
						lines: longLines,
						buyerNote: "Tolong dibungkus dengan bubble wrap tebal dua lapis ya kak, ini kado untuk ibu saya yang ulang tahun minggu depan. Titip di pos satpam kalau rumah kosong.",
						shipTo: { ...sampleOrder().shipTo, line1: "Perumahan Griya Asri Blok C7 No. 12A, Jl. Raya Cibaduyut Lama Gang Melati III RT 004 RW 011, dekat masjid Al Ikhlas" },
					}
				: {}),
		}),
		shipment: sampleShipment({ shipmentId: String(101 + i), label: { waybill: w, ...(i === 1 ? { routingCode: undefined } : {}) } }),
	})),
);

async function rendered(size: PaperSize, kind: "shipping_label" | "test_sheet" = "shipping_label") {
	const doc = await buildDocuments(source, { kind, orderIds: ["1", "2", "3"], size, locale: "id-ID", timeZone: "Asia/Jakarta", now: NOW });
	return { doc, page: await openPrintPage(doc.html, { widthMm: stickerSheet(size).pageW }) };
}

describe("full stickers at 203 dpi, 1-bit (Chromium + ZXing)", () => {
	for (const size of ["100x150mm", "4x6in", "A6"] as const) {
		it(`every code on the ${size} label reads back`, async (ctx) => {
			if (!available) return ctx.skip();
			const { doc, page } = await rendered(size);
			try {
				expect(doc.documents).toHaveLength(3);
				for (let i = 0; i < 3; i++) {
					const order = sampleOrder({ id: String(i + 1) });
					const bitmap = await elementBitmap(page, ".sl", i);
					// The bitmap is the sticker at 8 dots per mm.
					expect(Math.abs(bitmap.width - 32 - stickerSheet(size).docW * 8)).toBeLessThanOrEqual(2);
					const found = scanPage(bitmap);
					expect(found.code128.sort(), `${size} #${i + 1}`).toEqual([WAYBILLS[i]!, order.orderCode].sort());
					expect(found.qr.sort(), `${size} #${i + 1}`).toEqual([WAYBILLS[i]!, publicTrackingUrl(order, null)!].sort());
				}
			} finally {
				await page.close();
			}
		});
	}

	it("the waybill still reads with one dot of thermal bleed on the 100x150 sticker", async (ctx) => {
		if (!available) return ctx.skip();
		const { page } = await rendered("100x150mm");
		try {
			const found = scanPage(bleed(await elementBitmap(page, ".sl", 0), 1, { symmetric: false }));
			expect(found.code128).toContain(WAYBILLS[0]);
		} finally {
			await page.close();
		}
	});

	it("four per A4 sheet: every sticker's waybill and order code read back, zoomed to 95% for a laser printer", async (ctx) => {
		if (!available) return ctx.skip();
		const { page } = await rendered("A4-4up");
		try {
			expect(await page.locator(".np-sheet").count()).toBe(1);
			for (let i = 0; i < 3; i++) {
				const found = scanPage(await elementBitmap(page, ".np-cell", i));
				expect(found.code128).toContain(WAYBILLS[i]);
				expect(found.code128).toContain(sampleOrder({ id: String(i + 1) }).orderCode);
			}
		} finally {
			await page.close();
		}
	});

	it("a long order: rows that do not fit fold into '+N more' and the footer stays inside the 3 mm margin", async (ctx) => {
		if (!available) return ctx.skip();
		for (const size of ["100x150mm", "A6", "A4-4up"] as const) {
			const { page } = await rendered(size);
			try {
				const r = await page.evaluate(() => {
					const sl = document.querySelectorAll<HTMLElement>(".sl")[2]!;
					const foot = sl.querySelector(".sl-foot")!.getBoundingClientRect();
					const box = sl.getBoundingClientRect();
					const pxPerMm = (box.width / Number(sl.dataset.mmw)) || 1;
					return { gapMm: (box.bottom - foot.bottom) / pxPerMm, hidden: sl.querySelectorAll("li[data-item][hidden]").length, more: sl.querySelector("[data-more-n]")!.textContent };
				});
				expect(r.gapMm, size).toBeGreaterThanOrEqual(2.9);
				expect(r.hidden, size).toBeGreaterThan(0);
				expect(r.more, size).toBe(`+${r.hidden + 2}`); // 2 rows were never rendered (14 lines, 12 rows)
			} finally {
				await page.close();
			}
		}
	});

	it("the test sheet's barcode and QR read back on every label size", async (ctx) => {
		if (!available) return ctx.skip();
		for (const size of ["100x150mm", "4x6in", "A6"] as const) {
			const { page } = await rendered(size, "test_sheet");
			try {
				const found = scanPage(await elementBitmap(page, ".ts", 0));
				expect(found.code128, size).toEqual([TEST_BARCODE]);
				expect(found.qr, size).toEqual([`Niaga print test ${size}`]);
			} finally {
				await page.close();
			}
		}
	});
});
