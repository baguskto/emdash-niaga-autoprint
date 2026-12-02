# Niaga Autoprint for EmDash Commerce

The print station of the Niaga commerce plugins for [EmDash](https://github.com/emdash-cms/emdash): shipping label
stickers, packing slips, invoices and packing lists, printed by hand or automatically on a thermal printer, exactly once.
4 x 6 in, 100 x 150 mm, A6, and four per A4 or US letter sheet. Ported from FaRaQueen's print code, in production since
30 Nov 2026. Bahasa Indonesia: [README.id.md](README.id.md).

**Status: 0.1.0.** Needs `emdash-niaga-commerce` 0.1.1 or later and `emdash-niaga-commerce-contracts` `^0.3.0`.

![The Auto-print station inside the EmDash admin: paused, two labels waiting, the print history of every station](docs/screenshots/station-desktop.png)

| 100 x 150 mm, Indonesian | 4 x 6 in, English (New York time) | What a 203 dpi head prints (1-bit) |
| --- | --- | --- |
| ![Shipping label sticker, 100 x 150 mm](docs/screenshots/label-100x150-id.png) | ![Shipping label sticker, 4 x 6 in](docs/screenshots/label-4x6-en.png) | ![The same sticker at 8 dots per mm, black or white](docs/screenshots/label-203dpi-1bit.png) |

Screenshots use sample orders, except the station and print pages, which come from the example store with the mock
providers. More: [four per A4 sheet](docs/screenshots/a4-4up.png), [packing slip](docs/screenshots/packing-slip.png),
[reprint on A6](docs/screenshots/label-reprint-a6.png), [invoice A6](docs/screenshots/invoice-a6.png),
[packing list](docs/screenshots/packing-list-a4.png), [test sheet](docs/screenshots/test-sheet.png),
[print page](docs/screenshots/print-desktop.png), station and print page at 390 px
([1](docs/screenshots/station-mobile.png), [2](docs/screenshots/print-mobile.png)).

## What it does

- **Documents:** a two-zone shipping label sticker (courier zone on top, packer's checklist below the dashed line), a
  packing slip for paid orders with no waybill yet, a buyer invoice, a packing list, and a printer test sheet.
- **Sizes:** 100 x 150 mm, 4 x 6 in, A6, 4 per A4 and 4 per US letter for labels and slips; A5, A6, A4 and letter for
  invoices; A4 and letter for packing lists. Dates, money and weights follow the store's locale and time zone.
- **Barcodes that scan:** Code 128 with set C for digit runs and bars snapped to whole 203 dpi dots, QR with error
  correction M. The tests render every sticker in Chromium at 203 dpi, threshold it to 1-bit and read every code back.
- **Auto-print station:** an admin page for the packing computer. Labels print as soon as a courier is booked, from any
  device; with the page open on several computers each document prints once. Pause, history with reprint, station
  name, label paper, optional packing slip on payment, and a backlog link for labels booked before the station started.
- **Exactly once:** a claim is one `INSERT ... SELECT` over the queue with a UNIQUE `job_key`; a claimed job is never
  handed out again, also when its print fails.
- **Events:** subscribes to `order.paid` and `shipment.booked` (and the cancel, waybill and pickup events that follow)
  from the commerce core's transactional outbox, delivered at least once.
- **No carrier calls:** order data and the carrier's label data come through the contracts' `OrderDocumentSource`,
  which the commerce core implements.
- **Reprint mark:** every print is recorded, by the station and in the commerce core (`recordPrint`, server side, no
  browser call to core); the next copy of a label says REPRINT #2.
- **Public links only:** the tracking QR on stickers, slips and invoices is core's `publicTrackingUrl` (the store's
  order lookup, no access token), and a packing slip names the courier the buyer chose ("JNE Reguler").
- **PrintNode:** a connector stub behind a capability flag (off by default).
- **Languages:** English and Indonesian for documents and admin pages; more through `addLanguage()`.

## Install

```bash
pnpm add emdash-niaga-autoprint emdash-niaga-commerce-contracts
```

To try an unreleased commit, install `github:baguskto/emdash-niaga-autoprint#<commit>` instead. pnpm 10 and later build
a GitHub package (it compiles on install) only when allowed, and hold back fresh releases. The first install stops and
prints the exact `allowBuilds` line to add (it names the commit); add it and the release-age exclusions to
`pnpm-workspace.yaml`, then install again:

```yaml
allowBuilds:
  "emdash-niaga-autoprint@https://codeload.github.com/baguskto/emdash-niaga-autoprint/tar.gz/<commit>": true
minimumReleaseAgeExclude:
  - emdash-niaga-commerce
  - emdash-niaga-commerce-contracts
  - emdash-niaga-autoprint
```

In `astro.config.mjs`, next to the commerce plugin:

```js
import { niagaAutoprint } from "emdash-niaga-autoprint";
import { niagaCommerce, niagaStorefront } from "emdash-niaga-commerce";

emdash({
	plugins: [
		niagaPaymentMayar(),
		niagaShippingBiteship(),
		niagaAutoprint({ locale: "id-ID", timeZone: "Asia/Jakarta", defaultPaper: "100x150mm" }),
		niagaCommerce({ store: { /* ... */ } }),
	],
});
```

The pages appear in the admin under **Niaga**: *Auto-print* and *Print documents*. Contributors and up can print.

| Option | Default | Meaning |
| --- | --- | --- |
| `locale` | `"id-ID"` | BCP 47 locale of printed documents: language, dates, numbers |
| `timeZone` | `"Asia/Jakarta"` | IANA zone of printed times |
| `defaultPaper` | `"100x150mm"` | Label paper a new station starts with |
| `d1Binding` | `"DB"` | D1 binding shared with EmDash and the commerce core |
| `migrations` | `"auto"` | `"auto"` creates the `niaga_print_*` tables on first use; `"manual"` expects them in deploy |
| `reportToCore` | `true` | After a document prints, the station records it in the commerce core, server side (`recordPrint`, contracts 0.3), so the order leaves "ready to print" and core counts the label copy |
| `printnode` | off | `{ enabled, apiKeyEnv, printerId }`, the PrintNode connector stub |

For the deploy-step mode, `migrationScript()` from `emdash-niaga-autoprint/queue` returns the SQL for
`wrangler d1 execute --file`; every statement is re-runnable and recorded in `niaga_migrations` as
`autoprint:0001_print`.

## Printing

Set up the printer and kiosk printing with [docs/PRINTING.md](docs/PRINTING.md) and the guides for
[macOS](docs/printers/macos.md), [Windows](docs/printers/windows.md) and [Linux (CUPS)](docs/printers/linux.md). A
normal browser always asks before it prints; Chrome or Edge started with `--kiosk-printing` prints straight to the
default printer, which is what the station needs.

## How it works

```
commerce core: checkout -> paid -> courier booked
  | outbox (same D1 transaction as the change), dispatched at least once
  v
print station subscription "print-station:auto-queue"
  -> niaga_print_queue (one row per document, doc_key dedupes repeated events)
station page (every 5 s) -> station/claim -> INSERT ... SELECT into niaga_print_jobs (job_key UNIQUE)
  -> OrderDocumentSource (core: order data + carrier LabelData) -> template -> HTML page -> hidden frame -> print()
  -> station/complete -> OrderDocumentSource.recordPrint (core, server side): order leaves "ready to print"
```

| Table | Purpose |
| --- | --- |
| `niaga_print_stations` | One row per packing computer: name, paper, slips, paused, the window it prints from |
| `niaga_print_queue` | Documents waiting: `label:<shipment>` once the waybill exists and until pickup, `slip:<order>` once paid |
| `niaga_print_jobs` | Every print: `label:<shipment>:<n>`, `slip:<order>`, manual and reprint jobs; status claimed, printed or failed |

The admin API lives under `/_emdash/api/plugins/niaga-autoprint/`: `station`, `station/save`, `station/claim`,
`station/complete`, `station/reprint`, `document` (`?kind=&ids=&size=&slips=1`), `print/record`, `job`. Documents come
back as JSON (`{ html, documents, skipped, reprints }`): EmDash 1.7 does not serve `text/html` from plugin routes, so
the admin pages print the HTML from a same-origin frame.

Other plugins reach the running station through `printStation()` from `emdash-niaga-autoprint/runtime` (the contracts'
`PrintStation`: `claimNext`, `complete`, `recordManualPrint`, `registerTemplate`).

## Your own templates

Every document kind has a built-in template registered in the shared commerce registry (`niaga.shipping_label`,
`niaga.packing_slip`, `niaga.invoice`, `niaga.packing_list`, `niaga.test_sheet`). Replace one without forking:

```ts
import { registerDocumentTemplate } from "emdash-niaga-commerce-contracts";

registerDocumentTemplate({
	id: "store.invoice", // store.<kind> wins over the built-in
	kind: "invoice",
	sizes: ["A4"],
	async render({ order }, opts) {
		return { html: `<style>.inv{font:12pt serif}</style><article class="inv">${order.orderCode}</article>` };
	},
});
```

The station wraps every document in a page with the right `@page` size and hoists `<style>` blocks. The pure renderers
(`renderLabel`, `renderInvoice`, `code128Svg`, `qrSvg`, `buildDocuments`...) are exported from
`emdash-niaga-autoprint/documents` for scripts and tests.

## Development

```bash
pnpm install
npx playwright-core install chromium   # for the full-sticker scan tests and screenshots
pnpm typecheck && pnpm test && pnpm build
pnpm check:scan label.pdf               # read every barcode in a saved PDF at 203 dpi, 1-bit (needs pdftoppm)
```

The tests cover the ported FaRaQueen label, barcode and print queue tests, exactly-once claims from eight worker
threads on separate database connections, the 203 dpi 1-bit scan of every barcode on every sticker size (also with a
dot of thermal bleed, and a negative control that must fail), and an integration test with the commerce core's server
library and mock providers.

[examples/station-store](examples/station-store) is an EmDash 1.7 site with the commerce core, its mock providers and
this plugin: `scripts/station-e2e.sh` drives the station through the real admin API (21 checks), and
`BASE=http://localhost:4420 pnpm docs:shots` takes the screenshots above.

## The Niaga family

| Plugin | What it does |
|---|---|
| [emdash-niaga-commerce](https://github.com/baguskto/emdash-niaga-commerce) | The store: products, variants, stock, cart, checkout, orders, vouchers, admin |
| [emdash-niaga-payment-mayar](https://github.com/baguskto/emdash-niaga-payment-mayar) | Payments: QRIS, virtual accounts and e-wallets through Mayar |
| [emdash-niaga-shipping-biteship](https://github.com/baguskto/emdash-niaga-shipping-biteship) | Shipping: live courier rates, booking, labels and tracking through Biteship |
| [emdash-niaga-autoprint](https://github.com/baguskto/emdash-niaga-autoprint) | Auto-print labels, invoices and packing slips on a thermal printer |

Install the commerce plugin, then add the payment, shipping and print plugins you need. Each one can be swapped for
another provider that implements the same contract.

## Licence

MIT
