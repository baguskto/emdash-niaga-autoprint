# Printing labels, slips, invoices and packing lists

How the Niaga print station prints, how to set up a thermal printer, and how to make stickers come out with no print
dialog. Ported from FaRaQueen's printing guide (in production since 30 Nov 2026) and made international.
Indonesian: [PRINTING.id.md](PRINTING.id.md). Step by step per system: [macOS](printers/macos.md),
[Windows](printers/windows.md), [Linux (CUPS)](printers/linux.md).

**Know this first:** a normal browser (Chrome, Edge, Safari, Firefox) **always** shows a print dialog for every print
and waits for a click on Print. No web page setting can skip it. Stickers come out with no click only in one of two
ways:

1. **Chrome or Edge started with `--kiosk-printing`** (free, recommended): the browser presses Print itself, on the
   default printer, with the last print settings. Steps per system in [printers/](printers/).
2. **A print agent** such as PrintNode (paid, see section 8): prints with no page open. In this version it is a stub
   behind a capability flag.

## 1. What prints

| Document | Sizes | Content |
| --- | --- | --- |
| Shipping label | 100 x 150 mm, 4 x 6 in, A6 (thermal rolls); 4 per A4 or US letter sheet (office printers) | Two zones. Courier zone: courier and service, sort code or weight, COD mark, waybill as Code 128 and QR, recipient, postal code, sender. Packer zone below the dashed line: order number with barcode, item checklist with variants, buyer note, tracking QR, print time. Never a price |
| Packing slip | Same as the label | The label's layout for a paid order with no waybill yet: **NO WAYBILL YET** where the barcode goes. Not for the courier |
| Invoice | A5 (default), A6, A4, US letter | Seller and buyer, lines with prices, subtotal, shipping, discount, tax, total, payment method, tracking QR |
| Packing list | A4, US letter | Pick list: one row per SKU across the selected orders, sorted by product and variant, with a tick box |
| Test sheet | 100 x 150 mm, 4 x 6 in, A6 | A frame on the paper edge, the 3 mm safe area, a 50 mm ruler, one Code 128 and one QR at the sticker's sizes |

Dates and numbers follow the store's locale and time zone (`niagaAutoprint({ locale, timeZone })`): "28 Nov 2026,
10.00 WIB" in Indonesian, "Nov 27, 2026, 10:00 PM EST" in English for New York. Money comes in minor units and prints
with the currency's own decimals. Paper is white, ink is pure black, nothing grey: a thermal head has no grey, it
dithers, and dither breaks scans.

**Reprints:** every print is recorded. A label printed before comes out with a black **REPRINT #2** (#3 and so on), so
an old and a new sticker never end up on two parcels. The count is the larger of the station's own count and the one
the commerce core keeps.

