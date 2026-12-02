/**
 * Barcodes for print, rendered on the server as SVG. Pure JS so it runs inside a Worker. Ported from FaRaQueen's
 * barcodes.ts (proven on JNE, J&T, SiCepat, ID Express and SPX waybills).
 *
 * Sizes are in millimetres and snap to whole printer dots: a 203 dpi thermal head prints 8 dots per mm (0.125 mm per
 * dot), so a bar of 3 dots is 0.375 mm. A module that is not a whole number of dots gets rounded differently from bar
 * to bar, which is what makes cheap thermal labels fail to scan.
 */
import { encode } from "uqr";

/** One dot of a 203 dpi head (8 dots per mm). */
export const DOT_MM = 0.125;

/** 203 dpi is 8 dots per mm. */
export const DOTS_PER_MM = 8;

// Code 128 bar/space widths for values 0..106 (106 = stop).
export const CODE128 = (
	"212222 222122 222221 121223 121322 131222 122213 122312 132212 221213 221312 231212 112232 122132 122231 113222 123122 123221 223211 221132 " +
	"221231 213212 223112 312131 311222 321122 321221 312212 322112 322211 212123 212321 232121 111323 131123 131321 112313 132113 132311 211313 " +
	"231113 231311 112133 112331 132131 113123 113321 133121 313121 211331 231131 213113 213311 213131 311123 311321 331121 312113 312311 332111 " +
	"314111 221411 431111 111224 111422 121124 121421 141122 141221 112214 112412 122114 122411 142112 142211 241211 221114 413111 241112 134111 " +
	"111242 121142 121241 114212 124112 124211 411212 421112 421211 212141 214121 412121 111143 111341 131141 114113 114311 411113 411311 113141 " +
	"114131 311141 411131 211412 211214 211232 2331112"
).split(" ");

const START_B = 104;
const START_C = 105;
const TO_B = 100; // "Code B" while in set C
const TO_C = 99; // "Code C" while in set B
const STOP = 106;

/** Thrown for text Code 128 cannot carry (empty, or outside printable ASCII). */
export class BarcodeError extends Error {
	constructor(
		message: string,
		readonly code: "empty" | "unsupported_character",
	) {
		super(message);
	}
}

/**
 * Code 128 values with start, checksum and stop. Printable ASCII in set B; runs of digits switch to set C (two digits
 * per symbol) by the rule in ISO/IEC 15417 Annex E: four or more digits at the start or end, six or more in the
 * middle. A 16-digit JNE waybill becomes 10 symbols instead of 18, so its bars can be wider in the same space.
 */
export function code128Values(text: string): number[] {
	for (const ch of text) {
		const c = ch.charCodeAt(0);
		if (c < 32 || c > 126 || ch.length > 1) throw new BarcodeError(`character not supported in Code 128: ${JSON.stringify(ch)}`, "unsupported_character");
	}
	if (!text) throw new BarcodeError("empty barcode", "empty");
	const n = text.length;
	const isDigit = (i: number) => i < n && text.charCodeAt(i) >= 48 && text.charCodeAt(i) <= 57;
	const digitRun = (i: number) => {
		let j = i;
		while (isDigit(j)) j++;
		return j - i;
	};

	const first = digitRun(0);
	let set: "B" | "C" = first >= 4 || (first === n && n % 2 === 0) ? "C" : "B";
	const values = [set === "C" ? START_C : START_B];
	let i = 0;
	while (i < n) {
		if (set === "C") {
			if (digitRun(i) >= 2) {
				values.push(Number(text.slice(i, i + 2)));
				i += 2;
				continue;
			}
			values.push(TO_B);
			set = "B";
			continue;
		}
		const run = digitRun(i);
		if (run >= 6 || (run >= 4 && i + run === n)) {
			// An odd run keeps its first digit in set B so set C gets whole pairs.
			if (run % 2 === 1) {
				values.push(text.charCodeAt(i) - 32);
				i++;
			}
			values.push(TO_C);
			set = "C";
			continue;
		}
		values.push(text.charCodeAt(i) - 32);
		i++;
	}
	const checksum = values.reduce((sum, v, k) => sum + v * (k === 0 ? 1 : k), 0) % 103;
	return [...values, checksum, STOP];
}

/** Bar and space widths in modules, alternating bar, space, bar... from the start symbol to the stop bar. */
export const code128Widths = (text: string) =>
	code128Values(text)
		.map((v) => CODE128[v])
		.join("");

