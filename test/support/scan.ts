/**
 * The scannability check: rasterises barcodes the way a 203 dpi thermal head prints them (8 dots per mm, one pixel
 * per dot, pure black or white, no grey), then reads them back with ZXing (ported from FaRaQueen's test/scan.ts and
 * scripts/check-print-scan.ts; resvg replaces sharp, so no native build step).
 *
 * `bleed` models thermal dot gain: every black run grows by that many dots before reading, so bars get wider and
 * spaces narrower, as on a worn head or a high darkness setting.
 */
import { Resvg } from "@resvg/resvg-js";
import { BinaryBitmap, Code128Reader, DecodeHintType, HybridBinarizer, QRCodeReader, RGBLuminanceSource } from "@zxing/library";

export const DOTS_PER_MM = 8;

/** mm sizes in the SVG become whole pixels at 8 px/mm, so 1 px is one printer dot. */
export const atDots = (svg: string, dotsPerMm = DOTS_PER_MM) => svg.replace(/(width|height)="([\d.]+)mm"/g, (_, k: string, v: string) => `${k}="${Math.round(Number(v) * dotsPerMm)}"`);

export interface Bitmap {
	/** One byte per pixel: 0 black, 255 white. */
	data: Uint8ClampedArray;
	width: number;
	height: number;
}

/** RGBA to a 1-bit bitmap (threshold at mid grey), with a white margin around it. */
export function oneBit(rgba: Uint8Array | Uint8ClampedArray, width: number, height: number, margin = 0): Bitmap {
	const W = width + 2 * margin;
	const H = height + 2 * margin;
	const data = new Uint8ClampedArray(W * H).fill(255);
	for (let y = 0; y < height; y++) {
		for (let x = 0; x < width; x++) {
			const i = (y * width + x) * 4;
			const a = (rgba[i + 3] ?? 255) / 255;
			// Composite on white paper, then ITU-R BT.601 luma.
			const lum = (0.299 * (rgba[i] ?? 0) + 0.587 * (rgba[i + 1] ?? 0) + 0.114 * (rgba[i + 2] ?? 0)) * a + 255 * (1 - a);
			data[(y + margin) * W + x + margin] = lum < 128 ? 0 : 255;
		}
	}
	return { data, width: W, height: H };
}

/**
 * Thermal dot gain: every black run grows by `dots` pixels (to the right and downwards), so a bar gains `dots` and the
 * space after it loses as much. `symmetric` grows both sides (2 x dots), a much worse head. FaRaQueen modelled the
 * same with a blur and a high threshold.
 */
export function bleed(b: Bitmap, dots: number, opts: { symmetric?: boolean } = {}): Bitmap {
	if (dots <= 0) return b;
	const { width: W, height: H } = b;
	const back = opts.symmetric === false ? 0 : dots;
	// Separable dilation: rows first, then columns of the result, so no row keeps the undamaged pattern.
	const rows = new Uint8ClampedArray(b.data);
	for (let y = 0; y < H; y++) {
		for (let x = 0; x < W; x++) {
			if (b.data[y * W + x] !== 0) continue;
			for (let d = -back; d <= dots; d++) if (x + d >= 0 && x + d < W) rows[y * W + x + d] = 0;
		}
	}
	const out = new Uint8ClampedArray(rows);
	for (let y = 0; y < H; y++) {
		for (let x = 0; x < W; x++) {
			if (rows[y * W + x] !== 0) continue;
			for (let d = -back; d <= dots; d++) if (y + d >= 0 && y + d < H) out[(y + d) * W + x] = 0;
		}
	}
	return { data: out, width: W, height: H };
}

/** An SVG barcode as a 203 dpi 1-bit bitmap with a 3 mm white margin. */
export function rasterSvg(svg: string, opts: { bleed?: number } = {}): Bitmap {
	const img = new Resvg(atDots(svg), { background: "white", shapeRendering: 1, fitTo: { mode: "original" } }).render();
	const b = oneBit(img.pixels, img.width, img.height, 24);
	return bleed(b, opts.bleed ?? 0, { symmetric: false });
}

