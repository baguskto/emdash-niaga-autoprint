/**
 * Test sticker for setting up a printer: a frame on the paper edge, the 3 mm safe area, a 50 mm ruler and one Code 128
 * plus one QR at the sizes the real sticker uses. If all four edges, the ruler and both codes come out right, the
 * paper size, margins and scale are right. Ported from FaRaQueen's admin/cetak/uji.astro.
 */
import { code128Module, code128Svg, qrSvg } from "../barcodes.js";
import { esc, stamp } from "../format.js";
import { mm, stickerSheet } from "../paper.js";
import { t, translator } from "../../i18n/index.js";
import type { StationRenderOptions } from "./types.js";

/** A 16-digit numeric value like a JNE waybill: the case Code 128 set C was tuned for. */
export const TEST_BARCODE = "1612281234567890";

export function testSheetCss(size: StationRenderOptions["size"]): string {
	const s = stickerSheet(size);
	return `
.ts { width: ${mm(s.docW)}; height: ${mm(s.docH)}; background: #fff; color: #000; position: relative; border: .8mm solid #000; overflow: hidden; font: 500 8pt/1.3 var(--np-font); box-sizing: border-box; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
.ts * { box-sizing: border-box; }
.ts .safe { position: absolute; inset: 2.2mm; border: .3mm dashed #000; padding: 3mm; display: flex; flex-direction: column; gap: 2.5mm; }
.ts h1 { margin: 0; font-size: 20pt; font-weight: 800; }
.ts .when { margin: 0; font-weight: 700; }
.ts ol { margin: 0; padding-left: 4.5mm; display: grid; gap: 1.5mm; }
.ts .ruler { position: relative; width: 50mm; height: 6mm; border-bottom: .5mm solid #000; margin: 2mm 0 1mm; }
.ts .ruler span { position: absolute; bottom: 0; width: 0; height: 3mm; border-left: .4mm solid #000; }
.ts .ruler i { position: absolute; bottom: 3.4mm; left: -1.5mm; font-style: normal; font-size: 6pt; font-weight: 700; }
.ts .bar { text-align: center; }
.ts .bar svg { display: block; margin: 0 auto; }
.ts .bar p { margin: .5mm 0 0; font-weight: 800; font-size: 11pt; letter-spacing: .08em; }
.ts .qr { display: flex; gap: 3mm; align-items: center; }
.ts .qr svg { flex: none; display: block; }
.ts .qr p { margin: 0; font-weight: 700; }`;
}

export function renderTestSheet(opts: StationRenderOptions & { storeName?: string }): string {
	const tr = translator(opts.locale);
	const sheet = stickerSheet(opts.size);
	const sizeName = t(opts.locale, `size.${opts.size}` as never);
	const bar = code128Svg(TEST_BARCODE, { moduleMm: code128Module(TEST_BARCODE, sheet.docW - 8), heightMm: 14, label: tr("doc.test.barcode_aria", { value: TEST_BARCODE }) });
	const qrText = `Niaga print test ${opts.size}`;
	const qr = qrSvg(qrText, { moduleMm: 0.5, label: tr("doc.test.qr_aria") });
	return `<article class="ts" aria-label="${tr("doc.test.title")}" data-doc="test_sheet"><div class="safe">
<h1>${tr("doc.test.title")}</h1>
<p class="when">${esc([opts.storeName, tr("doc.test.size", { size: sizeName }), stamp(opts.now ?? new Date(), { locale: opts.locale, timeZone: opts.timeZone })].filter(Boolean).join(", "))}</p>
<ol>
<li><b>${tr("doc.test.frame")}</b> ${esc(tr("doc.test.frame_hint", { size: sizeName }))}</li>
<li><b>${tr("doc.test.ruler")}</b> ${tr("doc.test.ruler_hint")}</li>
<li><b>${tr("doc.test.scan")}</b> ${tr("doc.test.scan_hint")}</li>
</ol>
<div class="ruler" aria-label="${tr("doc.test.ruler_aria")}">${Array.from({ length: 6 }, (_, i) => `<span style="left:${i * 10}mm"><i>${i * 10}</i></span>`).join("")}</div>
<div class="bar">${bar}<p>${TEST_BARCODE}</p></div>
<div class="qr">${qr}<p>${tr("doc.test.kiosk")}</p></div>
</div></article>`;
}