**Barcodes:** Code 128 switches to set C for runs of digits (a 16-digit waybill takes 10 symbols instead of 18), and
every bar is a whole number of printer dots: 0.5 mm (4 dots) when it fits, never below 0.25 mm (2 dots). QR codes use
error correction M and a 4-module quiet zone. The tracking QR on a parcel is public: the store's order lookup with the
code filled in (the commerce core's `publicTrackingUrl`, set as "Public tracking page" in its Store settings), never the
buyer's link with the access token. With an older core it falls back to the carrier's tracking page, or the order page
with the token removed.

## 2. Where to print

- **Niaga > Print documents** (`/_emdash/admin/plugins/niaga-autoprint/print`): pick the document, the paper and the
  orders (`?kind=shipping_label&ids=12,13&size=A4-4up&slips=1` links straight to a selection). The preview is the real
  page. Print records the prints, so the next copy carries the reprint mark. Unpaid, cancelled or unknown orders are
  listed with the reason and never printed.
- **Niaga > Auto-print** (`/_emdash/admin/plugins/niaga-autoprint`): the station page for the packing computer
  (section 5).

## 3. Thermal printer: install and set up

For the 203 dpi label printers sellers use (Xprinter, Zebra, Gainscha, iWare, Blueprint and similar) with die-cut
100 x 150 mm (or 4 x 6 in) direct thermal labels.

| Setting | Recommended | Why |
| --- | --- | --- |
| Driver | The maker's own driver | Generic drivers often lack the label size |
| Paper size | **100 x 150 mm** (or 4 x 6 in, matching the roll) | Must match the sticker, or the browser shrinks it |
| Orientation | Portrait, no rotation | |
| Media | Labels with gap (die-cut), direct thermal | The printer lines each sticker up on the gap |
| Calibration | After every roll change, calibrate the gap sensor (usually hold FEED until the light blinks; see the manual) | Without it stickers drift and get cut |
| Darkness / density | Middle to high, for example 10 to 12 of 15 | Faint bars fail to scan; too dark and bars merge |
| Speed | Slow to medium, 3 to 4 in/s (75 to 100 mm/s) | Slower prints sharper bars |
| Dithering / halftone | Off, or text/line mode | The stickers are pure black |
| Scale | 100% | Never "Fit to page" |

Then print the test sheet (Auto-print > Print test, or Print documents > Test sheet) and check: the thick frame is
whole on all four sides, the 50 mm line measures 50 mm with a ruler, and the barcode and QR scan with a phone. Straight
white streaks through the barcode mean a dirty head: clean it with isopropyl alcohol.

## 4. Printing without a dialog

Follow the guide for the packing computer's system: [macOS](printers/macos.md), [Windows](printers/windows.md),
[Linux](printers/linux.md). All three do the same thing: open a separate browser profile with `--kiosk-printing` on the
station page, make the label printer the default, and print one test sheet by hand once so the browser remembers paper,
margins and scale.

## 5. The Auto-print station

Open Niaga > Auto-print on the packing computer (through the kiosk shortcut).

- **What prints:** every label whose courier was booked (from any phone, laptop or other computer) after the station
  started, as soon as its waybill exists. Optionally (tick it under This computer) a **packing slip** for each newly
  paid order before its courier is booked; the label prints again once the courier is booked.
- **Exactly once:** each document is claimed on the server before it prints. A claim is one database statement that
  picks the oldest waiting document nobody claimed and writes the print job, and the job key is unique. With the page
  open on two computers, each document comes out of one of them. A label printed by hand never prints automatically.
- **Where the work comes from:** the commerce core writes `order.paid` and `shipment.booked` into its outbox in the
  same transaction as the change, and delivers them to the station at least once; the station keeps one queue row per
  document, so a delivery that repeats changes nothing. A cancelled shipment or a parcel already picked up leaves the
  queue.
- **Queue and history:** the queue shows what waits; the history shows the last 30 jobs of every station with Reprint.
  *No confirmation* means the page closed in the middle of a print: check whether the sticker came out before you
  reprint. A failed print is never handed out again on its own.
- **Pause:** stops printing (for a roll change). What arrives while paused prints after Resume.
- **Start from now:** labels booked before the station started do not print on their own (no surprise stack); the
  page offers a link to print them by hand.
- **Print test:** prints the test sheet through the same path. If a dialog appears, kiosk printing is not on.
- **Signed out:** if the page says the session ended or it is not connected, reload it and sign in. On a packing
  computer, give the admin session a long lifetime (Cloudflare Access application session duration, when you use it).
- After a label prints, the page tells the commerce core (its Orders action "printed"), so the order's work queue moves
  on from "ready to print".
- The page asks the server every 5 seconds. Keep its window in front and the computer awake: browsers slow down hidden
  tabs.

## 6. Printing by hand

From Niaga > Print documents, pick the orders and the document. The browser's print dialog appears:

- **Thermal stickers:** the label printer, paper 100 x 150 mm (or 4 x 6 in), margins None, scale 100%, no headers and
  footers. One sticker per page, no blank page at the end.
- **Office printer:** pick *4 per A4 sheet* (or *4 per US letter sheet*), paper A4 or letter, margins None, scale 100%.
  Cut on the dotted lines; tape the sticker on by its edges, **never** over the barcode.
- **Invoice:** A5 (default), A6, A4 or letter, default margins, scale 100%.

## 7. When something is wrong

| Symptom | Usual cause | Try |
| --- | --- | --- |
| Sticker cut at an edge | Paper size not 100 x 150 mm, or margins not None | Set both in the dialog and in the driver; print the test sheet |
| Sticker printed smaller | Scale "Fit to page", or a different paper size | Scale 100% / Default, same paper size |
| A blank sticker comes out too | Gap sensor not calibrated | Calibrate again (see the printer manual) |
| Barcode faint or unreadable | Low darkness, dirty head, old roll | Raise darkness, clean the head, change the roll |
| The dialog still appears | The browser was not started with `--kiosk-printing`, or a normal window is in use | Close it and open the kiosk shortcut; the flag only applies to the browser started with that profile |
| Kiosk prints on another printer | Wrong default printer | Set the default, print once by hand in the kiosk profile |
| Nothing prints, status Active | No courier booked or no waybill yet, or the label was printed before | Look at the Queue; older labels are behind the "booked before this station started" link |
| The courier refuses the sticker | The courier wants its own label | Use the carrier's label PDF where the shipping plugin offers it (Biteship on the Grow plan) |

**Check barcodes with no printer:** save the print page as PDF from the browser (paper as printed, margins None, scale
100%), then run `pnpm check:scan file.pdf` in this repository. It rasterises each page like a 203 dpi head (8 dots per
mm, black or white) and reads every Code 128 and QR with ZXing; `--bleed` adds one dot of dot gain, like a too-dark
setting. Needs `pdftoppm` (poppler). The test suite runs the same check on rendered stickers in Chromium.

## 8. Print agents: PrintNode and QZ Tray

The question: can stickers print in the background **with no page open**?

**PrintNode** ([printnode.com](https://www.printnode.com/)): a client app on the packing computer registers its
printers; the store's server calls the PrintNode API and the sticker comes out with no browser. Only the computer and
the client need to run. Plans and prices are on [printnode.com/en/pricing](https://www.printnode.com/en/pricing). What
is missing on our side is **a PDF of the sticker on the server**: a Worker runs no browser, so it needs pdf-lib or
Cloudflare Browser Rendering. In this version `createPrintNodeConnector()` is a stub behind the `printnode` capability
flag: off by default, it sends PDF documents only and refuses HTML with `printnode_needs_pdf`. Keep the API key in a
Worker secret; sticker content (names, addresses, phone numbers) passes through PrintNode's servers, which belongs in
the store's privacy policy.

**QZ Tray** ([qz.io](https://qz.io/)): a desktop app the page talks to over a local websocket. It still needs the page
open, so for a station it gives what free kiosk printing gives, plus a certificate cost to remove its warning. Not
recommended.

| | Kiosk printing | QZ Tray | PrintNode |
| --- | --- | --- | --- |
| Needs a page open | Yes | Yes | No |
| Setup | A browser shortcut | App plus server signing | Client app plus PDFs on the server |
| Personal data leaves the store | No | No | Yes (PrintNode) |
| Status here | **Supported** | Not planned | Stub behind a flag (phase 6) |
