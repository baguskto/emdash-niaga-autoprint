/**
 * Sample order documents shaped like the commerce core's OrderDocumentSource output (FaRaQueen's test store: Bailey
 * Cardi Rajut and Inner Ciput, a buyer in Bandung, a JNE booking), and a fake source over them.
 */
import type { CommerceEvent, DocumentKind, LabelData, OrderDocumentData, OrderDocumentSource, ShipmentDocumentData } from "emdash-niaga-commerce-contracts";

export const NOW = "2026-11-28T03:00:00.000Z";
export const LATER = "2026-11-28T03:05:00.000Z";
export const SITE = "https://store.example";

export function sampleOrder(over: Partial<OrderDocumentData> & { id?: string } = {}): OrderDocumentData {
	const id = over.id ?? over.orderId ?? "1";
	const code = over.orderCode ?? `FQ-261128-${id.padStart(4, "0")}`;
	const shipFrom = { name: "FaRaQueen", phone: "+6281200000000", line1: "Jl. Gudang No. 1, Serpong", locality: "Tangerang Selatan, Banten", postalCode: "15322", country: "ID" };
	return {
		orderId: id,
		orderCode: code,
		orderBarcode: code,
		placedAt: NOW,
		paidAt: NOW,
		buyer: { name: "Siti Aminah", phone: "+6281234567890" },
		shipTo: { name: "Siti Aminah", phone: "+6281234567890", line1: "Jl. Dago No. 12, RT 01/RW 02", locality: "Coblong, Bandung, Jawa Barat. 40132", postalCode: "40132", country: "ID" },
		shipFrom,
		seller: { name: "FaRaQueen", address: shipFrom, phone: "+6281200000000", website: "https://faraqueen.example" },
		lines: [
			{ sku: "BAILEY-HITAM-REG", name: "Bailey Cardi Rajut", variantLabel: "Hitam, Reguler", quantity: 1, unitPrice: { amount: 36366, currency: "IDR" }, lineTotal: { amount: 36366, currency: "IDR" }, weightGrams: 250 },
			{ sku: "CIPUT-HITAM", name: "Inner Ciput Rajut", variantLabel: "Hitam", quantity: 2, unitPrice: { amount: 12000, currency: "IDR" }, lineTotal: { amount: 24000, currency: "IDR" }, weightGrams: 80 },
		],
		totalWeightGrams: 410,
		buyerNote: "Tolong bungkus rapi, titip satpam",
		trackingPageUrl: `${SITE}/orders/${code}?t=secret-access-token`,
		publicTrackingUrl: `${SITE}/lacak?kode=${code}`,
		courier: { code: "jne", serviceCode: "reg", label: "JNE Reguler" },
		invoice: {
			number: "INV/2026/11/0001",
			issuedAt: NOW,
			subtotal: { amount: 60366, currency: "IDR" },
			discount: { amount: 5000, currency: "IDR" },
			shipping: { amount: 18000, currency: "IDR" },
			total: { amount: 73366, currency: "IDR" },
			paymentMethod: "QRIS",
		},
		...over,
	};
}

export function sampleLabel(over: Partial<LabelData> = {}): LabelData {
	const waybill = over.waybill ?? "1612281234567890";
	return {
		waybill,
		barcode: { value: waybill, symbology: "code128" },
		courierCode: "jne",
		courierName: "JNE",
		serviceCode: "reg",
		serviceName: "Reguler",
		weightGrams: 410,
		routingCode: "BDO-10",
		...over,
	};
}

export function sampleShipment(over: Omit<Partial<ShipmentDocumentData>, "label"> & { label?: Partial<LabelData> } = {}): ShipmentDocumentData {
	const { label, ...rest } = over;
	return { shipmentId: "101", status: "confirmed", previousPrints: 0, ...rest, label: sampleLabel(label) };
}

export interface FakeOrder {
	order: OrderDocumentData;
	shipment: ShipmentDocumentData | null;
	/** Core's packable() verdict: "ok" or a core reason such as "payment_unpaid", "status_cancelled". */
	packable?: string;
}

export interface RecordedPrint {
	orderId: string;
	kind: DocumentKind;
	station: string;
	reprint: boolean;
}

/** An OrderDocumentSource over fixed orders, for template and route tests. `prints` lists what recordPrint got. */
export function fakeSource(orders: FakeOrder[]): Required<OrderDocumentSource> & { orders: Map<string, FakeOrder>; prints: RecordedPrint[] } {
	const map = new Map(orders.map((o) => [o.order.orderId, o]));
	const prints: RecordedPrint[] = [];
	return {
		orders: map,
		prints,
		async recordPrint(orderId, kind, station, reprint) {
			prints.push({ orderId, kind, station, reprint });
			if (!map.has(orderId)) return { recorded: false, reason: "not_found" };
			if (kind !== "shipping_label") return { recorded: false, reason: "not_tracked" };
			return { recorded: true, printCount: prints.filter((p) => p.orderId === orderId && p.kind === kind).length };
		},
		async order(id) {
			return map.get(id)?.order ?? null;
		},
		async shipment(id) {
			return map.get(id)?.shipment ?? null;
		},
		async packable(ids) {
			const ok: string[] = [];
			const skipped: { orderId: string; reason: string }[] = [];
			for (const id of ids) {
				const o = map.get(id);
				if (!o) skipped.push({ orderId: id, reason: "not_found" });
				else if (o.packable && o.packable !== "ok") skipped.push({ orderId: id, reason: o.packable });
				else ok.push(id);
			}
			return { ok, skipped };
		},
	};
}

let seq = 0;

/** The event shape for one type, also for members that share a shape ("order.expired" | "order.cancelled"). */
type EventFor<T> = CommerceEvent extends infer E ? (E extends { type: infer U } ? (T extends U ? E : never) : never) : never;

/** A commerce event as core's outbox delivers it. */
export function event<T extends CommerceEvent["type"]>(type: T, data: EventFor<T>["data"], at = NOW): EventFor<T> {
	seq++;
	return { id: `evt_${seq}`, seq, type, occurredAt: at, actor: "system", data } as unknown as EventFor<T>;
}

export const paid = (orderId: string, at = NOW, over: Partial<{ needsAttention: boolean }> = {}) =>
	event("order.paid", { orderId, orderCode: `FQ-261128-${orderId.padStart(4, "0")}`, total: { amount: 73366, currency: "IDR" }, late: false, needsAttention: over.needsAttention ?? false }, at);

export const booked = (orderId: string, shipmentId: string, waybill: string | undefined, at = LATER) =>
	event("shipment.booked", { orderId, orderCode: `FQ-261128-${orderId.padStart(4, "0")}`, shipmentId, provider: "mock-shipping", ...(waybill ? { waybill } : {}), kind: "outbound" }, at);