/**
 * The format's own reader, not MultiFormatReader: with TRY_HARDER the multi reader also runs every other symbology,
 * so a QR would come back from a "Code 128" read.
 */
export function decode(b: Bitmap, format: "code128" | "qr"): string {
	const hints = new Map<DecodeHintType, unknown>([[DecodeHintType.TRY_HARDER, true]]);
	const bitmap = new BinaryBitmap(new HybridBinarizer(new RGBLuminanceSource(b.data, b.width, b.height)));
	return (format === "qr" ? new QRCodeReader() : new Code128Reader()).decode(bitmap, hints).getText();
}

/** Reads one SVG barcode at 203 dpi, 1-bit. Throws when ZXing cannot read it. */
export const scan = (svg: string, format: "code128" | "qr", opts: { bleed?: number } = {}) => decode(rasterSvg(svg, opts), format);

const crop = (b: Bitmap, x: number, y: number, w: number, h: number): Bitmap => {
	const out = new Uint8ClampedArray(w * h);
	for (let r = 0; r < h; r++) out.set(b.data.subarray((y + r) * b.width + x, (y + r) * b.width + x + w), r * w);
	return { data: out, width: w, height: h };
};

const tryDecode = (b: Bitmap, format: "code128" | "qr") => {
	try {
		return decode(b, format);
	} catch {
		return null;
	}
};

/**
 * Every Code 128 and QR on a whole page bitmap (a rendered sticker). ZXing reads one code per image, so the page is cut
 * into overlapping windows: 20 mm bands every 5 mm at full, half and three-quarter width for Code 128 (a frame line or
 * a neighbouring code in the same row trips it; a hand scanner aimed at the barcode sees neither), and 30 mm and 22 mm
 * squares every 5 mm for QR.
 */
export function scanPage(b: Bitmap, dotsPerMm = DOTS_PER_MM): { code128: string[]; qr: string[] } {
	const { width: W, height: H } = b;
	const found = { code128: new Set<string>(), qr: new Set<string>() };
	const starts = (total: number, size: number, step: number) => [...new Set([...Array.from({ length: Math.max(0, Math.floor((total - size) / step)) + 1 }, (_, i) => i * step), Math.max(0, total - size)])];
	const band = Math.min(Math.round(20 * dotsPerMm), H);
	const windows: [number, number][] = [[0, W], ...[0.5, 0.75].flatMap((f) => starts(W, Math.round(W * f), Math.round(W * 0.125)).map((x0) => [x0, Math.round(W * f)] as [number, number]))];
	for (const y of starts(H, band, Math.round(5 * dotsPerMm))) {
		for (const [x, w] of windows) {
			const t = tryDecode(crop(b, x, y, w, band), "code128");
			if (t) found.code128.add(t);
		}
	}
	for (const size of [30, 22]) {
		const sq = Math.min(Math.round(size * dotsPerMm), W, H);
		for (const y of starts(H, sq, Math.round(5 * dotsPerMm))) {
			for (const x of starts(W, sq, Math.round(5 * dotsPerMm))) {
				const t = tryDecode(crop(b, x, y, sq, sq), "qr");
				if (t) found.qr.add(t);
			}
		}
	}
	return { code128: [...found.code128], qr: [...found.qr] };
}

/** The SVG barcodes inside rendered HTML, with the value each one carries. */
export function barcodesIn(html: string): { svg: string; kind: "code128" | "qr"; value: string }[] {
	const out: { svg: string; kind: "code128" | "qr"; value: string }[] = [];
	const unescape = (s: string) => s.replace(/&quot;/g, '"').replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&amp;/g, "&");
	for (const m of html.matchAll(/<svg\b[^>]*?data-(code128|qr)="([^"]*)"[^>]*>[\s\S]*?<\/svg>/g)) {
		out.push({ svg: m[0], kind: m[1] as "code128" | "qr", value: unescape(m[2] ?? "") });
	}
	return out;
}
