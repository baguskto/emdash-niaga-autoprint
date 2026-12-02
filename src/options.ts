/** Options given to niagaAutoprint() in astro.config.mjs. Build-time facts only; secrets come from the Worker env. */
import type { PaperSize } from "emdash-niaga-commerce-contracts";

export interface PrintNodeOptions {
	/** Capability flag. Off by default: the browser station is the supported way to print in this version. */
	enabled?: boolean;
	/** Worker variable holding the PrintNode API key. Default "PRINTNODE_API_KEY". Never put the key itself here. */
	apiKeyEnv?: string;
	/** PrintNode printer id that receives documents. */
	printerId?: number;
}

export interface NiagaAutoprintOptions {
	/** D1 binding holding EmDash's and niaga_ tables. Default "DB". */
	d1Binding?: string;
	/** "auto" applies the station's migrations on the first request of an isolate; "manual" expects them in deploy. */
	migrations?: "auto" | "manual";
	/** BCP 47 locale of printed documents (dates, numbers, wording). Default "id-ID". */
	locale?: string;
	/** IANA zone of printed times. Default "Asia/Jakarta". */
	timeZone?: string;
	/** Label paper a new station starts with. Default "100x150mm". */
	defaultPaper?: PaperSize;
	/**
	 * After a document prints, the station records it in emdash-niaga-commerce, server side, through the contracts'
	 * `OrderDocumentSource.recordPrint` (contracts 0.3, core 0.1.1): the order's work queue moves on from "ready to
	 * print" and core counts the label copy. Default true. A core without `recordPrint` is skipped.
	 */
	reportToCore?: boolean;
	/** PrintNode connector stub, behind a capability flag. */
	printnode?: PrintNodeOptions;
}

export const DEFAULTS = {
	d1Binding: "DB",
	locale: "id-ID",
	timeZone: "Asia/Jakarta",
	defaultPaper: "100x150mm" as PaperSize,
};
