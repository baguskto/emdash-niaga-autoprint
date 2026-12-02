# Cetak label, slip kemas, invoice dan packing list

Panduan singkat untuk komputer packing. Versi lengkap dalam bahasa Inggris: [PRINTING.md](PRINTING.md). Langkah per
sistem: [macOS](printers/macos.md), [Windows](printers/windows.md), [Linux (CUPS)](printers/linux.md).

**Yang perlu diketahui dulu:** browser biasa (Chrome, Edge, Safari, Firefox) **selalu** menampilkan dialog cetak untuk
setiap cetakan dan menunggu Anda klik Cetak. Tidak ada pengaturan halaman web yang bisa melewatinya. Stiker keluar
tanpa klik hanya dengan:

1. **Chrome atau Edge dengan `--kiosk-printing`** (gratis, disarankan): browser menekan Cetak sendiri, ke printer
   default, dengan pengaturan cetak terakhir.
2. **Agen cetak** seperti PrintNode (berbayar): mencetak tanpa halaman terbuka. Di versi ini masih stub dan mati secara
   bawaan.

## Yang dicetak

| Dokumen | Ukuran | Isi |
| --- | --- | --- |
| Label pengiriman | 100 x 150 mm, 4 x 6 inci, A6 (rol thermal); 4 per lembar A4 atau US letter (printer kantor) | Dua zona: zona kurir (kurir, layanan, kode sortir atau berat, NON COD, barcode dan QR resi, penerima, kode pos, pengirim) dan zona pengemas di bawah garis putus-putus (no. pesanan dengan barcode, checklist barang dengan varian, catatan pembeli, QR lacak, waktu cetak). Tanpa harga |
| Slip kemas | Sama dengan label | Untuk pesanan lunas yang belum punya resi: tertulis besar **BELUM ADA RESI**. Bukan label kurir |
| Invoice | A5 (bawaan), A6, A4, US letter | Penjual, pembeli, barang dan harga, ongkir, potongan, total, metode bayar |
| Packing list | A4, US letter | Daftar ambil barang per SKU dari semua pesanan terpilih |
| Stiker uji | 100 x 150 mm, 4 x 6 inci, A6 | Bingkai, penggaris 50 mm, satu barcode dan satu QR |

**Cetak ulang:** setiap cetakan dicatat. Label yang sudah pernah dicetak keluar dengan tanda hitam **CETAK ULANG ke-2**
(ke-3, dan seterusnya), supaya stiker lama dan baru tidak tertempel di dua paket.

## Printer thermal

Kertas 100 x 150 mm (atau 4 x 6 inci sesuai rol), portrait, media label dengan gap, kalibrasi sensor gap setiap ganti
rol, darkness tengah ke atas (misalnya 10 sampai 12 dari 15), kecepatan pelan sampai sedang, dithering mati, skala
100%. Setelah itu cetak stiker uji: bingkai harus utuh di empat sisi, garis 50 mm harus tepat 50 mm, barcode dan QR
harus bisa discan HP.

## Stasiun cetak otomatis

Buka Niaga > Auto-print di komputer packing (lewat shortcut kiosk).

- **Yang dicetak:** label setiap pesanan yang kurirnya dipesan setelah stasiun mulai, begitu resinya terbit. Opsional:
  slip kemas saat pesanan baru dibayar.
- **Tidak pernah dua kali:** setiap dokumen diklaim di server sebelum dicetak. Kalau halaman ini terbuka di dua
  komputer, tiap dokumen hanya keluar di salah satunya. Label yang sudah dicetak manual tidak dicetak otomatis.
- **Antrian dan riwayat:** riwayat 30 terakhir dari semua stasiun, dengan tombol Cetak ulang. *Belum ada konfirmasi*
  berarti halaman tertutup di tengah cetak: cek apakah stikernya keluar sebelum mencetak ulang.
- **Jeda:** menghentikan cetak (misalnya saat ganti rol). Yang masuk selama jeda tercetak setelah Lanjutkan.
- **Mulai dari sekarang:** label yang dipesan sebelum stasiun mulai tidak dicetak sendiri; halaman menawarkan link untuk
  mencetaknya manual.
- **Uji cetak:** kalau dialog cetak muncul, kiosk printing belum aktif.
- Biarkan jendela stasiun di depan dan komputer tidak tidur.

## Kalau ada masalah

| Gejala | Yang dicoba |
| --- | --- |
| Stiker terpotong di tepi | Ukuran kertas 100 x 150 mm dan margin Tidak ada, di dialog dan di driver |
| Isi stiker mengecil | Skala 100%, jangan Fit to page |
| Stiker kosong ikut keluar | Kalibrasi ulang sensor gap |
| Barcode pudar | Naikkan darkness, bersihkan head dengan alkohol, ganti rol |
| Dialog cetak tetap muncul | Buka lewat shortcut kiosk, bukan jendela browser biasa |
| Tidak ada yang tercetak, status Aktif | Lihat Antrian: kurir belum dipesan, resi belum terbit, atau label sudah pernah dicetak |
