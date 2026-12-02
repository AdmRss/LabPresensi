# LabPresensi P3 di Midtrans Sandbox tanpa Firebase Blaze

Panduan ini menjalankan Firebase Auth, Firestore, dan Functions di laptop dengan proyek sintetis `demo-labpresensi`. Android terhubung ke emulator melalui ADB. Untuk pembayaran Sandbox, Cloudflare Quick Tunnel membawa request webhook ke proxy lokal yang menerima satu rute saja. Semua perintah di bawah memakai Windows CMD.

## 1. Siapkan alat

- Pasang Node.js 22, Java 21 untuk Firebase Emulator, dan Firebase CLI. Pasang Android Studio, Android SDK dan Platform Tools untuk `adb`. Hubungkan HP dengan USB debugging atau buka Android Virtual Device. [Firebase Emulator Suite](https://firebase.google.com/docs/emulator-suite/install_and_configure) · [Expo Android Studio](https://docs.expo.dev/workflow/android-studio-emulator.md) · [Android Debug Bridge](https://developer.android.com/tools/adb)
- Pasang `cloudflared` untuk mode Sandbox. Perintah di bawah memakai Windows Package Manager. Quick Tunnel menyediakan subdomain sementara tanpa akun Cloudflare. [Instalasi Cloudflare Tunnel](https://developers.cloudflare.com/tunnel/downloads/) · [Quick Tunnel](https://developers.cloudflare.com/tunnel/get-started/quick-tunnels/)

```cmd
npm install -g firebase-tools
winget install --id Cloudflare.cloudflared -e
```

Buka CMD baru setelah instalasi agar PATH diperbarui. Dari folder repo, jalankan:

```cmd
node --version
java -version
firebase --version
cloudflared --version
adb version
npm ci
npm --prefix functions ci
```

Jika `adb` belum ada di PATH dan SDK berada di lokasi default, jalankan `set "PATH=%LOCALAPPDATA%\Android\Sdk\platform-tools;%PATH%"` di CMD yang akan dipakai untuk Android.

## 2. Isi konfigurasi lokal

Jika file tujuan belum ada, salin contoh berikut dari root repo.

```cmd
copy /-Y functions\.env.local.example functions\.env.local
copy /-Y functions\.secret.local.example functions\.secret.local
notepad functions\.env.local
notepad functions\.secret.local
```

Di `functions/.env.local`, isi `ATTENDANCE_FINE_AMOUNT_IDR` dengan bilangan bulat positif dalam rupiah sesuai keputusan PM. Jika hanya menguji emulator, gunakan nilai yang ditetapkan untuk data uji. Grace period tetap berasal dari field `lokasiPraktikum.gracePeriodMinutes` lokasi yang ditunjuk `sesi.lokasiId`.

| Mode | `P3_PAYMENT_MODE` | Isi `functions/.secret.local` |
| --- | --- | --- |
| Mock lokal | `mock` | Isi kedua field dengan dua string dummy berbeda. `MIDTRANS_SANDBOX_SERVER_KEY` hanya memenuhi binding emulator dalam mode ini. Pakai `MIDTRANS_SANDBOX_SIGNATURE_SECRET_KEY` dummy untuk menandatangani webhook simulasi. |
| Midtrans Sandbox | `sandbox` | Isi `MIDTRANS_SANDBOX_SERVER_KEY` dan `MIDTRANS_SANDBOX_SIGNATURE_SECRET_KEY` asli dari Midtrans **Sandbox → Settings → Access Keys → Payment**. Server Key perlu akses tulis Snap Checkout dan akses baca Get Status. [Midtrans Access Keys](https://docs.midtrans.com/docs/access-keys) |

Kedua file lokal diabaikan Git. Template hanya berisi nama variabel, nilai kosong untuk kredensial dan nominal, serta mode mock.

## 3. Jalankan emulator

Di CMD pertama, jalankan dari root repo. Gunakan project ID eksplisit agar alias default Firebase di mesin kamu tidak dipakai.

```cmd
npm --prefix functions run build
firebase emulators:start --project demo-labpresensi --only auth,firestore,functions
```

Tunggu Auth di port `19319`, Firestore di `18319`, dan Functions di `15319`. Emulator UI, jika aktif, menampilkan URL lokal di terminal. Gunakan profil dan data uji baru setelah pindah antara mode mock dan Sandbox. Mode baru dibaca saat emulator dimulai ulang.

## 4. Hubungkan Android

Di CMD baru dari root repo, jalankan perintah berikut. Untuk beberapa perangkat, pilih serial dari `adb devices` lalu jalankan `set "ANDROID_SERIAL=SERIAL_PERANGKAT"` terlebih dahulu. Isi variabel Expo di CMD yang sama dengan perintah build atau Metro.

```cmd
adb devices
adb reverse tcp:19319 tcp:19319
adb reverse tcp:18319 tcp:18319
adb reverse tcp:15319 tcp:15319
adb reverse tcp:8081 tcp:8081
adb reverse --list
set "EXPO_NO_DOTENV=1"
set "EXPO_PUBLIC_USE_LOCAL_EMULATORS=1"
set "EXPO_PUBLIC_FIREBASE_PROJECT_ID=demo-labpresensi"
set "EXPO_PUBLIC_ENABLE_NOTIFICATIONS=0"
npx expo run:android --device --no-bundler
npx expo start --dev-client --localhost --port 8081 --clear
```

Jika development build sudah terpasang, cukup jalankan ADB reverse, pengaturan variabel, dan perintah Metro. Buka aplikasi LabPresensi, pilih server lokal di development client jika diminta, dan daftar sebagai Praktikan menggunakan email uji dan NIM 14 digit. Auth, Firestore, dan callable memakai port lokal pada proyek yang sama. Pengaturan di atas menonaktifkan registrasi push perangkat untuk demo sintetis ini. [Expo development build](https://docs.expo.dev/develop/development-builds/use-development-builds/) · [ADB reverse](https://developer.android.com/develop/ui/views/layout/webapps/access-local-server)

## 5. Buka webhook publik dalam mode Sandbox

Di CMD baru dari root repo, jalankan proxy. Fungsi tujuan ditetapkan di kode proxy. Rute publik hanya menerima `POST /midtrans/webhook` dengan JSON.

```cmd
node --env-file=functions/.env.local scripts/p3-webhook-proxy.cjs
```

Di CMD lain, arahkan Quick Tunnel ke **port proxy 15320**.

```cmd
cloudflared tunnel --url http://127.0.0.1:15320
```

Salin hostname `trycloudflare.com` yang dicetak oleh `cloudflared`. URL webhook berbentuk persis seperti berikut, dengan hostname yang kamu dapatkan.

```text
https://HOST-DARI-CLOUDFLARED.trycloudflare.com/midtrans/webhook
```

Di Midtrans **Sandbox → Settings → Payment → Notification URL**, masukkan URL itu pada **Payment Notification URL**. Nama menu pada sebagian dashboard adalah **Settings → Configuration**. Simpan, lalu perbarui URL setiap kali Quick Tunnel memberikan hostname baru. Gunakan port 15320 sebagai target tunnel. Port Auth, Firestore, Functions, dan Emulator UI tetap di loopback. [Pengaturan notifikasi Midtrans](https://docs.midtrans.com/docs/payment-settings) · [Panduan webhook](https://docs.midtrans.com/docs/https-notification-webhooks)

Untuk memeriksa routing lokal, jalankan dari CMD. Respons yang diharapkan berturut-turut adalah `404`, `405`, dan `403`.

```cmd
curl.exe -i http://127.0.0.1:15320/
curl.exe -i http://127.0.0.1:15320/midtrans/webhook
curl.exe -i -X POST -H "Content-Type: application/json" -d "{}" http://127.0.0.1:15320/midtrans/webhook
```

## 6. Uji dari Tagihan sampai Lunas

1. Di **Emulator UI → Authentication**, salin UID akun Praktikan uji. Untuk skenario yang dapat diulang tanpa menyiapkan jadwal dan geofence, jalankan perintah berikut dengan UID itu dan toleransi uji yang dipilih. Skrip membuat satu lokasi, satu sesi sintetis, dan satu catatan presensi terlambat di Firestore Emulator. Simpan ID tagihan yang dicetak.

   ```cmd
   node --env-file=functions/.env.local scripts/p3-demo-payment.cjs seed PRAKTIKAN_UID GRACE_MINUTES
   ```

2. Di Android, buka **Praktikum → Tagihan → Lihat rincian tagihan → Bayar melalui Midtrans Sandbox**. Catat nominal tagihan dan pastikan status awal **Menunggu pembayaran**. Akun Praktikan uji lain seharusnya mendapat daftar kosong.
3. Dalam mode `sandbox`, selesaikan pembayaran dengan metode uji resmi di halaman checkout Midtrans, lalu kembali ke aplikasi. Cocokkan order dan nominal di dashboard Midtrans dan Emulator UI. Setelah webhook terverifikasi, rincian dan riwayat akan menampilkan **Lunas**. Di Firestore Emulator, periksa `tagihanDenda/{presensiId}.statusPembayaran` dan `transaksiPembayaran/{orderId}.status`. Keduanya harus bernilai `success`. [Uji pembayaran Midtrans](https://docs.midtrans.com/docs/testing-payments-on-sandbox)
4. Dalam mode `mock`, tombol Bayar menampilkan **Order simulasi**. Salin ID tersebut dan jalankan perintah berikut dua kali untuk menguji webhook lokal dan pemrosesan ulang. Gunakan emulator dari bagian 3. Mode ini tidak memerlukan tunnel.

   ```cmd
   node --env-file=functions/.env.local --env-file=functions/.secret.local scripts/p3-demo-payment.cjs settle MOCK_ORDER_ID
   ```

## Pemecahan masalah

| Gejala | Pemeriksaan |
| --- | --- |
| Android gagal login atau membaca tagihan | Cek `adb reverse --list`, jalankan ulang Metro dengan variabel lokal, dan pastikan ketiga emulator berjalan untuk `demo-labpresensi`. Jika berganti perangkat atau mencabut USB, buat ulang reverse port. |
| Presensi uji tidak menghasilkan tagihan | Pastikan nominal positif, `sesi.lokasiId` menunjuk lokasi dengan grace period yang valid, dan log Functions menunjukkan trigger `assessNewAttendance`. Perbaiki konfigurasi sebelum membuat presensi uji baru. |
| Checkout mengembalikan error | Cocokkan mode, API key Sandbox, izin Snap Checkout serta Get Status, dan nominal sesuai metode pembayaran yang diuji. Mulai emulator dengan data baru setelah berganti mode. |
| Webhook `403` | Periksa Signature Secret Key Sandbox, nominal dan order, serta pastikan order berasal dari mode yang sedang aktif. |
| Webhook `503` atau status masih pending | Periksa log Functions, port 15319, akses ke Get Status API, serta riwayat notifikasi Midtrans. Pastikan tunnel masih aktif dan URL di dashboard sama dengan hostname terbaru. |
| Quick Tunnel gagal dimulai | Periksa apakah ada `config.yaml` di folder `%USERPROFILE%\.cloudflared`. Dokumentasi Quick Tunnel menjelaskan konflik dengan konfigurasi lokal dan cara memisahkannya. [Quick Tunnel](https://developers.cloudflare.com/tunnel/get-started/quick-tunnels/) |
| Hostname tunnel belum resolve | Tunggu DNS tersedia, cek hostname dengan `nslookup HOST-DARI-CLOUDFLARED.trycloudflare.com`, lalu uji URL dengan `curl.exe -i`. Jika nama tetap gagal, coba dari koneksi lain dan perbarui URL dashboard jika tunnel dimulai ulang. |

Setelah demo, hentikan `cloudflared`, proxy, dan emulator dengan Ctrl+C di terminal masing-masing. Penanganan izin yang disetujui setelah order checkout dibuka atau pembayaran berhasil masih mengikuti keputusan PM.
