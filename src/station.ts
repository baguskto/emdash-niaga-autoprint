/**
 * The print station as other plugins see it: the contracts' PrintStation, and the EventSubscription that feeds the
 * queue from core's outbox. Both work on an injected database getter, so they run the same on D1 and in the tests.
 */
import {
	registerDocumentTemplate,
	type DocumentKind,
	type DocumentTemplate,
	type EventSubscription,
	type OrderDocumentSource,
	type PrintJob,
	type PrintStation,
} from "emdash-niaga-commerce-contracts";
import { reportPrinted } from "./core.js";
import type { Db } from "./db.js";
import { applyEvent, claimNext, completeJob, EVENT_TYPES, getStation, recordPrints, saveStation, toPrintJob, type ManualDoc } from "./queue/index.js";

/** Stable subscriber id: core tracks delivery per subscriber, so renaming it would replay or skip events. */
export const SUBSCRIBER_ID = "print-station:auto-queue";

/** Subscribes the queue to order.paid and shipment.booked, and to the events that cancel or complete them. */
export function printSubscription(db: () => Promise<Db>): EventSubscription {
	return {
		subscriber: SUBSCRIBER_ID,
		types: [...EVENT_TYPES],
		maxAttempts: 8,
		async handle(event) {
			await applyEvent(await db(), event);
		},
	};
}

export interface StationDeps {
	db: () => Promise<Db>;
	source: () => OrderDocumentSource | undefined;
	defaultPaper?: string;
	/** Report printed documents to core (`recordPrint`). Default true. */
	reportToCore?: () => boolean;
}

/**
 * The contracts' PrintStation. `claimNext(station)` takes a station id or name; an unknown name creates the station
 * with its window starting now, so a new station never prints history.
 */
export function createPrintStation(deps: StationDeps): PrintStation {
	const stationFor = async (db: Db, ref: string, includeSlips?: boolean) => {
		const byId = await getStation(db, ref);
		if (byId) return byId;
		const byName = await db.prepare("SELECT * FROM niaga_print_stations WHERE name = ? ORDER BY created_at LIMIT 1").bind(ref).first<Awaited<ReturnType<typeof getStation>>>();
		return byName ?? (await saveStation(db, { name: ref, includeSlips: !!includeSlips }));
	};
	return {
		registerTemplate(template: DocumentTemplate) {
			registerDocumentTemplate(template, { override: true });
		},
		async claimNext(station: string, opts: { includeSlips: boolean }): Promise<PrintJob | null> {
			const db = await deps.db();
			const s = await stationFor(db, station, opts.includeSlips);
			if (!s || s.paused) return null;
			const job = await claimNext(db, { station: { ...s, include_slips: opts.includeSlips ? 1 : 0 } });
			return job ? toPrintJob(job) : null;
		},
		async complete(jobId: string, outcome: { ok: true } | { ok: false; error: string }) {
			const db = await deps.db();
			const r = await completeJob(db, Number(jobId), outcome.ok ? { ok: true } : { ok: false, error: outcome.error });
			if (r.ok && r.job.status === "printed") await reportPrinted(deps.source(), r.job, deps.reportToCore?.() ?? true);
		},
		async recordManualPrint(kind: DocumentKind, orderIds: string[], actor: string) {
			const db = await deps.db();
			const source = deps.source();
			const docs: ManualDoc[] = [];
			for (const orderId of orderIds.slice(0, 200)) {
				const order = source ? await source.order(orderId) : null;
				const shipment = kind === "shipping_label" && source ? await source.shipment(orderId) : null;
				if (kind === "shipping_label" && !shipment) continue; // no waybill: nothing was a label
				docs.push({ kind, orderId, orderCode: order?.orderCode ?? null, shipmentId: shipment?.shipmentId ?? null, waybill: shipment?.label.waybill ?? null });
			}
			const jobs = await recordPrints(db, docs, { source: "manual", station: { name: actor }, actor });
			for (const job of jobs) await reportPrinted(source, job, deps.reportToCore?.() ?? true);
		},
	};
}
