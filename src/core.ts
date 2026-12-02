/**
 * Reporting prints to emdash-niaga-commerce, server side, through the contracts' `OrderDocumentSource.recordPrint`
 * (contracts 0.3). Core moves the order on from "ready to print" in its work queue and counts the label copy, so its
 * REPRINT marker and the station's agree. It runs where the job closes (the station API, the PrintStation that
 * PrintNode will use), never in the browser. A core without `recordPrint`, or one that fails, never fails a print:
 * the station's own history already has the job.
 */
import type { DocumentKind, OrderDocumentSource, PrintRecord } from "emdash-niaga-commerce-contracts";

/** Documents printed for one order. Packing lists cover many orders and test sheets none, so they are not reported. */
const REPORTED: DocumentKind[] = ["shipping_label", "packing_slip", "invoice"];

export interface PrintedJob {
	kind: DocumentKind;
	order_id: string | null;
	station: string;
	source: string;
	copy: number;
}

export async function reportPrinted(source: OrderDocumentSource | undefined, job: PrintedJob, enabled = true): Promise<PrintRecord | null> {
	if (!enabled || !source?.recordPrint || !job.order_id || !REPORTED.includes(job.kind)) return null;
	try {
		return await source.recordPrint(job.order_id, job.kind, job.station, job.source === "reprint" || job.copy > 1);
	} catch {
		return null;
	}
}

/** Whether this core can take print reports (contracts 0.3 and later). */
export const canReport = (source: OrderDocumentSource | undefined): boolean => typeof source?.recordPrint === "function";
