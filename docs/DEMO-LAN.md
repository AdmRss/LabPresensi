# Menjalankan APK Demo Jaringan Lokal

APK `LabPresensi-demo-lan.apk` tidak memerlukan Metro, tetapi memerlukan komputer yang menjalankan Firebase Emulator pada jaringan yang sama dengan ponsel. APK ini bukan versi cloud.

## Persiapan sekali

- Node.js, Firebase CLI, dan JDK sudah terpasang.
- `functions/.secret.local` berisi `GEMINI_API_KEY`, `DUITKU_MERCHANT_CODE`, `DUITKU_API_KEY`.
- `functions/.env.local` berisi `P3_PAYMENT_MODE=sandbox` untuk checkout Duitku Sandbox asli. Gunakan `mock` hanya saat menjalankan pengujian otomatis.
- Windows Firewall mengizinkan Node.js menerima koneksi.

## Setiap kali demo

Sambungkan komputer dan ponsel ke jaringan yang sama. Hotspot ponsel sendiri paling aman.

Terminal 1, dari folder `Sprint-1`:

```powershell
npm --prefix functions run build
firebase emulators:start --project demo-labpresensi --only auth,firestore,functions --import "..\LabPresensi-backup\demo-data" --export-on-exit "..\LabPresensi-backup\demo-data"
```

Terminal 2:

```powershell
node scripts/lan-server.cjs
```

Terminal 2 menampilkan alamat IP komputer. Bila berbeda dari `10.137.144.19`, buka aplikasi, pilih **Ubah alamat server** di layar masuk, isi alamat tersebut, lalu **Simpan dan muat ulang**.

Hentikan Terminal 1 dengan Ctrl+C satu kali dan tunggu ekspor data selesai.

## Akun

Akun berasal dari CSV seeder tim. Password mengikuti CSV; password yang lebih pendek dari 6 karakter ditambah angka `1`.

## Presensi GPS

Koordinat lab demo bukan lokasi sebenarnya. Sebelum demo presensi, masuk sebagai Aslab, buka konfigurasi lab, dan isi koordinat lokasi demo serta radius yang wajar.

Untuk mencoba denda, buat sesi yang jam mulainya sudah lewat toleransi:

```powershell
node scripts/seed-emulator.cjs late A
```

Lalu Asprak membuka sesi tersebut dan praktikan melakukan presensi.

## Pembayaran

Checkout memakai Duitku Sandbox, tanpa uang asli. Callback Duitku tidak dapat mencapai jaringan lokal, jadi setelah simulasi bayar gunakan tombol pemeriksaan status pada layar tagihan.

## Batasan mode ini

- Notifikasi push (FCM) tidak aktif.
- Ponsel harus berada di jaringan yang sama dengan komputer, dan komputer harus menyala.
- Emulator tidak memverifikasi token. Penerus jaringan hanya menutup akses admin yang paling mudah. Jangan jalankan di Wi-Fi publik, dan hentikan setelah demo.
- Gemini tier gratis dapat menggunakan isi permintaan untuk meningkatkan layanan. Gunakan alasan izin rekaan saat demo.
