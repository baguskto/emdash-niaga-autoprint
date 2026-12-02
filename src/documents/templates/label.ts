/**
 * Shipping label sticker, two zones (FaRaQueen's direction C): the top two thirds are what the courier needs (courier,
 * waybill barcode, sort code, recipient, sender), below the dashed rule is the packer's checklist. Pure black on white:
 * a thermal head has no grey, it dithers, and dither breaks scans. No prices and no shipping fee, ever.
 *
 * A packing slip (`slip: true`, or no waybill yet) keeps the layout but says in the barcode's place that it is not a
 * courier label. The page decides how the sticker lands on paper (a roll, or four per A4 or letter sheet).
 */
import type { DocumentKind, LabelData, OrderDocumentData, ShipmentDocumentData } from "emdash-niaga-commerce-contracts";
import { canCode128, code128Module, code128Svg, qrModule, qrSvg } from "../barcodes.js";
import { areaLine, esc, phone, stamp, streetLines, weight } from "../format.js";
import { mm, stickerSheet } from "../paper.js";
import { translator } from "../../i18n/index.js";
import type { StationRenderOptions } from "./types.js";

/** Courier names as printed on the sticker when the carrier sends only a code. The courier checks this before taking the parcel. */
const COURIER_NAMES: Record<string, string> = {
	jne: "JNE",
	jnt: "J&T",
	sicepat: "SiCepat",
	anteraja: "AnterAja",
	idexpress: "ID Express",
	sap: "SAP",
	ninja: "Ninja Xpress",
	lion: "Lion Parcel",
	pos: "POS Indonesia",
	tiki: "TIKI",
	rpx: "RPX",
	wahana: "Wahana",
	jet: "JET",
	sentralcargo: "Sentral Cargo",
	paxel: "Paxel",
	gojek: "GoSend",
	grab: "GrabExpress",
	lalamove: "Lalamove",
	borzo: "Borzo",
	spx: "SPX",
};

/** "JNE" and "Reguler" from the carrier's label data: display names when the carrier gave them, codes otherwise. */
export function courierParts(label: Pick<LabelData, "courierCode" | "courierName" | "serviceName" | "serviceCode"> | null) {
	if (!label) return { name: "", service: "" };
	const code = (label.courierCode ?? "").toLowerCase();
	const name = label.courierName?.trim() || COURIER_NAMES[code] || code.toUpperCase();
	let service = label.serviceName?.trim() ?? "";
	if (service.toLowerCase().startsWith(name.toLowerCase())) service = service.slice(name.length).trim();
	if (!service && label.serviceCode) service = label.serviceCode.toUpperCase();
	return { name, service };
}

/** Query parameters that grant access to an order page; never printed on a parcel. */
const SECRET_PARAMS = ["t", "token", "access_token", "key", "sig", "signature"];

/** Removes any access token from a link; null when it is not a URL. */
function withoutSecrets(url: string): string | null {
	try {
		const u = new URL(url);
		for (const p of SECRET_PARAMS) u.searchParams.delete(p);
		return u.toString();
	} catch {
		return null;
	}
}

/**
 * The link behind the tracking QR on stickers, slips and invoices. A parcel passes through many hands, so it must be
 * public: core's `publicTrackingUrl` (the store's order lookup with the code filled in, contracts 0.3), else the
 * carrier's tracking page, else the order page with any access token removed (a core before 0.3). FaRaQueen printed
 * the lookup form with the code filled in, never the token link.
 */
export function publicTrackingUrl(order: Pick<OrderDocumentData, "trackingPageUrl" | "publicTrackingUrl">, label: Pick<LabelData, "trackingUrl"> | null | undefined): string | null {
	const store = order.publicTrackingUrl ? withoutSecrets(order.publicTrackingUrl) : null;
	if (store) return store;
	if (label?.trackingUrl) return label.trackingUrl;
	return order.trackingPageUrl ? withoutSecrets(order.trackingPageUrl) : null;
}

