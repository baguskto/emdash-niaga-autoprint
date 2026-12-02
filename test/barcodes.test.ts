/** Ported from FaRaQueen test/barcodes.test.ts: Code 128 encoding, module sizing, and the 203 dpi scan check. */
import { describe, expect, it } from "vitest";
import { BarcodeError, canCode128, CODE128, code128Module, code128Modules, code128Svg, code128Values, code128Widths, DOT_MM, qrModule, qrSvg } from "../src/documents/barcodes.js";
import { scan } from "./support/scan.js";

const checksum = (values: number[]) => values.reduce((s, v, i) => s + v * (i === 0 ? 1 : i), 0) % 103;

describe("Code 128 encoding", () => {
	it("uses the standard symbol table", () => {
		expect(CODE128).toHaveLength(107);
		CODE128.forEach((p, i) => expect([...p].reduce((s, d) => s + Number(d), 0)).toBe(i === 106 ? 13 : 11));
		// ISO/IEC 15417 table: value 0 (space), Start A/B/C, Stop.
		expect([CODE128[0], CODE128[103], CODE128[104], CODE128[105], CODE128[106]]).toEqual(["212222", "211412", "211214", "211232", "2331112"]);
	});

	it("matches the worked check digit examples", () => {
		// Wikipedia "Code 128", check digit: "PJJ123C" with Start A sums to 878, remainder 54. Start B adds one: 55.
		expect(checksum([103, 48, 42, 42, 17, 18, 19, 35])).toBe(54);
		expect(code128Values("PJJ123C")).toEqual([104, 48, 42, 42, 17, 18, 19, 35, 55, 106]);
		// Wikipedia GS1 example: [Start C] [FNC1] 42 18 40 20 50 [Code A] 16 has check symbol 92.
		expect(checksum([105, 102, 42, 18, 40, 20, 50, 101, 16])).toBe(92);
	});

	it("switches to set C for digit runs (ISO/IEC 15417 Annex E)", () => {
		// All digits, even length: Start C, two digits per symbol.
		expect(code128Values("1612281234567890")).toEqual([105, 16, 12, 28, 12, 34, 56, 78, 90, 92, 106]);
		// Four or more digits at the end: Code C after the letters.
		expect(code128Values("JP4012345678").slice(0, 5)).toEqual([104, 42, 48, 99, 40]);
		// An odd run keeps its first digit in set B; a digit left over after set C goes back to set B.
		expect(code128Values("12345").slice(0, -2)).toEqual([105, 12, 34, 100, 21]);
		expect(code128Values("SPXID01320989330A").slice(0, -2)).toEqual([104, 51, 48, 56, 41, 36, 16, 99, 13, 20, 98, 93, 30, 100, 33]);
		// Six digits in the middle switch; three do not.
		expect(code128Values("FQ-261128-7KQ2")).toContain(99);
		expect(code128Values("AB123CD")).not.toContain(99);
		for (const t of ["1612281234567890", "JP4012345678", "12345", "FQ-261128-7KQ2"]) {
			const v = code128Values(t);
			expect(v.at(-2)).toBe(checksum(v.slice(0, -2)));
		}
	});

	it("rejects what it cannot encode, with a code", () => {
		expect(() => code128Values("résumé")).toThrow(BarcodeError);
		expect(() => code128Values("")).toThrow(/empty/);
		expect(canCode128("résumé")).toBe(false);
		expect(canCode128("JNE0012345678")).toBe(true);
	});

	it("is shorter than plain set B for numeric waybills", () => {
		expect(code128Modules("1612281234567890")).toBe(10 * 11 + 13);
		expect(code128Modules("1612281234567890")).toBeLessThan((16 + 2) * 11 + 13);
		expect(code128Widths("1").startsWith("211214")).toBe(true);
	});

	it("picks the widest whole-dot module that fits", () => {
		expect(code128Module("1612281234567890", 88)).toBe(4 * DOT_MM);
		expect(code128Module("SPXID01320989330A", 88)).toBe(3 * DOT_MM);
		expect(code128Module("SPXID01320989330A", 40)).toBe(2 * DOT_MM);
		const svg = code128Svg("JNE0012345678", { moduleMm: 0.375, heightMm: 16 });
		expect(svg).toContain("<rect");
		expect(svg).toContain('height="16mm"');
		expect(svg).toContain('shape-rendering="crispEdges"');
		expect(svg).toContain('data-code128="JNE0012345678"');
	});

	it("escapes the accessible name", () => {
		expect(code128Svg("A&B", { label: 'say "hi" <b>' })).toContain('aria-label="say &quot;hi&quot; &lt;b&gt;"');
	});
});

describe("scannable at 203 dpi, 1-bit (ZXing)", () => {
	// Waybill shapes of common Indonesian couriers, SPX's long alphanumeric one, and an order code.
	const samples = ["1612281234567890", "JP4012345678", "004123456789", "10001234567890", "IDE701234567890", "SPXID01320989330A", "FQ-261128-7KQ2", "MOCK00000001"];

	for (const text of samples) {
		it(`reads ${text} at the module the 100x150 sticker uses`, () => {
			const moduleMm = code128Module(text, 92);
			expect(scan(code128Svg(text, { moduleMm, heightMm: 13 }), "code128")).toBe(text);
		});
	}

	it("reads on the narrower 4x6 in and A6 inner widths too", () => {
		for (const text of samples) for (const inner of [93.6, 97]) expect(scan(code128Svg(text, { moduleMm: code128Module(text, inner), heightMm: 13 }), "code128")).toBe(text);
	});

	it("still reads with one dot of thermal bleed, and at the 2-dot floor", () => {
		for (const text of ["1612281234567890", "SPXID01320989330A"]) {
			expect(scan(code128Svg(text, { moduleMm: code128Module(text, 92), heightMm: 16 }), "code128", { bleed: 1 })).toBe(text);
			expect(scan(code128Svg(text, { moduleMm: 2 * DOT_MM, heightMm: 10 }), "code128")).toBe(text);
		}
	});

	it("fails where a real printer would: 1-dot bars with bleed (negative control)", () => {
		expect(() => scan(code128Svg("SPXID01320989330A", { moduleMm: DOT_MM, heightMm: 10 }), "code128", { bleed: 1 })).toThrow();
	});

	it("reads the tracking QR and a waybill QR", () => {
		const url = "https://store.example/orders/FQ-261128-7KQ2";
		const m = qrModule(url, 17.5);
		expect(m / DOT_MM).toBeGreaterThanOrEqual(2);
		expect(scan(qrSvg(url, { moduleMm: m }), "qr")).toBe(url);
		expect(scan(qrSvg("1612281234567890", { moduleMm: qrModule("1612281234567890", 17) }), "qr", { bleed: 1 })).toBe("1612281234567890");
	});
});
