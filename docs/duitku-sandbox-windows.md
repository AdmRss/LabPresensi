# LabPresensi di emulator lokal dengan Duitku Sandbox (Windows CMD)

Auth, Firestore, dan Functions berjalan di laptop dengan proyek sintetis `demo-labpresensi`. Proyek Firebase asli tidak disentuh.

## 1. Konfigurasi lokal

`functions/.env.local` (salin dari `.env.local.example`):

```
P3_PAYMENT_MODE=sandbox
ATTENDANCE_FINE_AMOUNT_IDR=5000
DUITKU_CALLBACK_URL=https://example.com/duitku/callback
```

`functions/.secret.local` (diabaikan Git, jangan dibagikan):

```
DUITKU_MERCHANT_CODE=...
DUITKU_API_KEY=...
```

`P3_PAYMENT_MODE=mock` mensimulasikan pembayaran tanpa menghubungi Duitku.

## 2. Jalankan

Tutup emulator lain yang memakai port 19319, 18319, atau 15319.

CMD pertama:

```cmd
npm --prefix functions run build
firebase emulators:start --project demo-labpresensi --only auth,firestore,functions
```

CMD kedua, setelah emulator siap. Data emulator hilang saat dihentikan, jadi ulangi `seed` setiap kali mulai.

```cmd
node scripts/seed-emulator.cjs seed "C:\path\seeder_labpresensi.csv"
node scripts/seed-emulator.cjs verify "C:\path\seeder_labpresensi.csv"
adb reverse tcp:19319 tcp:19319
adb reverse tcp:18319 tcp:18319
adb reverse tcp:15319 tcp:15319
adb reverse tcp:8081 tcp:8081
set "EXPO_NO_DOTENV=1"
set "EXPO_PUBLIC_USE_LOCAL_EMULATORS=1"
set "EXPO_PUBLIC_FIREBASE_PROJECT_ID=demo-labpresensi"
set "EXPO_PUBLIC_ENABLE_NOTIFICATIONS=0"
npx expo start --dev-client --localhost --port 8081 --clear
```

Jangan commit file CSV: isinya nama, NIM, dan password.

## 3. Uji keterlambatan

1. Buat sesi yang jam mulainya sudah lewat toleransi: `node scripts/seed-emulator.cjs late B` (tanpa huruf kelas: satu sesi untuk tiap kelas A sampai E). Perintah `seed` tidak membuat sesi. Sesi berlaku sekitar 100 menit.
2. Atur lokasi emulator: latitude `-7.0505`, longitude `110.4403` (Extended controls → Location).
3. Masuk sebagai Asprak kelas tersebut (IF-B: `nawaal@gmail.com`), buka sesi, lalu keluar.
4. Masuk sebagai Praktikan IF-B, buka detail sesi → **Buka halaman presensi** → **Periksa lokasi** → **Simpan presensi**.
5. Buka **Praktikum → Tagihan**. Denda berstatus **Menunggu pembayaran**.

## 4. Uji pembayaran

1. Tekan **Bayar melalui Duitku Sandbox**, pilih metode, lalu selesaikan memakai simulator pembayaran Sandbox Duitku.
2. Kembali ke aplikasi dan tekan **Cek status pembayaran**. Status menjadi **Lunas**.

Callback Duitku tidak dapat menjangkau emulator tanpa alamat publik, sehingga tombol cek status meminta backend bertanya langsung ke Duitku.

## 5. Opsional: uji callback

```cmd
node --env-file=functions/.env.local scripts/p3-webhook-proxy.cjs
cloudflared tunnel --url http://127.0.0.1:15320
```

Isi `DUITKU_CALLBACK_URL=https://HOST.trycloudflare.com/duitku/callback`, lalu mulai ulang emulator dan buat checkout baru. Proxy hanya meneruskan `POST /duitku/callback` berformat `application/x-www-form-urlencoded`.

## 6. Provisioning, migrasi, dan pengujian

Hanya berjalan pada emulator lokal.

```cmd
node scripts/provision.cjs mata-kuliah "Nama Mata Kuliah"
node scripts/provision.cjs akun email@contoh.test "Nama" asprak --password=KATA_SANDI
node scripts/provision.cjs lingkup aslab1@gmail.com "PBP"
node scripts/provision.cjs daftar

node scripts/migrate-roles.cjs
node scripts/migrate-roles.cjs --apply
```

`migrate-roles` tanpa `--apply` hanya melaporkan.

Pengujian (emulator harus berjalan, Functions sudah di-build, `P3_PAYMENT_MODE=mock`):

```cmd
node --test scripts/test-unit.cjs

set "FIRESTORE_EMULATOR_HOST=127.0.0.1:18319"
set "FIREBASE_AUTH_EMULATOR_HOST=127.0.0.1:19319"
set "FUNCTIONS_EMULATOR_PORT=15319"
set "DUITKU_MERCHANT_CODE=..."
set "DUITKU_API_KEY=..."
node scripts/test-sprint2.cjs
node scripts/test-final.cjs
```

Isi dua variabel Duitku dengan nilai yang sama seperti `functions/.secret.local`. Uji pembayaran dan notifikasi di `functions/src/**/__tests__` meninggalkan dokumen fixture yang tidak lengkap, jadi jangan jalankan pada data demo yang ingin dipertahankan.

## Catatan

- Duitku tidak menyediakan pembatalan invoice pada pustaka resminya. Jika izin diterima saat checkout masih terbuka, tagihan dibebaskan. Pembayaran susulan ditandai untuk tinjauan manual.
- Di emulator, email yang dikirim ke Duitku diganti alamat `@example.com`.
- Kode hanya memanggil endpoint Sandbox. Pemakaian produksi memerlukan perubahan endpoint dan deployment terpisah.
