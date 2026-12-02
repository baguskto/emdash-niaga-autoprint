/**
 * Packing list (pick list) for the warehouse: one row per SKU across all selected orders, sorted by product then
 * variant so stock is picked in one walk. Ported from FaRaQueen's admin/cetak/packing.astro and buildPickList().
 */
import type { OrderDocumentData } from "emdash-niaga-commerce-contracts";
import { esc, stamp } from "../format.js";
import { flowSheet, mm } from "../paper.js";
import { translator } from "../../i18n/index.js";
import type { StationRenderOptions } from "./types.js";

export interface PickRow {
	sku: string;
	name: string;
	variantLabel: string;
	quantity: number;
	orders: string[];
}

/** Lines of all orders grouped by SKU (name and variant from the first line seen), sorted by name then variant. */
export function pickList(orders: OrderDocumentData[]): PickRow[] {
	const bySku = new Map<string, PickRow>();
	for (const o of orders) {
		for (const l of o.lines) {
			const key = l.sku || `${l.name}|${l.variantLabel ?? ""}`;
			const row = bySku.get(key) ?? { sku: l.sku, name: l.name, variantLabel: l.variantLabel ?? "", quantity: 0, orders: [] };
			row.quantity += l.quantity;
			if (!row.orders.includes(o.orderCode)) row.orders.push(o.orderCode);
			bySku.set(key, row);
		}
	}
	return [...bySku.values()].sort((a, b) => a.name.localeCompare(b.name) || a.variantLabel.localeCompare(b.variantLabel) || a.sku.localeCompare(b.sku));
}

export function packingCss(size: StationRenderOptions["size"]): string {
	const s = flowSheet(size);
	return `
.pl { background: #fff; color: #000; width: ${mm(s.docW)}; font: 500 10pt/1.35 var(--np-font); letter-spacing: 0; box-sizing: border-box; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
.pl svg { display: block; }
.pl .pl-logo { height: 7mm; width: auto; max-width: 50mm; object-fit: contain; filter: grayscale(1) contrast(10); }
.pl-head { display: flex; justify-content: space-between; align-items: center; border-bottom: .6mm solid #000; padding-bottom: 3mm; }
.pl-store { font-size: 13pt; font-weight: 800; }
.pl-title { background: #000; color: #fff; padding: 1.5mm 3mm; text-align: right; display: flex; flex-direction: column; }
.pl-title b { font-size: 15pt; font-weight: 800; line-height: 1.05; letter-spacing: .02em; }
.pl-title span { font-size: 8pt; font-weight: 700; }
.pl-meta { display: flex; gap: 10mm; margin: 3mm 0 0; border-bottom: .3mm solid #000; padding-bottom: 2mm; }
.pl-meta dt { font-size: 7.5pt; font-weight: 700; }
.pl-meta dd { margin: 0; font-size: 14pt; font-weight: 800; }
.pl-how { font-size: 8.5pt; margin: 2mm 0 0; }
.pl-empty { margin-top: 6mm; }
.pl table { width: 100%; border-collapse: collapse; margin-top: 4mm; }
.pl th { text-align: left; font-size: 8pt; font-weight: 800; border-bottom: .5mm solid #000; padding: 1.2mm 1.5mm; }
.pl td { border-bottom: .2mm solid #000; padding: 2mm 1.5mm; vertical-align: top; }
.pl tr { break-inside: avoid; }
.pl .chk-col { width: 9mm; }
.pl .box { display: inline-block; width: 4.5mm; height: 4.5mm; border: .4mm solid #000; }
.pl .v { font-weight: 800; }
.pl .num { text-align: right; }
.pl .q { font-size: 13pt; font-weight: 800; }
.pl .sku { font-size: 7.5pt; overflow-wrap: anywhere; }
.pl .orders { font-size: 7.5pt; max-width: 45mm; }
.pl .sr { position: absolute; width: 1px; height: 1px; overflow: hidden; clip: rect(0 0 0 0); }`;
}

export function renderPackingList(orders: OrderDocumentData[], opts: StationRenderOptions): string {
	const tr = translator(opts.locale);
	const ctx = { locale: opts.locale, timeZone: opts.timeZone };
	const rows = pickList(orders);
	const total = rows.reduce((s, r) => s + r.quantity, 0);
	const seller = orders[0]?.seller;
	const logo = seller?.logoUrl ? `<img class="pl-logo" src="${esc(seller.logoUrl)}" alt="${esc(seller.name)}" />` : `<span class="pl-store">${esc(seller?.name ?? "")}</span>`;
	return `<article class="pl" aria-label="${tr("doc.packing.title")}" data-doc="packing_list">
<header class="pl-head">${logo}<div class="pl-title"><b>${tr("doc.packing.title")}</b><span>${esc(stamp(opts.now ?? new Date(), ctx))}</span></div></header>
<dl class="pl-meta"><div><dt>${tr("doc.packing.orders")}</dt><dd>${orders.length}</dd></div><div><dt>${tr("doc.packing.products")}</dt><dd>${rows.length}</dd></div><div><dt>${tr("doc.packing.items")}</dt><dd>${total} pcs</dd></div></dl>
<p class="pl-how">${tr("doc.packing.how")}</p>
${
	rows.length === 0
		? `<p class="pl-empty">${tr("doc.packing.empty")}</p>`
		: `<table><thead><tr><th class="chk-col"><span class="sr">${tr("doc.packing.pick")}</span></th><th>${tr("doc.packing.product")}</th><th>${tr("doc.packing.variant")}</th><th class="num">Qty</th><th>${tr(
				"doc.packing.sku",
			)}</th><th>${tr("doc.packing.in_orders")}</th></tr></thead><tbody>${rows
				.map(
					(r) =>
						`<tr><td><span class="box" aria-hidden="true"></span></td><td>${esc(r.name)}</td><td class="v">${esc(r.variantLabel)}</td><td class="num q">${r.quantity}</td><td class="sku">${esc(r.sku)}</td><td class="orders">${esc(r.orders.join(", "))}</td></tr>`,
				)
				.join("")}</tbody></table>`
}
</article>`;
}
