/**
 * emdash-niaga-autoprint/documents: turns orders into print-ready pages through the contracts' OrderDocumentSource.
 * Pure (no D1, no Worker APIs), so the station, the tests and a store's own scripts all render the same documents.
 *
 * Only paid, not cancelled orders print (the source's packable(), FaRaQueen audit M5); every skipped order comes back
 * with a reason. A label needs a waybill: an order without one is skipped, or printed as a packing slip when asked.
 */
import type { DocumentKind, OrderDocumentData, OrderDocumentSource, PaperSize, ShipmentDocumentData } from "emdash-niaga-commerce-contracts";
import { t, type MessageKey } from "../i18n/index.js";
import { composePage, type RenderedDocument } from "./page.js";
import { sizeFor } from "./paper.js";
import { BUILTIN_TEMPLATES, isStationTemplate, templateFor } from "./templates/index.js";
import { renderPackingList, packingCss } from "./templates/packing.js";
import type { StationRenderOptions } from "./templates/types.js";

export * from "./barcodes.js";
export * from "./format.js";
export * from "./paper.js";
export * from "./page.js";
export * from "./templates/index.js";
export { courierParts, orderCourier, publicTrackingUrl, renderLabel, labelCss } from "./templates/label.js";
export { renderInvoice, invoiceCss } from "./templates/invoice.js";
export { pickList, renderPackingList, packingCss, type PickRow } from "./templates/packing.js";
export { renderTestSheet, testSheetCss, TEST_BARCODE } from "./templates/test-sheet.js";

export type SkipReason = "not_found" | "not_paid" | "cancelled" | "no_waybill" | "already_printed";

export interface Skipped {
	orderId: string;
	code?: string;
	reason: SkipReason;
	/** The reason in the requested language. */
	message: string;
}

export interface PrintedDocument {
	kind: DocumentKind;
	orderId?: string;
	orderCode?: string;
	shipmentId?: string;
	waybill?: string;
	/** Label copies printed before this one (0 = first print). */
	previousPrints: number;
}

export interface BuildRequest {
	kind: DocumentKind;
	orderIds: string[];
	size?: PaperSize | string | null;
	/** Labels only: print a packing slip for paid orders without a waybill instead of skipping them. */
	slips?: boolean;
	locale: string;
	timeZone: string;
	now?: string;
	/** Station's own count of printed label copies per shipment id; the larger of this and core's count is printed. */
	stationPrints?: Map<string, number>;
	/** Store name for the test sheet when no order is involved. */
	storeName?: string;
	/** Language of the skip reasons (the admin's), when it differs from the documents'. */
	messageLocale?: string;
}

export interface BuildResult {
	html: string;
	size: PaperSize;
	documents: PrintedDocument[];
	skipped: Skipped[];
	/** Labels in this batch that were printed before (they carry the REPRINT mark). */
	reprints: number;
}

/** Core's packable() reasons ("payment_unpaid", "status_cancelled") mapped to the station's. */
export function skipReason(reason: string): SkipReason {
	if (reason === "not_found") return "not_found";
	if (/^payment_(unpaid|pending|open)$/.test(reason) || reason === "status_pending_payment") return "not_paid";
	return "cancelled";
}

const MAX_ORDERS = 200;

const cleanIds = (ids: string[]) => [...new Set(ids.map((s) => String(s).trim()).filter((s) => /^[A-Za-z0-9_-]{1,64}$/.test(s)))].slice(0, MAX_ORDERS);

const layoutOf = (kind: DocumentKind) => (kind === "invoice" || kind === "packing_list" ? "flow" : "sticker");

async function renderOne(kind: DocumentKind, data: { order: OrderDocumentData; shipment?: ShipmentDocumentData | null }, opts: StationRenderOptions): Promise<RenderedDocument> {
	const tpl = templateFor(kind);
	if (isStationTemplate(tpl)) return { html: tpl.html(data, opts), css: tpl.css(opts.size) };
	const out = await tpl.render(data, opts);
	if ("html" in out) return { html: out.html };
	throw new Error(`template ${tpl.id} returned a PDF; the browser station prints HTML templates only`);
}

/** A stand-in order for the test sheet, which prints no order data. */
const testOrder = (storeName: string): OrderDocumentData => {
	const address = { name: storeName, phone: "", line1: "", locality: "", country: "" };
	return { orderId: "", orderCode: "", orderBarcode: "", placedAt: new Date(0).toISOString(), buyer: { name: "" }, shipTo: address, shipFrom: address, seller: { name: storeName, address }, lines: [], totalWeightGrams: 0 };
};