/**
 * Courier and service for the sticker band and the invoice: the carrier's label data once booked, else the courier
 * the buyer chose at checkout (contracts 0.3 `OrderDocumentData.courier`), so a packing slip says "JNE Reguler" too.
 */
export function orderCourier(order: Pick<OrderDocumentData, "courier">, label: Pick<LabelData, "courierCode" | "courierName" | "serviceName" | "serviceCode"> | null | undefined) {
	if (label) return courierParts(label);
	const c = order.courier;
	if (!c) return { name: "", service: "" };
	return courierParts({ courierCode: c.code, courierName: COURIER_NAMES[c.code.toLowerCase()] ?? "", serviceName: c.label, serviceCode: c.serviceCode });
}

/** Up to this many item rows are rendered; the page's fit step hides the ones that do not fit and counts them. */
const MAX_ROWS = 12;

export function labelCss(size: StationRenderOptions["size"]): string {
	const s = stickerSheet(size);
	return `
.sl { width: ${mm(s.docW)}; height: ${mm(s.docH)}; padding: 3mm; background: #fff; color: #000; display: flex; flex-direction: column; overflow: hidden;
  font: 500 8pt/1.25 var(--np-font); letter-spacing: 0; -webkit-print-color-adjust: exact; print-color-adjust: exact; box-sizing: border-box; }
.sl * { box-sizing: border-box; }
.sl p { margin: 0; }
.sl svg { display: block; }
.sl .sl-logo { height: 4.2mm; width: auto; max-width: 30mm; object-fit: contain; filter: grayscale(1) contrast(10); }
.sl-courier { display: flex; flex-direction: column; gap: 1.4mm; }
.sl-band { display: grid; grid-template-columns: auto 1fr auto; gap: 2mm; min-height: 10mm; }
.sl-kurir { background: #000; color: #fff; padding: 1.2mm 2.5mm; display: flex; flex-direction: column; justify-content: center; min-width: 26mm; max-width: 42mm; }
.sl-kurir b { font-size: 16pt; font-weight: 800; line-height: 1; overflow-wrap: anywhere; }
.sl-kurir span { font-size: 8pt; font-weight: 700; }
.sl-mid { border: .5mm solid #000; display: flex; flex-direction: column; justify-content: center; align-items: center; padding: .5mm 1mm; min-width: 0; text-align: center; }
.sl-mid small { font-size: 6pt; font-weight: 700; }
.sl-mid b { font-size: 13pt; font-weight: 800; line-height: 1.05; overflow-wrap: anywhere; }
.sl-flags { display: flex; flex-direction: column; justify-content: space-between; align-items: flex-end; font-size: 8pt; }
.sl-cod { border: .5mm solid #000; padding: .3mm 1.6mm; font-weight: 800; font-size: 9pt; }
.sl-cod.is-cod { background: #000; color: #fff; }
.sl-awb { text-align: center; border-block: .3mm solid #000; padding: 1mm 0 .6mm; }
.sl-awb svg { margin: 0 auto; }
.sl-awb p { font-size: 13pt; letter-spacing: .08em; margin-top: .6mm; font-weight: 800; overflow-wrap: anywhere; }
.sl-awb p small { font-size: 6.5pt; letter-spacing: 0; font-weight: 700; }
.sl-noawb { border: .8mm solid #000; padding: 2mm 3mm; display: flex; flex-direction: column; gap: 1mm; min-height: 19mm; justify-content: center; }
.sl-noawb b { font-size: 16pt; font-weight: 800; }
.sl-noawb p { font-size: 8pt; letter-spacing: 0; font-weight: 700; }
.sl-to { display: grid; grid-template-columns: 1fr auto; gap: 2mm; }
.sl-tag { display: inline-block; background: #000; color: #fff; font-size: 7pt; font-weight: 800; padding: .3mm 1.4mm; letter-spacing: .03em; }
.sl-name { font-size: 11.5pt; font-weight: 800; line-height: 1.12; margin-top: .7mm !important; max-height: 2.3em; overflow: hidden; }
.sl-ph { font-size: 10.5pt; font-weight: 800; margin-top: .2mm !important; }
.sl-addr { font-size: 8.4pt; line-height: 1.22; margin-top: .3mm !important; max-height: 4.9em; overflow: hidden; }
.sl-area { font-size: 9pt; font-weight: 800; margin-top: .3mm !important; }
.sl-side { display: flex; flex-direction: column; align-items: center; gap: .6mm; width: 21mm; }
.sl-side small { font-size: 6pt; font-weight: 700; }
.sl-zip { border: .5mm solid #000; width: 100%; text-align: center; padding: .4mm 0; }
.sl-zip small { display: block; }
.sl-zip b { font-size: 14pt; font-weight: 800; line-height: 1; }
.sl-hubs { display: flex; gap: 2mm; font-size: 7pt; font-weight: 700; }
.sl-from { border-top: .3mm solid #000; padding-top: .9mm; display: grid; grid-template-columns: auto auto 1fr; gap: 0 2mm; align-items: center; font-size: 7pt; }
.sl-from-addr { grid-column: 1 / -1; font-size: 6.8pt; max-height: 2.6em; overflow: hidden; }
.sl-lbl { font-size: 6.5pt; font-weight: 800; }
.sl-cut { border-top: .4mm dashed #000; margin: 1.6mm 0 1.1mm; position: relative; height: 0; }
.sl-cut span { position: absolute; right: 0; top: -1.6mm; background: #fff; padding-left: 1.5mm; font-size: 6pt; font-weight: 800; }
.sl-pack { flex: 1; display: flex; flex-direction: column; gap: 1mm; min-height: 0; }
.sl-order { display: flex; justify-content: space-between; align-items: center; gap: 2mm; flex: none; }
.sl-order p { display: flex; flex-direction: column; }
.sl-order small { font-size: 6pt; font-weight: 700; }
.sl-order b { font-size: 10.5pt; font-weight: 800; line-height: 1.1; }
.sl-order span { font-size: 7pt; }
.sl-items { list-style: none; margin: 0; padding: 0; font-size: 7.6pt; flex: none; }
.sl-items li { display: grid; grid-template-columns: 3mm 6mm 1fr auto; gap: 1.2mm; align-items: center; padding: .3mm 0; border-bottom: .2mm solid #000; }
.sl-chk { width: 2.6mm; height: 2.6mm; border: .3mm solid #000; }
.sl-n { white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.sl-v { max-width: 38mm; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.sl-more .sl-n { font-weight: 800; }
.sl-items li[hidden] { display: none; }
.sl-note { flex: none; font-size: 7.8pt; font-weight: 700; line-height: 1.3; border: .4mm solid #000; padding: .8mm 1.2mm;
  display: -webkit-box; -webkit-box-orient: vertical; -webkit-line-clamp: 4; line-clamp: 4; overflow: hidden; }
.sl-foot { margin-top: auto; display: grid; grid-template-columns: auto 1fr auto; gap: 2mm; align-items: center; font-size: 7pt; }
.sl-foot p { display: flex; flex-direction: column; }
.sl-printed { text-align: right; align-items: flex-end; }
.sl-reprint { background: #000; color: #fff; font-weight: 800; font-size: 7.5pt; padding: .3mm 1.4mm; margin-bottom: .6mm; }
.sl-reprint[hidden] { display: none; }`;
}

