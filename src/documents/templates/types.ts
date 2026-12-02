import type { DocumentKind, DocumentTemplate, OrderDocumentData, PaperSize, RenderOptions, ShipmentDocumentData } from "emdash-niaga-commerce-contracts";

/** The contracts' RenderOptions plus what the station knows at print time. */
export interface StationRenderOptions extends RenderOptions {
	/** Print time on the document; defaults to now. ISO 8601. */
	now?: string;
	/** Prints of this shipment's label before this copy, as the station counts them (the larger of core's and the station's count wins). */
	previousPrints?: number;
}

export type DocumentInput = { order: OrderDocumentData; shipment?: ShipmentDocumentData | null };

/**
 * A built-in template: the contracts' DocumentTemplate (one order in, an HTML fragment out) plus the CSS for a size,
 * kept apart so a page of 40 stickers carries the stylesheet once. A store's own template registered through the
 * contracts' `registerDocumentTemplate` may put its `<style>` inside the fragment instead; the page hoists and
 * de-duplicates style blocks.
 */
export interface StationTemplate extends DocumentTemplate {
	kind: DocumentKind;
	sizes: PaperSize[];
	css(size: PaperSize): string;
	/** How the document lands on paper: stickers on a roll or multi-up, or flowing pages with a margin. */
	layout: "sticker" | "flow";
	html(data: DocumentInput, opts: StationRenderOptions): string;
}