/** Builds one page for a batch: labels, slips, invoices, a packing list, or a test sheet. */
export async function buildDocuments(source: OrderDocumentSource | null | undefined, req: BuildRequest): Promise<BuildResult> {
	const size = sizeFor(req.kind, req.size);
	const now = req.now ?? new Date().toISOString();
	const base: StationRenderOptions = { size, locale: req.locale, timeZone: req.timeZone, now };
	const msg = (key: MessageKey) => t(req.messageLocale ?? req.locale, key);
	const title = t(req.locale, `kind.${req.kind}` as MessageKey);
	const result: BuildResult = { html: "", size, documents: [], skipped: [], reprints: 0 };

	if (req.kind === "test_sheet") {
		const doc = await renderOne("test_sheet", { order: testOrder(req.storeName ?? "") }, base);
		result.documents.push({ kind: "test_sheet", previousPrints: 0 });
		result.html = composePage([doc], { layout: "sticker", size, title, locale: req.locale });
		return result;
	}
	if (!source) throw new Error("no OrderDocumentSource registered");

	const ids = cleanIds(req.orderIds);
	const packable = ids.length ? await source.packable(ids) : { ok: [], skipped: [] };
	const okSet = new Set(packable.ok.map(String));
	const reasons = new Map(packable.skipped.map((s) => [String(s.orderId), skipReason(s.reason)]));
	const orders: { order: OrderDocumentData; shipment: ShipmentDocumentData | null }[] = [];
	// Keep the admin's selection order so the printed stack matches the screen.
	for (const id of ids) {
		if (!okSet.has(id)) {
			const reason = reasons.get(id) ?? "not_found";
			result.skipped.push({ orderId: id, reason, message: msg(`reason.${reason}`) });
			continue;
		}
		const order = await source.order(id);
		if (!order) {
			result.skipped.push({ orderId: id, reason: "not_found", message: msg("reason.not_found") });
			continue;
		}
		const needsShipment = req.kind === "shipping_label" || req.kind === "invoice";
		orders.push({ order, shipment: needsShipment ? await source.shipment(id) : null });
	}

	if (req.kind === "packing_list") {
		const list = orders.map((o) => o.order);
		result.documents.push(...list.map((o) => ({ kind: "packing_list" as const, orderId: o.orderId, orderCode: o.orderCode, previousPrints: 0 })));
		const tpl = templateFor("packing_list");
		// The built-in list groups all orders on one page; a store template prints one list per order.
		const docs: RenderedDocument[] = isStationTemplate(tpl) && tpl.id === BUILTIN_TEMPLATES.packing_list.id ? [{ html: renderPackingList(list, base), css: packingCss(size) }] : await Promise.all(list.map((order) => renderOne("packing_list", { order }, base)));
		result.html = composePage(docs, { layout: "flow", size, title, locale: req.locale });
		return result;
	}

	const docs: RenderedDocument[] = [];
	for (const { order, shipment } of orders) {
		let kind: DocumentKind = req.kind;
		if (kind === "shipping_label" && !shipment) {
			if (!req.slips) {
				result.skipped.push({ orderId: order.orderId, code: order.orderCode, reason: "no_waybill", message: msg("reason.no_waybill") });
				continue;
			}
			kind = "packing_slip";
		}
		const stationCount = shipment ? (req.stationPrints?.get(shipment.shipmentId) ?? 0) : 0;
		const previousPrints = kind === "shipping_label" && shipment ? Math.max(shipment.previousPrints, stationCount) : 0;
		if (previousPrints > 0) result.reprints++;
		docs.push(await renderOne(kind, { order, shipment: kind === "packing_slip" ? null : shipment }, { ...base, previousPrints }));
		result.documents.push({
			kind,
			orderId: order.orderId,
			orderCode: order.orderCode,
			...(shipment && kind === "shipping_label" ? { shipmentId: shipment.shipmentId, waybill: shipment.label.waybill } : {}),
			previousPrints,
		});
	}
	// Skipped orders read in the selection order too, whichever step skipped them.
	result.skipped.sort((a, b) => ids.indexOf(a.orderId) - ids.indexOf(b.orderId));
	result.html = composePage(docs, { layout: layoutOf(req.kind), size, title, locale: req.locale });
	return result;
}
