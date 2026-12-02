/**
 * emdash-niaga-autoprint: what astro.config imports. Build-time only (Node): the EmDash plugin descriptor.
 *
 *   emdash({ plugins: [niagaPaymentMayar(), niagaShippingBiteship(), niagaAutoprint({ locale: "id-ID" }), niagaCommerce({...})] })
 *
 * Runtime code lives in ./runtime (the plugin), ./admin (React pages), ./documents (templates and barcodes, pure) and
 * ./queue (the exactly-once print queue over a D1-shaped database).
 */
export { niagaAutoprint, ADMIN_PAGES, CONTRACT_RANGE, PLUGIN_ID, PLUGIN_VERSION } from "./descriptor.js";
export type { NiagaAutoprintOptions, PrintNodeOptions } from "./options.js";
