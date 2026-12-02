/**
 * Paper sizes and how documents land on them. Sizes are the contracts' `PaperSize`. Labels are one sticker per page on
 * a thermal roll (100x150 mm, 4x6 in, A6) or four per sheet with cut lines on an office printer (A4, US letter).
 */
import type { DocumentKind, PaperSize } from "emdash-niaga-commerce-contracts";

export interface Sheet {
	size: PaperSize;
	/** Page size in mm, for `@page`. */
	pageW: number;
	pageH: number;
	/** Size of one document in mm, as laid out before zoom. */
	docW: number;
	docH: number;
	/** Documents per page, in a grid of cols x rows. 1 for a roll. */
	cols: number;
	rows: number;
	/** Zoom of each document inside its cell (multi-up keeps a margin from the cut lines). */
	zoom: number;
	/** Page margin in mm for flowing documents (invoices, lists); 0 for stickers. */
	margin: number;
}

// Inch sizes in mm, exact to 0.1 mm: 4 x 6 in and US letter (8.5 x 11 in).
const PAGES: Record<PaperSize, { w: number; h: number }> = {
	"100x150mm": { w: 100, h: 150 },
	"4x6in": { w: 101.6, h: 152.4 },
	A6: { w: 105, h: 148 },
	A5: { w: 148, h: 210 },
	A4: { w: 210, h: 297 },
	letter: { w: 215.9, h: 279.4 },
	"A4-4up": { w: 210, h: 297 },
	"letter-4up": { w: 215.9, h: 279.4 },
};

/** Sizes each document kind can print on, default first. */
export const KIND_SIZES: Record<DocumentKind, PaperSize[]> = {
	shipping_label: ["100x150mm", "4x6in", "A6", "A4-4up", "letter-4up"],
	packing_slip: ["100x150mm", "4x6in", "A6", "A4-4up", "letter-4up"],
	invoice: ["A5", "A6", "A4", "letter"],
	packing_list: ["A4", "letter"],
	test_sheet: ["100x150mm", "4x6in", "A6"],
};

export const LABEL_SIZES = KIND_SIZES.shipping_label;

export const isPaperSize = (s: unknown): s is PaperSize => typeof s === "string" && s in PAGES;

/** The size to use for a kind: the asked one when the kind supports it, else the kind's default. */
export function sizeFor(kind: DocumentKind, asked: unknown): PaperSize {
	const sizes = KIND_SIZES[kind];
	return isPaperSize(asked) && sizes.includes(asked) ? asked : sizes[0]!;
}

/** How a sticker-type document (label, slip, test sheet) lands on a size. */
export function stickerSheet(size: PaperSize): Sheet {
	const page = PAGES[size];
	if (size === "A4-4up" || size === "letter-4up") {
		const cellW = page.w / 2;
		const cellH = page.h / 2;
		// The 100x150 sticker, zoomed to keep about 2.5 mm from the cut lines and the printer's unprintable edge.
		const zoom = Math.floor(Math.min((cellW - 5) / 100, (cellH - 6) / 150) * 100) / 100;
		return { size, pageW: page.w, pageH: page.h, docW: 100, docH: 150, cols: 2, rows: 2, zoom, margin: 0 };
	}
	return { size, pageW: page.w, pageH: page.h, docW: page.w, docH: page.h, cols: 1, rows: 1, zoom: 1, margin: 0 };
}

/** How a flowing document (invoice, packing list) lands on a size: one per page with a print margin. */
export function flowSheet(size: PaperSize): Sheet {
	const page = PAGES[size];
	const margin = page.w <= 110 ? 6 : 10;
	return { size, pageW: page.w, pageH: page.h, docW: page.w - 2 * margin, docH: page.h - 2 * margin, cols: 1, rows: 1, zoom: 1, margin };
}

/** Rounded to 0.01 mm for CSS. */
export const mm = (n: number) => `${Math.round(n * 100) / 100}mm`;

/** `@page` rule for a sheet. */
export const pageCss = (s: Sheet) => `@page { size: ${mm(s.pageW)} ${mm(s.pageH)}; margin: ${s.margin ? mm(s.margin) : "0"}; }`;
