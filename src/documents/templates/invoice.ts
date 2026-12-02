/**
 * Buyer invoice, same visual language as the sticker: black on white, black tags, heavy rules. A5 by default, A6 for
 * a small printer (unit prices move under the item name), A4 and US letter for offices. Ported from FaRaQueen's
 * admin/cetak/invoice.astro.
 */
import type { Money } from "emdash-niaga-commerce-contracts";
import { qrModule, qrSvg } from "../barcodes.js";
import { areaLine, day, esc, money, phone, stamp, streetLines } from "../format.js";
import { flowSheet, mm } from "../paper.js";
import { translator } from "../../i18n/index.js";
import { orderCourier, publicTrackingUrl } from "./label.js";
import type { DocumentInput, StationRenderOptions } from "./types.js";

const small = (size: string) => size === "A6";

export function invoiceCss(size: StationRenderOptions["size"]): string {
	const s = flowSheet(size);
	const compact = small(size);
	return `
.iv { background: #fff; color: #000; width: ${mm(s.docW)}; min-height: ${mm(s.docH)}; font: 500 ${compact ? "7.5pt" : "9pt"}/1.35 var(--np-font); letter-spacing: 0;
  display: flex; flex-direction: column; gap: ${compact ? "2.5mm" : "3mm"}; break-after: page; box-sizing: border-box; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
.iv:last-child { break-after: auto; }
.iv * { box-sizing: border-box; }
.iv p { margin: 0; }
.iv svg { display: block; }
.iv .iv-logo { height: ${compact ? "5mm" : "7mm"}; width: auto; max-width: 45mm; object-fit: contain; filter: grayscale(1) contrast(10); }
.iv-head { display: flex; justify-content: space-between; align-items: center; gap: 3mm; border-bottom: .6mm solid #000; padding-bottom: 3mm; }
.iv-store { font-size: ${compact ? "10pt" : "13pt"}; font-weight: 800; }
.iv-title { background: #000; color: #fff; padding: 1.5mm 3mm; text-align: right; display: flex; flex-direction: column; }
.iv-title b { font-size: ${compact ? "11pt" : "15pt"}; font-weight: 800; line-height: 1.05; letter-spacing: .02em; }
.iv-title span { font-size: 8pt; font-weight: 700; }
.iv-parties { display: grid; grid-template-columns: 1fr 1fr; gap: ${compact ? "3mm" : "6mm"}; ${compact ? "font-size: 7pt;" : ""} }
.iv-tag { display: inline-block; background: #000; color: #fff; font-size: 7pt; font-weight: 800; padding: .3mm 1.4mm; margin-bottom: 1mm; }
.iv-meta { display: grid; grid-template-columns: ${compact ? "1fr 1fr" : "repeat(3, auto)"}; gap: ${compact ? "1mm 3mm" : "4mm"}; margin: 0; border-block: .3mm solid #000; padding: 1.5mm 0; }
${compact ? ".iv-meta div:last-child { grid-column: 1 / -1; }" : ""}
.iv-meta dt { font-size: 7pt; font-weight: 700; }
.iv-meta dd { margin: 0; font-weight: 800; }
.iv-flag { border: .5mm solid #000; padding: 1mm 2mm; font-weight: 800; align-self: flex-start; }
.iv table { width: 100%; border-collapse: collapse; }
.iv-items th { text-align: left; font-size: 7.5pt; font-weight: 800; border-bottom: .5mm solid #000; padding: 1mm .5mm; }
.iv-items td { border-bottom: .2mm solid #000; padding: 1mm .5mm; vertical-align: top; }
.iv-items small { display: block; font-size: 7pt; }
.iv-items tr { break-inside: avoid; }
.iv-v { font-weight: 800; }
.iv .num { text-align: right; white-space: nowrap; }
.iv-items .num { padding-left: 2.5mm; }
.iv-sum { width: ${compact ? "75%" : "62%"}; margin-left: auto; }
.iv-sum td { padding: .8mm .5mm; }
.iv-total td { background: #000; color: #fff; font-weight: 800; font-size: ${compact ? "9pt" : "11pt"}; padding: 1.5mm 2mm; }
.iv-foot { margin-top: auto; display: flex; gap: 3mm; align-items: center; border-top: .3mm solid #000; padding-top: 2.5mm; font-size: ${compact ? "6.8pt" : "8pt"}; }
.iv-foot p { display: flex; flex-direction: column; gap: .5mm; }
.iv-foot span { font-size: 7pt; }`;
}

