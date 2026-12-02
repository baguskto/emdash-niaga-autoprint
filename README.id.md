# Niaga Autoprint untuk EmDash Commerce

Stasiun cetak untuk plugin commerce Niaga di [EmDash](https://github.com/emdash-cms/emdash): stiker label pengiriman,
slip kemas, invoice dan packing list, dicetak manual atau otomatis ke printer thermal, tepat sekali. Ukuran 4 x 6 inci,
100 x 150 mm, A6, dan 4 per lembar A4 atau US letter. Diporting dari kode cetak FaRaQueen yang sudah dipakai sejak
30 Nov 2026. English: [README.md](README.md).

**Status: 0.1.0.** Butuh `emdash-niaga-commerce` 0.1.1 ke atas dan `emdash-niaga-commerce-contracts` `^0.3.0`.

![Stasiun cetak otomatis di admin EmDash: dijeda, dua label menunggu, riwayat cetak semua stasiun](docs/screenshots/station-desktop.png)

| 100 x 150 mm, bahasa Indonesia | 4 x 6 inci, bahasa Inggris (jam New York) | Hasil head 203 dpi (hitam putih) |
| --- | --- | --- |
| ![Stiker label pengiriman 100 x 150 mm](docs/screenshots/label-100x150-id.png) | ![Stiker label pengiriman 4 x 6 inci](docs/screenshots/label-4x6-en.png) | ![Stiker yang sama pada 8 titik per mm, hitam atau putih](docs/screenshots/label-203dpi-1bit.png) |

Gambar memakai pesanan contoh, kecuali halaman stasiun dan halaman cetak yang diambil dari toko contoh dengan provider
mock. Lainnya: [4 per A4](docs/screenshots/a4-4up.png), [slip kemas](docs/screenshots/packing-slip.png),
[cetak ulang di A6](docs/screenshots/label-reprint-a6.png), [invoice A6](docs/screenshots/invoice-a6.png),
[packing list](docs/screenshots/packing-list-a4.png), [stiker uji](docs/screenshots/test-sheet.png),
[halaman cetak](docs/screenshots/print-desktop.png), tampilan 390 px
([stasiun](docs/screenshots/station-mobile.png), [cetak](docs/screenshots/print-mobile.png)).

## Yang dikerjakan

- **Dokumen:** stiker label dua zona (zona kurir di atas, checklist pengemas di bawah garis putus-putus), slip kemas
  untuk pesanan lunas yang belum punya resi, invoice pembeli, packing list, dan stiker uji printer.
- **Ukuran:** 100 x 150 mm, 4 x 6 inci, A6, 4 per A4 dan 4 per US letter untuk label dan slip; A5, A6, A4 dan letter
  untuk invoice; A4 dan letter untuk packing list. Tanggal, uang dan berat mengikuti locale dan zona waktu toko.
- **Barcode yang bisa discan:** Code 128 dengan set C untuk deretan angka dan batang yang pas di titik 203 dpi, QR
  dengan koreksi error M. Tes merender setiap stiker di Chromium pada 203 dpi, hitam putih, lalu membaca balik semua
  kodenya.
- **Stasiun cetak otomatis:** halaman admin untuk komputer packing. Label tercetak begitu kurir dipesan, dari perangkat
  mana pun; kalau halaman terbuka di beberapa komputer, tiap dokumen tetap hanya dicetak sekali. Ada jeda, riwayat
  dengan cetak ulang, nama stasiun, kertas label, slip kemas saat pembayaran (opsional), dan link untuk label yang
  dipesan sebelum stasiun mulai.
- **Tepat sekali:** klaim adalah satu `INSERT ... SELECT` atas antrian dengan `job_key` UNIQUE; tugas yang sudah
  diklaim tidak pernah dibagikan lagi, juga kalau cetaknya gagal.
- **Event:** berlangganan `order.paid` dan `shipment.booked` (serta event batal, resi dan pickup sesudahnya) dari
  outbox transaksional core, dikirim minimal sekali.
- **Tidak memanggil kurir:** data pesanan dan data label kurir datang lewat `OrderDocumentSource` dari kontrak, yang
  diimplementasikan core.
- **Tanda cetak ulang:** setiap cetakan dicatat, oleh stasiun dan di core commerce (`recordPrint`, dari server, tanpa
  panggilan browser ke core); salinan berikutnya bertanda CETAK ULANG ke-2.
- **Hanya link publik:** QR lacak di stiker, slip dan invoice memakai `publicTrackingUrl` dari core (halaman cek pesanan
  toko, tanpa token akses), dan slip kemas menyebut kurir pilihan pembeli ("JNE Reguler").
- **PrintNode:** konektor stub di balik capability flag (mati secara bawaan).
- **Bahasa:** Inggris dan Indonesia untuk dokumen dan halaman admin; bahasa lain lewat `addLanguage()`.

## Pasang

```bash
pnpm add emdash-niaga-autoprint emdash-niaga-commerce-contracts
```

Untuk mencoba commit yang belum dirilis, pasang `github:baguskto/emdash-niaga-autoprint#<commit>`. pnpm 10 ke atas hanya
mem-build paket GitHub kalau diizinkan, dan menahan rilis yang masih baru. Instalasi pertama berhenti dan mencetak baris
`allowBuilds` yang tepat (menyebut commit-nya); tambahkan baris itu dan pengecualian release-age ke
`pnpm-workspace.yaml`, lalu pasang lagi:

```yaml
allowBuilds:
  "emdash-niaga-autoprint@https://codeload.github.com/baguskto/emdash-niaga-autoprint/tar.gz/<commit>": true
minimumReleaseAgeExclude:
  - emdash-niaga-commerce
  - emdash-niaga-commerce-contracts
  - emdash-niaga-autoprint
```

Di `astro.config.mjs`, di samping plugin commerce:

```js
import { niagaAutoprint } from "emdash-niaga-autoprint";

emdash({
	plugins: [
		niagaPaymentMayar(),
		niagaShippingBiteship(),
		niagaAutoprint({ locale: "id-ID", timeZone: "Asia/Jakarta", defaultPaper: "100x150mm" }),
		niagaCommerce({ store: { /* ... */ } }),
	],
});
```

Halamannya muncul di admin di bawah **Niaga**: *Auto-print* dan *Print documents*. Contributor ke atas boleh mencetak.

| Opsi | Bawaan | Arti |
| --- | --- | --- |
| `locale` | `"id-ID"` | Locale BCP 47 dokumen: bahasa, tanggal, angka |
| `timeZone` | `"Asia/Jakarta"` | Zona IANA untuk waktu cetak |
| `defaultPaper` | `"100x150mm"` | Kertas label awal stasiun baru |
| `d1Binding` | `"DB"` | Binding D1 yang dipakai bersama EmDash dan core |
| `migrations` | `"auto"` | `"auto"` membuat tabel `niaga_print_*` saat pertama dipakai; `"manual"` lewat langkah deploy |
| `reportToCore` | `true` | Setelah dokumen tercetak, stasiun mencatatnya di core dari server (`recordPrint`, contracts 0.3), supaya pesanan keluar dari "siap cetak" dan core menghitung salinan label |
| `printnode` | mati | `{ enabled, apiKeyEnv, printerId }`, konektor stub PrintNode |

## Mencetak

Atur printer dan kiosk printing dengan [docs/PRINTING.id.md](docs/PRINTING.id.md) (lengkap dalam bahasa Inggris:
[docs/PRINTING.md](docs/PRINTING.md)) dan panduan [macOS](docs/printers/macos.md), [Windows](docs/printers/windows.md)
dan [Linux (CUPS)](docs/printers/linux.md). Browser biasa selalu bertanya sebelum mencetak; Chrome atau Edge yang
dibuka dengan `--kiosk-printing` langsung mencetak ke printer default, dan itulah yang dibutuhkan stasiun.

## Cara kerjanya

```
core: checkout -> lunas -> kurir dipesan
  | outbox (transaksi D1 yang sama dengan perubahannya), dikirim minimal sekali
  v
langganan stasiun "print-station:auto-queue"
  -> niaga_print_queue (satu baris per dokumen, doc_key menyaring event yang berulang)
halaman stasiun (tiap 5 detik) -> station/claim -> INSERT ... SELECT ke niaga_print_jobs (job_key UNIQUE)
  -> OrderDocumentSource (core: data pesanan + LabelData kurir) -> template -> halaman HTML -> frame tersembunyi -> print()
  -> station/complete -> tanda "printed" di core
```

API admin ada di `/_emdash/api/plugins/niaga-autoprint/`: `station`, `station/save`, `station/claim`,
`station/complete`, `station/reprint`, `document` (`?kind=&ids=&size=&slips=1`), `print/record`, `job`. Dokumen
dikirim sebagai JSON (`{ html, documents, skipped, reprints }`), karena EmDash 1.7 tidak melayani `text/html` dari
route plugin; halaman admin mencetak HTML itu dari frame same-origin.

Template bawaan (`niaga.shipping_label`, `niaga.packing_slip`, `niaga.invoice`, `niaga.packing_list`,
`niaga.test_sheet`) bisa diganti tanpa fork: daftarkan `DocumentTemplate` sendiri dengan id `store.<jenis>` lewat
`registerDocumentTemplate` dari kontrak. Contohnya ada di [README.md](README.md#your-own-templates).

## Pengembangan

```bash
pnpm install
npx playwright-core install chromium   # untuk tes scan stiker penuh dan screenshot
pnpm typecheck && pnpm test && pnpm build
pnpm check:scan label.pdf               # baca semua barcode di PDF pada 203 dpi hitam putih (butuh pdftoppm)
```

Tesnya mencakup tes label, barcode dan antrian cetak yang diporting dari FaRaQueen, klaim tepat sekali dari delapan
worker thread dengan koneksi database masing-masing, scan 203 dpi hitam putih untuk setiap barcode di setiap ukuran
stiker (juga dengan satu titik bleed, plus kontrol negatif yang harus gagal), dan tes integrasi dengan library server
dan provider mock dari core.

[examples/station-store](examples/station-store) adalah situs EmDash 1.7 dengan core, provider mock, dan plugin ini:
`scripts/station-e2e.sh` menjalankan stasiun lewat API admin yang asli (19 cek).

## Keluarga Niaga

| Plugin | Fungsi |
|---|---|
| [emdash-niaga-commerce](https://github.com/baguskto/emdash-niaga-commerce) | Toko: produk, varian, stok, keranjang, checkout, pesanan, voucher, admin |
| [emdash-niaga-payment-mayar](https://github.com/baguskto/emdash-niaga-payment-mayar) | Pembayaran: QRIS, virtual account dan e-wallet lewat Mayar |
| [emdash-niaga-shipping-biteship](https://github.com/baguskto/emdash-niaga-shipping-biteship) | Pengiriman: ongkir live, pemesanan kurir, label dan pelacakan lewat Biteship |
| [emdash-niaga-autoprint](https://github.com/baguskto/emdash-niaga-autoprint) | Cetak otomatis label, invoice dan slip kemas ke printer thermal |

## Lisensi

MIT
