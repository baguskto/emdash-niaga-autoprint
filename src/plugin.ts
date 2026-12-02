/**
 * Runtime entry (`emdash-niaga-autoprint/runtime`). EmDash calls createPlugin(options) with the astro.config options.
 *
 * It registers the built-in document templates and the queue's event subscription in the shared commerce registry
 * (core's dispatcher delivers order.paid and shipment.booked from its outbox), exposes the PrintStation for other
 * plugins, and wires the private admin API behind EmDash's login. The station never calls a carrier: label data comes
 * from core's OrderDocumentSource, and printed documents go back to core through its `recordPrint`, server side.
 */
import { definePlugin } from "emdash";
import { registry, subscribe, type OrderDocumentSource, type PrintStation } from "emdash-niaga-commerce-contracts";
import { ADMIN_PAGES, PLUGIN_ID, PLUGIN_VERSION } from "./descriptor.js";
import { registerBuiltinTemplates } from "./documents/templates/index.js";
import type { NiagaAutoprintOptions } from "./options.js";
import { createRoutes } from "./routes.js";
import { configureHost, hostOptions, readyDb, workerEnv } from "./runtime/host.js";
import { createPrintStation, printSubscription, SUBSCRIBER_ID } from "./station.js";

export type { NiagaAutoprintOptions };

const STATION_KEY = Symbol.for("niaga.autoprint.station");

/** The running PrintStation (contracts documents.ts), for plugins that queue or claim prints themselves. */
export function printStation(): PrintStation | undefined {
	return (globalThis as unknown as Record<symbol, PrintStation | undefined>)[STATION_KEY];
}

const source = (): OrderDocumentSource | undefined => registry().documentSource;

export function createPlugin(options: NiagaAutoprintOptions = {}) {
	configureHost(options);
	registerBuiltinTemplates();
	if (!registry().subscriptions.some((s) => s.subscriber === SUBSCRIBER_ID)) subscribe(printSubscription(readyDb));
	(globalThis as unknown as Record<symbol, PrintStation>)[STATION_KEY] = createPrintStation({ db: readyDb, source, reportToCore: () => hostOptions().reportToCore !== false });
	const routes = createRoutes({ db: readyDb, source, options: hostOptions, env: workerEnv });
	return definePlugin({
		id: PLUGIN_ID,
		version: PLUGIN_VERSION,
		displayName: "Niaga Autoprint",
		description: "Shipping labels, packing slips, invoices and packing lists, printed by hand or automatically, exactly once.",
		capabilities: [],
		hooks: {},
		routes: routes as never,
		admin: { pages: ADMIN_PAGES },
	});
}

export default createPlugin;
