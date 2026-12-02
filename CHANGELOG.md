# Changelog

All notable changes to `emdash-niaga-autoprint`.

## 0.1.0 (2 Dec 2026)

The print station of the Niaga family, implementing the print side of `emdash-niaga-commerce-contracts` (`^0.3.0`,
with `emdash-niaga-commerce` 0.1.1 or later):
`PrintStation`, `DocumentTemplate`, `PrintConnector` and an `EventSubscription`. Ported from FaRaQueen's labels.ts,
barcodes.ts, autoprint.ts, migration 0006 print_jobs, admin/cetak/* and docs/PRINTING.md.

### Added

- Templates: two-zone shipping label sticker, packing slip, invoice, packing list, test sheet. Pluggable through the
  contracts' registry (`store.<kind>` or the built-in id with `override`).
- Sizes: 100x150 mm, 4x6 in, A6, 4 per A4, 4 per US letter (labels, slips); A5, A6, A4, letter (invoices); A4,
  letter (packing lists). Locale-aware dates with the time zone written out, money from minor units, weights, phones.
- Barcodes: Code 128 (set C for digit runs, ISO/IEC 15417 Annex E) with modules snapped to whole 203 dpi dots, QR
  (uqr, error correction M, 4-module quiet zone). The tracking QR on a parcel never carries an access token.
- Print queue: `niaga_print_stations`, `niaga_print_queue`, `niaga_print_jobs` (`job_key` UNIQUE), exactly-once claims
  with one `INSERT ... SELECT`, reprint copies (`label:<shipment>:<n>`), history, backlog.
- Event subscription `print-station:auto-queue` to `order.paid`, `shipment.booked`, `shipment.waybill`,
  `shipment.cancelled`, `shipment.status`, `order.cancelled` and `order.expired`, idempotent per document.
- Printed documents are recorded in the commerce core, server side, through `OrderDocumentSource.recordPrint`
  (contracts 0.3) when a job closes (station API, `PrintStation.complete`, manual prints), so the order leaves "ready
  to print" without a browser call to core's admin API. `reportToCore: false` turns it off.
- The tracking QR on stickers, slips and invoices uses core's `publicTrackingUrl` (no access token); slips and invoices
  name the courier the buyer chose (`OrderDocumentData.courier`, "JNE Reguler") before a booking exists.
- Admin pages: Auto-print station (pause, history, reprint, station name, label paper, optional slip on payment,
  backlog, kiosk commands for macOS, Windows and Linux) and Print documents (preview, print, record).
- Private admin API with EmDash permissions (Contributor and up), documents as JSON for frame printing.
- PrintNode connector stub behind the `printnode` capability flag.
- English and Indonesian strings; `addLanguage()` for more.
- Docs: PRINTING.md (and an Indonesian summary), printer guides for macOS, Windows and Linux (CUPS).
- Tests: ported label, barcode and print queue tests; exactly-once claims from eight worker threads; 203 dpi 1-bit
  scans of every barcode on every sticker size in Chromium; integration with the commerce core and its mock providers.
- `examples/station-store`: an EmDash 1.7 site with the core, its mock providers and this plugin, and an end-to-end
  script for the station.
