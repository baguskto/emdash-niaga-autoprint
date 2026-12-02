/**
 * Renders print pages in headless Chromium at 203 dpi (8 device pixels per mm) with print media, for the full-sticker
 * scan test and the README screenshots. Uses playwright-core with an installed Chromium (`npx playwright-core install
 * chromium`); `browser()` resolves to null when none is installed, so a machine without one skips the browser tests,
 * unless NIAGA_REQUIRE_BROWSER=1 (CI) makes that a failure.
 */
import { chromium, type Browser, type Page } from "playwright-core";
import { PNG } from "pngjs";
import { fitStickers } from "../../src/documents/page.js";
import { oneBit, type Bitmap } from "./scan.js";

/** CSS pixels per mm, and the device scale that makes one device pixel one 203 dpi dot. */
export const CSS_PX_PER_MM = 96 / 25.4;
export const DPI_203_SCALE = 8 / CSS_PX_PER_MM;

let shared: Promise<Browser | null> | null = null;

export function browser(): Promise<Browser | null> {
	shared ??= chromium.launch({ args: ["--font-render-hinting=none"] }).catch((err: Error) => {
		if (process.env.NIAGA_REQUIRE_BROWSER === "1") throw err;
		return null;
	});
	return shared;
}

export async function closeBrowser() {
	const b = await shared;
	shared = null;
	await b?.close();
}

/** Opens a print page at 203 dpi with print media and runs the sticker fit step, as the station page does. */
export async function openPrintPage(html: string, opts: { widthMm: number; scale?: number }): Promise<Page> {
	const b = await browser();
	if (!b) throw new Error("no Chromium installed");
	const page = await b.newPage({ viewport: { width: Math.ceil(opts.widthMm * CSS_PX_PER_MM) + 2, height: 800 }, deviceScaleFactor: opts.scale ?? DPI_203_SCALE });
	await page.emulateMedia({ media: "print" });
	await page.setContent(html, { waitUntil: "load" });
	// The function travels as source text; __name is the helper esbuild (tsx) adds to keep function names.
	await page.evaluate(`(() => { const __name = (f) => f; return (${fitStickers.toString()})(document); })()`);
	return page;
}

/** One element as a 1-bit bitmap at the page's device scale. */
export async function elementBitmap(page: Page, selector: string, index = 0): Promise<Bitmap> {
	const el = page.locator(selector).nth(index);
	const png = PNG.sync.read(await el.screenshot({ animations: "disabled" }));
	return oneBit(png.data, png.width, png.height, 16);
}
