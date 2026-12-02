/**
 * Build-time descriptor, evaluated by astro.config in Node. It must not import runtime-only modules (cloudflare:workers,
 * D1), so the runtime lives in plugin.ts and EmDash reaches it through `entrypoint`.
 */
import type { PluginDescriptor } from "emdash";
import type { NiagaAutoprintOptions } from "./options.js";

export const PLUGIN_ID = "niaga-autoprint";
export const PLUGIN_VERSION = "0.1.0";
/** The contracts range this plugin implements (PrintStation, DocumentTemplate, the event subscription). */
export const CONTRACT_RANGE = "^0.2.0";

/** Admin pages under /_emdash/admin/plugins/niaga-autoprint/<path>. Labels follow the admin's language in the pages. */
export const ADMIN_PAGES = [
	{ path: "/", label: "Auto-print", icon: "document", group: "Niaga" },
	{ path: "/print", label: "Print documents", icon: "file", group: "Niaga" },
];

export function niagaAutoprint(options: NiagaAutoprintOptions = {}): PluginDescriptor<NiagaAutoprintOptions> {
	return {
		id: PLUGIN_ID,
		version: PLUGIN_VERSION,
		displayName: "Niaga Autoprint",
		description: "Shipping labels, packing slips, invoices and packing lists, printed by hand or automatically, exactly once.",
		format: "native",
		entrypoint: "emdash-niaga-autoprint/runtime",
		adminEntry: "emdash-niaga-autoprint/admin",
		adminPages: ADMIN_PAGES,
		options,
	};
}
