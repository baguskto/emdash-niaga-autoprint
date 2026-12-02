/**
 * The built-in templates, one per document kind, under stable ids. A store replaces one without forking the station
 * by registering its own DocumentTemplate under the same id with the contracts' `registerDocumentTemplate(t, { override:
 * true })`, or adds a template for a kind under the id `store.<kind>`, which wins over the built-in.
 */
import { registerDocumentTemplate, registry, type DocumentKind, type DocumentTemplate } from "emdash-niaga-commerce-contracts";
import { KIND_SIZES } from "../paper.js";
import { invoiceCss, renderInvoice } from "./invoice.js";
import { labelCss, renderLabel } from "./label.js";
import { packingCss, renderPackingList } from "./packing.js";
import { renderTestSheet, testSheetCss } from "./test-sheet.js";
import type { StationTemplate } from "./types.js";

export type { DocumentInput, StationRenderOptions, StationTemplate } from "./types.js";

const withCss = (t: Omit<StationTemplate, "render">): StationTemplate => ({
	...t,
	async render(data, opts) {
		return { html: `<style>${t.css(opts.size)}</style>${t.html(data, opts)}` };
	},
});

export const BUILTIN_TEMPLATES: Record<DocumentKind, StationTemplate> = {
	shipping_label: withCss({ id: "niaga.shipping_label", kind: "shipping_label", sizes: KIND_SIZES.shipping_label, layout: "sticker", css: labelCss, html: renderLabel }),
	packing_slip: withCss({
		id: "niaga.packing_slip",
		kind: "packing_slip",
		sizes: KIND_SIZES.packing_slip,
		layout: "sticker",
		css: labelCss,
		html: (data, opts) => renderLabel(data, { ...opts, slip: true }),
	}),
	invoice: withCss({ id: "niaga.invoice", kind: "invoice", sizes: KIND_SIZES.invoice, layout: "flow", css: invoiceCss, html: renderInvoice }),
	packing_list: withCss({ id: "niaga.packing_list", kind: "packing_list", sizes: KIND_SIZES.packing_list, layout: "flow", css: packingCss, html: (data, opts) => renderPackingList([data.order], opts) }),
	test_sheet: withCss({ id: "niaga.test_sheet", kind: "test_sheet", sizes: KIND_SIZES.test_sheet, layout: "sticker", css: testSheetCss, html: (data, opts) => renderTestSheet({ ...opts, storeName: data.order.seller.name }) }),
};

/** Registers the built-ins in the shared registry, leaving any a store registered first in place. */
export function registerBuiltinTemplates() {
	const r = registry();
	for (const t of Object.values(BUILTIN_TEMPLATES)) if (!r.templates.has(t.id)) registerDocumentTemplate(t);
}

const isStationTemplate = (t: DocumentTemplate): t is StationTemplate => typeof (t as StationTemplate).html === "function" && typeof (t as StationTemplate).css === "function";

/** The template that prints a kind: a store's `store.<kind>`, else whatever is registered under the built-in id, else the built-in. */
export function templateFor(kind: DocumentKind): DocumentTemplate {
	const r = registry().templates;
	return r.get(`store.${kind}`) ?? r.get(BUILTIN_TEMPLATES[kind].id) ?? BUILTIN_TEMPLATES[kind];
}

export { isStationTemplate };
