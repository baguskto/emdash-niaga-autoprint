/**
 * Puts rendered documents on paper: one print-ready HTML page with the `@page` size, stickers one per page on a roll
 * or four per sheet with cut lines, flowing documents one per page.
 *
 * The page has no script. EmDash 1.7 serves no text/html from plugin routes, so the admin pages receive this HTML as
 * JSON and print it from a same-origin `srcdoc` frame; the fit step that keeps long item lists above the sticker's
 * footer runs from the admin page (fitStickers below, also used by the tests' browser render).
 */
import type { PaperSize } from "emdash-niaga-commerce-contracts";
import { esc } from "./format.js";
import { flowSheet, mm, pageCss, stickerSheet, type Sheet } from "./paper.js";

export interface RenderedDocument {
	/** HTML fragment of one document (a sticker, an invoice, a list). May start with its own `<style>` blocks. */
	html: string;
	/** CSS shared by every document of the same template and size; de-duplicated across the page. */
	css?: string;
}

export interface ComposeOptions {
	layout: "sticker" | "flow";
	size: PaperSize;
	title: string;
	/** BCP 47; the page's lang attribute. */
	locale: string;
}

/** System fonts only: a print page must not wait on a web font, and thermal output needs no brand face. */
export const FONT_STACK = 'system-ui, -apple-system, "Segoe UI", Roboto, "Helvetica Neue", Arial, "Noto Sans", sans-serif';

const STYLE_RE = /<style\b[^>]*>([\s\S]*?)<\/style>/gi;

/** Moves `<style>` blocks out of fragments; returns the bodies and the unique style texts in first-seen order. */
export function hoistStyles(fragments: string[]): { bodies: string[]; styles: string[] } {
	const styles: string[] = [];
	const bodies = fragments.map((f) =>
		f.replace(STYLE_RE, (_, css: string) => {
			const c = css.trim();
			if (c && !styles.includes(c)) styles.push(c);
			return "";
		}),
	);
	return { bodies, styles };
}

function sheetCss(sheet: Sheet, layout: ComposeOptions["layout"]): string {
	const base = `
:root { --np-font: ${FONT_STACK}; }
* { box-sizing: border-box; }
html, body { margin: 0; padding: 0; }
body { background: #e9e9e7; color: #000; font-family: var(--np-font); }
@media print { body { background: #fff; } }`;
	if (layout === "flow") {
		return `${base}
.np-flow { display: flex; flex-direction: column; align-items: center; gap: 6mm; padding: 6mm 0; }
.np-flow > * { background: #fff; padding: ${mm(sheet.margin)}; width: ${mm(sheet.pageW)} !important; min-height: ${mm(sheet.pageH)}; box-shadow: 0 0 0 1px #c8c8c4; }
@media print { .np-flow { display: block; padding: 0; } .np-flow > * { padding: 0; width: auto !important; min-height: ${mm(sheet.pageH - 2 * sheet.margin - 0.5)}; box-shadow: none; } }`;
	}
	if (sheet.cols === 1) {
		return `${base}
.np-roll { display: flex; flex-direction: column; align-items: center; gap: 6mm; padding: 6mm 0; }
.np-pg { width: ${mm(sheet.pageW)}; height: ${mm(sheet.pageH)}; overflow: hidden; background: #fff; box-shadow: 0 0 0 1px #c8c8c4; }
@media print { .np-roll { display: block; padding: 0; } .np-pg { box-shadow: none; break-after: page; } .np-pg:last-child { break-after: auto; } }`;
	}
	const cellW = sheet.pageW / sheet.cols;
	const cellH = sheet.pageH / sheet.rows;
	const left = (cellW - sheet.docW * sheet.zoom) / 2 / sheet.zoom;
	const top = (cellH - sheet.docH * sheet.zoom) / 2 / sheet.zoom;
	// Zoom, not transform: a transformed sticker keeps its full layout box, which ran past the bottom of the page and
	// lost its footer when printed (FaRaQueen). Dotted cut lines at the middle of the sheet.
	return `${base}
.np-sheet { width: ${mm(sheet.pageW)}; height: ${mm(sheet.pageH)}; background: #fff; margin: 6mm auto; position: relative; overflow: hidden;
  display: grid; grid-template-columns: repeat(${sheet.cols}, ${mm(cellW)}); grid-template-rows: repeat(${sheet.rows}, ${mm(cellH)}); box-shadow: 0 0 0 1px #c8c8c4; }
.np-sheet::before, .np-sheet::after { content: ""; position: absolute; border: 0 dotted #000; }
.np-sheet::before { left: ${mm(cellW)}; top: 0; bottom: 0; border-left-width: .25mm; }
.np-sheet::after { top: ${mm(cellH)}; left: 0; right: 0; border-top-width: .25mm; }
.np-cell { position: relative; }
.np-fit { position: absolute; left: ${mm(left)}; top: ${mm(top)}; zoom: ${sheet.zoom}; }
@media print { .np-sheet { margin: 0; box-shadow: none; break-after: page; } .np-sheet:last-of-type { break-after: auto; } }`;
}

