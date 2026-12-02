/**
 * Scannability check for printed stickers (ported from FaRaQueen's scripts/check-print-scan.ts): rasterises each PDF
 * page like a 203 dpi thermal head (1 dot per pixel, black or white, no grey), then reads every Code 128 and QR code
 * on it with ZXing. PNG files are read as they are.
 *
 *   pnpm check:scan label.pdf [more.pdf ...] [--dpi 203] [--bleed]
 *
 * Make the PDF with the browser's "Save as PDF" from the print page (paper size as printed, margins none, scale 100%).
 * PDFs need pdftoppm (poppler: `brew install poppler`, `apt install poppler-utils`). --bleed thickens black by one dot
 * first, like a worn head or high darkness. Exits 1 when a page has no readable Code 128.
 */
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { PNG } from "pngjs";
import { bleed, oneBit, scanPage } from "../test/support/scan.js";

const args = process.argv.slice(2);
const dpiAt = args.indexOf("--dpi");
const dpi = dpiAt >= 0 ? Number(args[dpiAt + 1]) || 203 : 203;
const withBleed = args.includes("--bleed");
const files = args.filter((a, i) => /\.(pdf|png)$/i.test(a) && args[i - 1] !== "--dpi");
if (!files.length) {
	console.log("usage: pnpm check:scan <file.pdf|file.png> [...] [--dpi 203] [--bleed]");
	process.exit(2);
}

function pagesOf(file: string): { pngs: string[]; cleanup: () => void } {
	if (/\.png$/i.test(file)) return { pngs: [file], cleanup: () => undefined };
	const dir = mkdtempSync(join(tmpdir(), "niaga-scan-"));
	execFileSync("pdftoppm", ["-r", String(dpi), "-gray", "-png", file, join(dir, "p")]);
	return { pngs: readdirSync(dir).filter((f) => f.endsWith(".png")).sort().map((f) => join(dir, f)), cleanup: () => rmSync(dir, { recursive: true, force: true }) };
}

let failed = false;
for (const file of files) {
	const { pngs, cleanup } = pagesOf(file);
	try {
		console.log(`${file}: ${pngs.length} page(s) at ${dpi} dpi${withBleed ? ", with one dot of bleed" : ""}`);
		for (const [i, p] of pngs.entries()) {
			const png = PNG.sync.read(readFileSync(p));
			let bitmap = oneBit(png.data, png.width, png.height, 8);
			if (withBleed) bitmap = bleed(bitmap, 1, { symmetric: false });
			const r = scanPage(bitmap, dpi / 25.4);
			if (!r.code128.length) failed = true;
			console.log(`  page ${i + 1} (${png.width}x${png.height} px): Code 128 ${JSON.stringify(r.code128)}; QR ${JSON.stringify(r.qr)}`);
		}
	} finally {
		cleanup();
	}
}
process.exit(failed ? 1 : 0);