/** Width of the symbol in modules, without quiet zones. */
export const code128Modules = (text: string) => [...code128Widths(text)].reduce((s, w) => s + Number(w), 0);

/** Minimum quiet zone on each side, in modules (ISO/IEC 15417). */
export const QUIET_MODULES = 10;

/** True when Code 128 can carry the text (printable ASCII, not empty). */
export function canCode128(text: string): boolean {
	try {
		code128Values(text);
		return true;
	} catch {
		return false;
	}
}

/**
 * The widest module, in whole dots, that fits `maxWidthMm` including both quiet zones. Prefers 4 dots (0.5 mm), never
 * goes below 2 dots (0.25 mm): anything thinner bleeds together on a 203 dpi head.
 */
export function code128Module(text: string, maxWidthMm: number, dots: number[] = [4, 3, 2]): number {
	const total = code128Modules(text) + 2 * QUIET_MODULES;
	for (const d of dots) if (total * d * DOT_MM <= maxWidthMm) return d * DOT_MM;
	return (dots[dots.length - 1] ?? 2) * DOT_MM;
}

export const escAttr = (s: string) => s.replace(/[<>&"]/g, (c) => ({ "<": "&lt;", ">": "&gt;", "&": "&amp;", '"': "&quot;" })[c]!);

export interface BarcodeSvgOptions {
	/** Width of one module in mm; use a multiple of DOT_MM. */
	moduleMm?: number;
	heightMm?: number;
	/** Quiet zone each side, in modules. */
	quiet?: number;
	/** Accessible name. */
	label?: string;
}

/** Code 128 as an SVG sized in mm (1 viewBox unit = 1 module), crisp edges, black bars only. */
export function code128Svg(text: string, opts: BarcodeSvgOptions = {}): string {
	const moduleMm = opts.moduleMm ?? 0.375;
	const heightMm = opts.heightMm ?? 15;
	const quiet = opts.quiet ?? QUIET_MODULES;
	const widths = code128Widths(text);
	let x = quiet;
	let bars = "";
	[...widths].forEach((w, k) => {
		const width = Number(w);
		if (k % 2 === 0) bars += `<rect x="${x}" y="0" width="${width}" height="1"/>`;
		x += width;
	});
	const total = x + quiet;
	const wMm = +(total * moduleMm).toFixed(3);
	return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${total} 1" width="${wMm}mm" height="${heightMm}mm" preserveAspectRatio="none" shape-rendering="crispEdges" fill="#000" role="img" aria-label="${escAttr(opts.label ?? `Barcode ${text}`)}" data-code128="${escAttr(text)}">${bars}</svg>`;
}

export type QrEcc = "L" | "M" | "Q" | "H";

/** QR modules (true = dark), without the quiet zone. Error correction M survives a scuffed or taped label. */
export function qrMatrix(text: string, ecc: QrEcc = "M"): boolean[][] {
	return encode(text, { ecc, border: 0 }).data;
}

export interface QrSvgOptions {
	moduleMm?: number;
	ecc?: QrEcc;
	quiet?: number;
	label?: string;
}

/** The module size, in whole dots, that keeps the QR (with its quiet zone) within `maxMm`, at least 2 dots. */
export function qrModule(text: string, maxMm: number, opts: { ecc?: QrEcc; quiet?: number } = {}): number {
	const size = qrMatrix(text, opts.ecc).length + 2 * (opts.quiet ?? 4);
	return Math.max(2, Math.floor(maxMm / size / DOT_MM)) * DOT_MM;
}

/** QR code as one SVG path sized in mm, with the 4-module quiet zone of ISO/IEC 18004. */
export function qrSvg(text: string, opts: QrSvgOptions = {}): string {
	const m = qrMatrix(text, opts.ecc);
	const quiet = opts.quiet ?? 4;
	const moduleMm = opts.moduleMm ?? 0.5;
	const size = m.length + 2 * quiet;
	let d = "";
	m.forEach((row, y) => {
		let x = 0;
		while (x < row.length) {
			if (!row[x]) {
				x++;
				continue;
			}
			let end = x;
			while (end < row.length && row[end]) end++;
			d += `M${x + quiet} ${y + quiet}h${end - x}v1h${x - end}z`;
			x = end;
		}
	});
	const mm = +(size * moduleMm).toFixed(3);
	return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${size} ${size}" width="${mm}mm" height="${mm}mm" shape-rendering="crispEdges" role="img" aria-label="${escAttr(opts.label ?? `QR ${text}`)}" data-qr="${escAttr(text)}"><path fill="#000" d="${d}"/></svg>`;
}