export function renderInvoice(data: DocumentInput, opts: StationRenderOptions): string {
	const tr = translator(opts.locale);
	const ctx = { locale: opts.locale, timeZone: opts.timeZone };
	const { order } = data;
	const compact = small(opts.size);
	const currency = order.invoice?.total.currency ?? order.lines.find((l) => l.unitPrice)?.unitPrice?.currency ?? "IDR";
	const zero: Money = { amount: 0, currency };
	const lineTotal = (l: (typeof order.lines)[number]) => l.lineTotal ?? (l.unitPrice ? { amount: l.unitPrice.amount * l.quantity, currency: l.unitPrice.currency } : zero);
	const inv = order.invoice ?? {
		number: order.orderCode,
		issuedAt: order.paidAt ?? order.placedAt,
		subtotal: { amount: order.lines.reduce((s, l) => s + lineTotal(l).amount, 0), currency },
		discount: zero,
		shipping: zero,
		total: { amount: order.lines.reduce((s, l) => s + lineTotal(l).amount, 0), currency },
	};
	const label = data.shipment?.label ?? null;
	const courier = orderCourier(order, label);
	// A printed invoice travels in the parcel: its QR is the public tracking link, never the buyer's token link.
	const tracking = publicTrackingUrl(order, label);
	const qr = tracking ? qrSvg(tracking, { moduleMm: qrModule(tracking, compact ? 13 : 16), label: tr("doc.label.tracking_qr_aria") }) : "";
	const seller = order.seller;
	const to = order.shipTo;
	const logo = seller.logoUrl ? `<img class="iv-logo" src="${esc(seller.logoUrl)}" alt="${esc(seller.name)}" />` : `<span class="iv-store">${esc(seller.name)}</span>`;
	const paid = order.paidAt ? `${esc(day(order.paidAt, ctx))}${inv.paymentMethod ? `, ${esc(inv.paymentMethod)}` : ""}` : "";

	return `<article class="iv" aria-label="${esc(`${tr("doc.invoice.title")} ${inv.number}`)}" data-doc="invoice" data-order="${esc(order.orderId)}">
<header class="iv-head">${logo}<div class="iv-title"><b>${tr("doc.invoice.title")}</b><span>${esc(inv.number)}</span></div></header>
<div class="iv-parties">
<div><span class="iv-tag">${tr("doc.invoice.from")}</span><p><b>${esc(seller.name)}</b><br />${esc([streetLines(seller.address), areaLine(seller.address), seller.address.postalCode].filter(Boolean).join(", "))}${
		seller.phone ? `<br />${esc(phone(seller.phone))}` : ""
	}${seller.website ? `<br />${esc(seller.website.replace(/^https?:\/\//, ""))}` : ""}${seller.taxId ? `<br />${esc(tr("doc.invoice.tax_id", { id: seller.taxId }))}` : ""}</p></div>
<div><span class="iv-tag">${tr("doc.invoice.to")}</span><p><b>${esc(to.name)}</b><br />${esc(phone(to.phone))}<br />${esc([streetLines(to), areaLine(to), to.postalCode].filter(Boolean).join(", "))}</p></div>
</div>
<dl class="iv-meta">
<div><dt>${tr("doc.invoice.order_no")}</dt><dd>${esc(order.orderCode)}</dd></div>
<div><dt>${order.paidAt ? tr("doc.invoice.paid") : tr("doc.invoice.placed")}</dt><dd>${paid || esc(day(order.placedAt, ctx))}</dd></div>
<div><dt>${tr("doc.invoice.courier")}</dt><dd>${esc(`${courier.name} ${courier.service}`.trim() || "-")}${label?.waybill ? `, ${esc(tr("doc.invoice.waybill", { waybill: label.waybill }))}` : ""}</dd></div>
</dl>
${order.paidAt ? "" : `<p class="iv-flag">${tr("doc.invoice.unpaid")}</p>`}
<table class="iv-items"><thead><tr><th>${tr("doc.invoice.item")}</th><th class="num">${tr("doc.invoice.qty")}</th>${compact ? "" : `<th class="num">${tr("doc.invoice.price")}</th>`}<th class="num">${tr("doc.invoice.amount")}</th></tr></thead>
<tbody>${order.lines
		.map(
			(l) =>
				`<tr><td>${esc(l.name)}${l.variantLabel ? `<b class="iv-v"> ${esc(l.variantLabel)}</b>` : ""}<small>${compact && l.unitPrice ? `${esc(tr("doc.invoice.each", { price: money(l.unitPrice, ctx) }))}, ` : ""}${esc(l.sku)}</small></td><td class="num">${l.quantity}</td>${
					compact ? "" : `<td class="num">${l.unitPrice ? esc(money(l.unitPrice, ctx)) : ""}</td>`
				}<td class="num">${esc(money(lineTotal(l), ctx))}</td></tr>`,
		)
		.join("")}</tbody></table>
<table class="iv-sum"><tbody>
<tr><td>${tr("doc.invoice.subtotal")}</td><td class="num">${esc(money(inv.subtotal, ctx))}</td></tr>
<tr><td>${tr("doc.invoice.shipping")}${courier.name ? ` ${esc(`${courier.name} ${courier.service}`.trim())}` : ""}</td><td class="num">${esc(money(inv.shipping, ctx))}</td></tr>
${inv.discount.amount > 0 ? `<tr><td>${tr("doc.invoice.discount")}</td><td class="num">-${esc(money(inv.discount, ctx))}</td></tr>` : ""}
${inv.tax && inv.tax.amount > 0 ? `<tr><td>${tr("doc.invoice.tax")}</td><td class="num">${esc(money(inv.tax, ctx))}</td></tr>` : ""}
<tr class="iv-total"><td>${tr("doc.invoice.total")}</td><td class="num">${esc(money(inv.total, ctx))}</td></tr>
</tbody></table>
<footer class="iv-foot">${qr}<p>${qr ? `<b>${tr("doc.invoice.track")}</b>` : ""}<span>${esc(tr("doc.invoice.thanks", { store: seller.name, at: stamp(opts.now ?? new Date(), ctx) }))}</span></p></footer>
</article>`;
}