const logoHtml = (url: string | undefined) => (url ? `<img class="sl-logo" src="${esc(url)}" alt="" />` : "");

/**
 * One sticker. `shipment` null (or `opts.slip`) prints a packing slip. `opts.previousPrints` overrides the shipment's
 * count when the station knows more prints than core does.
 */
export function renderLabel(data: { order: OrderDocumentData; shipment?: ShipmentDocumentData | null }, opts: StationRenderOptions): string {
	const tr = translator(opts.locale);
	const ctx = { locale: opts.locale, timeZone: opts.timeZone };
	const sheet = stickerSheet(opts.size);
	const { order } = data;
	const label = opts.slip ? null : (data.shipment?.label ?? null);
	const kind: DocumentKind = label ? "shipping_label" : "packing_slip";
	const waybill = label?.waybill ?? "";
	const barcodeValue = label ? label.barcode?.value || waybill : "";
	const inner = sheet.docW - 8; // 3 mm padding each side, less a hair for rounding
	const { name: courierName, service } = orderCourier(order, data.shipment?.label ?? null);
	const totalQty = order.lines.reduce((s, l) => s + l.quantity, 0);
	const grams = label?.weightGrams ?? order.totalWeightGrams;
	const previous = Math.max(opts.previousPrints ?? 0, data.shipment?.previousPrints ?? 0);
	const reprint = kind === "shipping_label" && previous > 0;
	const tracking = publicTrackingUrl(order, label);

	const symbology = label?.barcode?.symbology ?? "code128";
	const awb =
		barcodeValue && symbology !== "qr" && canCode128(barcodeValue)
			? code128Svg(barcodeValue, { moduleMm: code128Module(barcodeValue, inner), heightMm: 13, label: tr("doc.label.barcode_aria", { waybill: barcodeValue }) })
			: "";
	const awbQr = barcodeValue ? qrSvg(barcodeValue, { moduleMm: qrModule(barcodeValue, symbology === "qr" && !awb ? 21 : 17), label: `${tr("doc.label.waybill_qr")} ${barcodeValue}` }) : "";
	const orderBar = canCode128(order.orderBarcode)
		? code128Svg(order.orderBarcode, { moduleMm: 0.25, heightMm: 7, quiet: 6, label: tr("doc.label.order_barcode_aria", { code: order.orderCode }) })
		: "";
	const trackQr = tracking ? qrSvg(tracking, { moduleMm: qrModule(tracking, 17.5), label: tr("doc.label.tracking_qr_aria") }) : "";

	const rows = order.lines.slice(0, MAX_ROWS);
	const more = order.lines.length - rows.length;
	const cod = label?.cashOnDelivery && label.cashOnDelivery.amount > 0;
	const marks = (label?.carrierMarks ?? []).filter(Boolean);
	const mid = !label
		? `<div class="sl-mid"><small>${tr("doc.label.kind")}</small><b>${tr("doc.label.slip_band")}</b></div>`
		: label.routingCode
			? `<div class="sl-mid"><small>${tr("doc.label.sort_code")}</small><b>${esc(label.routingCode)}</b></div>`
			: `<div class="sl-mid"><small>${tr("doc.label.weight")}</small><b>${esc(weight(grams, ctx))}</b></div>`;
	const flags = `<div class="sl-flags"><b class="sl-cod${cod ? " is-cod" : ""}">${esc(marks[0] ?? (cod ? tr("doc.label.cod") : tr("doc.label.non_cod")))}</b><span>${
		label?.routingCode ? `${tr("doc.label.weight")} <b>${esc(weight(grams, ctx))}</b>` : `<b>${totalQty}</b> pcs`
	}</span></div>`;
	const to = order.shipTo;
	const from = order.shipFrom;
	const kindLabel = kind === "shipping_label" ? tr("doc.label.title") : tr("doc.slip.title");

	return `<article class="sl${kind === "packing_slip" ? " sl-slip" : ""}" aria-label="${esc(tr("doc.label.aria", { kind: kindLabel, code: order.orderCode }))}" data-doc="${kind}" data-order="${esc(order.orderId)}" data-count="${previous}" data-mmw="${sheet.docW}">
<section class="sl-courier">
<header class="sl-band"><div class="sl-kurir"><b>${esc(courierName || order.seller.name)}</b>${service ? `<span>${esc(service)}</span>` : ""}</div>${mid}${flags}</header>
${
	label
		? `<div class="sl-awb">${awb}<p><small>${tr("doc.label.waybill")}</small> <b>${esc(waybill)}</b></p></div>`
		: `<div class="sl-awb sl-noawb"><b>${tr("doc.label.no_waybill")}</b><p>${tr("doc.label.no_waybill_hint")}</p></div>`
}
<div class="sl-to"><div class="sl-who"><span class="sl-tag">${tr("doc.label.recipient")}</span>
<p class="sl-name">${esc(to.name)}</p><p class="sl-ph">${esc(phone(to.phone))}</p>
<p class="sl-addr">${esc(streetLines(to))}${to.note ? ` (${esc(to.note)})` : ""}</p><p class="sl-area">${esc(areaLine(to))}</p></div>
<div class="sl-side">${to.postalCode ? `<div class="sl-zip"><small>${tr("doc.label.postal_code")}</small><b>${esc(to.postalCode)}</b></div>` : ""}${awbQr ? `${awbQr}<small>${tr("doc.label.waybill_qr")}</small>` : ""}</div></div>
${label && (label.originHub || label.destinationHub) ? `<p class="sl-hubs">${label.originHub ? `<span>${tr("doc.label.hub")} ${esc(label.originHub)}</span>` : ""}${label.destinationHub ? `<span>&rarr; ${esc(label.destinationHub)}</span>` : ""}</p>` : ""}
<div class="sl-from"><span class="sl-lbl">${tr("doc.label.sender")}</span>${logoHtml(order.seller.logoUrl)}<p><b>${esc(from.name || order.seller.name)}</b>, ${esc(phone(from.phone || order.seller.phone))}</p>
<p class="sl-from-addr">${esc([streetLines(from), areaLine(from), from.postalCode].filter(Boolean).join(", "))}</p></div>
</section>
<div class="sl-cut" aria-hidden="true"><span>${tr("doc.label.for_packer")}</span></div>
<section class="sl-pack">
<div class="sl-order"><p><small>${tr("doc.label.order_no")}</small><b>${esc(order.orderCode)}</b><span>${order.lines.length === 1 ? tr("doc.label.lines_one", { pcs: totalQty }) : tr("doc.label.lines", { products: order.lines.length, pcs: totalQty })}</span></p>${orderBar}</div>
<ol class="sl-items">${rows
		.map((l) => `<li data-item><i class="sl-chk"></i><b class="sl-q">${l.quantity}x</b><span class="sl-n">${esc(l.name)}</span>${l.variantLabel ? `<b class="sl-v">${esc(l.variantLabel)}</b>` : "<span></span>"}</li>`)
		.join("")}<li class="sl-more" data-more data-extra="${more}"${more === 0 ? " hidden" : ""}><i class="sl-chk"></i><b class="sl-q" data-more-n>+${more}</b><span class="sl-n">${tr("doc.label.more")}</span><span></span></li></ol>
${order.buyerNote ? `<p class="sl-note"><span class="sl-tag">${tr("doc.label.buyer_note")}</span> ${esc(order.buyerNote)}</p>` : ""}
<footer class="sl-foot">${trackQr || "<span></span>"}<p>${trackQr ? `<b>${tr("doc.label.track")}</b><span>${tr("doc.label.track_hint")}</span>` : ""}</p>
<p class="sl-printed"><span class="sl-reprint" data-reprint${reprint ? "" : " hidden"}>${esc(tr("doc.label.reprint", { n: previous + 1 }))}</span><span>${tr("doc.label.printed")}</span><b>${esc(stamp(opts.now ?? new Date(), ctx))}</b></p></footer>
</section>
</article>`;
}