/**
 * Screen-only zoom steps so a preview in a narrow frame (a phone) never scrolls sideways; print size is unchanged.
 * One step per breakpoint, from the paper's width in CSS pixels.
 */
function previewZoomCss(pageWmm: number): string {
	const paperPx = pageWmm * (96 / 25.4) + 24;
	const bps = [880, 720, 560, 420, 340];
	// Each band zooms for its narrowest width, so nothing in the band is cut.
	return bps
		.map((bp, i) => ({ bp, zoom: Math.floor(Math.min(1, ((bps[i + 1] ?? 280) - 8) / paperPx) * 100) / 100 }))
		.filter((s) => s.zoom < 1)
		.map((s) => `@media screen and (max-width: ${s.bp}px) { .np-zoom { zoom: ${s.zoom}; } }`)
		.join("\n");
}

/** One HTML page for a batch of documents of one layout and size. */
export function composePage(docs: RenderedDocument[], opts: ComposeOptions): string {
	const sheet = opts.layout === "flow" ? flowSheet(opts.size) : stickerSheet(opts.size);
	const { bodies, styles } = hoistStyles(docs.map((d) => d.html));
	const shared: string[] = [];
	for (const d of docs) if (d.css && !shared.includes(d.css)) shared.push(d.css);
	let body: string;
	if (opts.layout === "flow") body = `<main class="np-flow np-zoom">${bodies.join("\n")}</main>`;
	else if (sheet.cols === 1) body = `<main class="np-roll np-zoom">${bodies.map((b) => `<div class="np-pg">${b}</div>`).join("\n")}</main>`;
	else {
		const per = sheet.cols * sheet.rows;
		const sheets: string[] = [];
		for (let i = 0; i < bodies.length; i += per) {
			sheets.push(`<div class="np-sheet">${bodies.slice(i, i + per).map((b) => `<div class="np-cell"><div class="np-fit">${b}</div></div>`).join("")}</div>`);
		}
		body = `<main class="np-zoom">${sheets.join("\n")}</main>`;
	}
	return `<!doctype html>
<html lang="${esc(opts.locale)}">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<meta name="robots" content="noindex" />
<title>${esc(opts.title)}</title>
<style>${pageCss(sheet)}${sheetCss(sheet, opts.layout)}
${[...shared, ...styles].join("\n")}
${previewZoomCss(sheet.pageW)}
@media print { .np-zoom { zoom: 1; } }</style>
</head>
<body data-documents="${docs.length}">
${body}
</body>
</html>`;
}

/**
 * Item rows that would push a sticker's footer past its 3 mm margin are hidden and counted in "+N more" instead: a
 * long address or buyer note takes room from the list, never from the footer. Runs in the browser, on the page's
 * document (the admin page calls it on its print frame). Returns the number of rows it hid.
 */
export function fitStickers(doc: Document): number {
	const probe = doc.createElement("div");
	probe.style.cssText = "position:absolute;visibility:hidden;width:100mm";
	doc.body.appendChild(probe);
	const pxPerMm = probe.getBoundingClientRect().width / 100;
	probe.remove();
	let hidden = 0;
	for (const sl of Array.from(doc.querySelectorAll<HTMLElement>(".sl"))) {
		const foot = sl.querySelector<HTMLElement>(".sl-foot");
		const more = sl.querySelector<HTMLElement>("[data-more]");
		if (!foot || !more) continue;
		const scale = sl.getBoundingClientRect().width / ((Number(sl.dataset.mmw) || 100) * pxPerMm); // zoomed on 4-up sheets
		const over = () => foot.getBoundingClientRect().bottom > sl.getBoundingClientRect().bottom - 3 * pxPerMm * scale + 0.5;
		let extra = Number(more.dataset.extra || 0);
		const rows = Array.from(sl.querySelectorAll<HTMLElement>("li[data-item]"));
		while (over()) {
			const last = rows.filter((r) => !r.hidden).pop();
			if (!last) break;
			last.hidden = true;
			hidden++;
			extra += 1;
			more.hidden = false;
			const n = more.querySelector("[data-more-n]");
			if (n) n.textContent = `+${extra}`;
		}
	}
	return hidden;
}

/** Waits for images in the document (a store logo) so a print never starts with a blank logo box. */
export async function documentReady(doc: Document): Promise<void> {
	await (doc.fonts?.ready ?? Promise.resolve());
	await Promise.all(Array.from(doc.images).map((img) => img.decode().catch(() => undefined)));
	fitStickers(doc);
}
