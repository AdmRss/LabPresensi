# LabPresensi: Laporan Akhir Integrasi dan Stabilisasi

3 Desember 2026 · branch `fix/s4-major-fixes` · HEAD `043e23d` beserta perubahan lokal yang **belum di-commit**.

**Verdict: `PARTIALLY_IMPLEMENTED`.** Alur utama tiga peran berjalan pada emulator lokal. Dua ketentuan wajib belum terpenuhi penuh: API model AI dari pengajar tidak tersedia, dan sesi yang sudah dibuat tidak dapat dihapus oleh Asprak. Duitku Sandbox asli dan penerimaan push di perangkat belum diverifikasi. Rincian ada di bagian 25 dan 30.

Cara membaca bukti:

| Kode | Jenis bukti |
|---|---|
| U | Uji unit, `scripts/test-unit.cjs` |
| S*n* | Skenario ke-*n* integrasi `scripts/test-sprint2.cjs` pada emulator Auth, Firestore, Functions |
| F*n* | Skenario ke-*n* integrasi `scripts/test-final.cjs` pada emulator yang sama |
| B | Uji backend pembayaran dan notifikasi di `functions/src/**/__tests__` |
| C | Uji klien notifikasi |
| R | Dijalankan pada emulator Android dengan emulator Firebase lokal |
| K | Hanya pembacaan kode |

Tidak ada pengujian pada proyek Firebase asli, perangkat fisik, iOS, atau layanan Duitku dan Gemini yang sesungguhnya.

---

## 1. Ringkasan keputusan D1–D6

| Keputusan | Isi | Penerapan | Bukti |
|---|---|---|---|
| D1 | Hanya `aslab`, `asprak`, `praktikan` | Tipe, UI, Rules, Functions, seeder. Migrasi idempoten dengan mode simulasi | S1, S2, F14 |
| D2 | Tanpa Admin; Aslab mengelola dalam lingkupnya | Lingkup, katalog, dan akun staf awal lewat `scripts/provision.cjs` | S13, S14, F5, R |
| D3 | Registrasi mandiri; penempatan oleh Aslab | Tanpa pemilihan kelas atau peran, tanpa kata sandi sementara, tanpa akun dari CSV | F1–F4, F6, R |
| D4 | Hanya Aslab yang membuat dan mengelola kelas | Tulisan `kelas` ditolak Rules; lewat callable `manageClass` | S3, S14, F9 |
| D5 | Asprak memantau dan memutuskan izin, tanpa koreksi manual | Tidak ada aksi ubah status atau waktu, presensi atas nama, abaikan GPS, hapus denda, atau tandai lunas | S7, S8, B, R |
| D6 | Dashboard keuangan berdasarkan waktu yang jelas | Terbit menurut `createdAt`, diterima menurut `paidAt` terverifikasi, belum dibayar sebagai posisi saat ini; WIB | U, F12, R |

## 2. Arsitektur

- **Klien:** Expo SDK 58, React Native 0.88, Expo Router. Layar ada di `src/features`, navigasi per peran di `src/navigation`.
- **Data:** Cloud Firestore dengan listener real-time. Autentikasi memakai Firebase Auth.
- **Server:** Cloud Functions v2 untuk semua tulisan yang berdampak lintas dokumen.
- **Pembayaran:** klien → Functions → Duitku Sandbox; status hanya berubah dari jawaban gateway.
- **AI:** dijalankan backend. Bawaan `AI_PROVIDER=local`; `gemini` opsional.

| Function | Tugas |
|---|---|
| `submitAttendance` | Memeriksa sesi, keanggotaan, izin, dan GPS, lalu mencatat presensi |
| `manageDistribution` | Tambah, pindah, keluarkan praktikan; tugaskan dan pindahkan Asprak |
| `manageClass` | Buat, ubah, arsipkan kelas; arsipkan lab |
| `enrollPraktikan`, `setAcademicClass` | Penambahan banyak peserta dan kelas akademik |
| `getAslabDashboard` | Ringkasan kegiatan dan keuangan dalam lingkup Aslab |
| `decidePermission` | Keputusan izin beserta pembebasan tagihan dalam satu transaksi |
| `analyzeNewPermission` | Analisis alasan izin |
| `projectSessionActivity` | Ringkasan jadwal lab untuk Peta, tanpa data peserta |
| `assessNewAttendance` | Menilai keterlambatan dan membuat tagihan |
| `createPaymentTransaction`, `checkPaymentStatus`, `duitkuWebhook`, `cancelWaivedCheckout` | Pembayaran |
| `notifySessionUpdated`, `notifyPermissionUpdated`, `notifyFineCreated`, `notifyPaymentUpdated`, `registerNotificationToken`, `revokeNotificationToken` | Notifikasi |

## 3. Matriks hak akses

| Kemampuan | Aslab | Asprak | Praktikan | Ditegakkan oleh |
|---|---|---|---|---|
| Daftar mandiri | Tidak | Tidak | Ya | Rules |
| Penyelenggaraan, lab, radius, toleransi | Lingkupnya | Baca lab | Baca lab | Rules |
| Kelas, peserta, penugasan Asprak | Lingkupnya | Baca penugasannya | Baca kelas sendiri | Functions; Rules menolak tulisan |
| Katalog mata kuliah, lingkup Aslab | Baca | Tidak | Tidak | Rules; ditulis skrip |
| Buat, ubah, buka, tutup sesi | Tidak | Penugasannya | Tidak | Rules |
| Melakukan presensi | Tidak | Tidak | Diri sendiri | Function; Rules menolak tulisan |
| Membaca presensi | Lewat dashboard | Sesinya | Miliknya | Rules |
| Mengajukan izin | Tidak | Tidak | Diri sendiri, sebelum jam mulai | Rules |
| Memutuskan izin | Tidak | Sesinya | Tidak | Function |
| Hasil analisis AI | Tidak | Sesinya | Tidak | Rules |
| Tagihan dan transaksi | Lewat dashboard | Tidak | Miliknya, hanya baca | Rules |
| Status pembayaran | Tidak | Tidak | Tidak | Backend saja |
| Dashboard Aslab | Lingkupnya | Tidak | Tidak | Function |
| Peta dan aktivitas lab | Ya | Ya | Ya | Rules (`aktivitasLab`) |
| Mengubah peran sendiri | Tidak | Tidak | Tidak | Rules |

Keterbatasan yang diketahui: setiap Aslab dapat membaca seluruh profil praktikan dan Asprak (diperlukan untuk memilih akun terdaftar) dan menetapkan kelas akademik praktikan mana pun selama ia memiliki lingkup. Asprak dapat mengambil satu profil praktikan bila mengetahui UID-nya. Pengguna yang sudah masuk dapat memeriksa apakah sebuah NIM sudah diklaim.

## 4. Struktur identitas dan data

| Koleksi | Isi pokok |
|---|---|
| `users/{uid}` | `nama`, `email`, `role`, `nim`, `kelasAkademik` (opsional, A–E) |
| `nim/{nim}` | Klaim unik NIM → UID |
| `lingkupAslab/{uid}` | Daftar mata kuliah tanggung jawab |
| `mataKuliah`, `penyelenggaraan` | Katalog; periode, status aktif, `pemetaanKelas` |
| `kelas` | `praktikum`, `lokasiId`, `asistenId`, `pesertaUids`, `archived` |
| `lokasiPraktikum` | Nama, koordinat, `radiusMeters`, `gracePeriodMinutes` |
| `sesi`, `pesertaSesi` | Jadwal dan status; salinan peserta per sesi |
| `presensi`, `izin`, `analisisIzin` | Kehadiran, pengajuan izin, hasil AI |
| `tagihanDenda`, `transaksiPembayaran` | ID tagihan sama dengan ID presensi |
| `aktivitasLab` | Jadwal ringkas untuk Peta |

Kelas akademik (data institusi pada profil) dipisahkan dari kelas praktikum (kelompok dalam satu mata kuliah). Satu praktikan hanya berada pada satu kelas per mata kuliah.

## 5. Alur registrasi

1. Isian: nama, NIM (14 angka), email, kata sandi (minimal 6), konfirmasi. Tidak ada pilihan kelas, mata kuliah, lab, atau peran.
2. Akun Auth dibuat, lalu profil `praktikan` dan klaim NIM ditulis dalam satu batch.
3. NIM yang sudah dipakai: akun Auth yang baru dibuat dihapus, formulir tetap terisi, dan pesan tampil. Dua pendaftaran bersamaan menghasilkan satu akun (F1).
4. Bila akun Auth tersisa tanpa profil (misalnya aplikasi tertutup), layar "Lengkapi profil" muncul saat masuk.
5. Praktikan yang belum ditempatkan melihat: "Belum ada praktikum yang terdaftar." dan "Jadwal dan kegiatan praktikum akan muncul setelah kamu didaftarkan oleh Asisten Laboratorium."

Bukti: U, F1–F4, R (konfirmasi berbeda, NIM ganda, pendaftaran baru, tampilan belum terdaftar).

## 6. Seeder dan kelas A–E

`scripts/seed-emulator.cjs` hanya berjalan pada emulator.

- `seed [file.csv]`: akun, dua mata kuliah, dua lab, kelas IF-A sampai IF-E, penyelenggaraan, dan pemetaan.
- PBP (IF-A, B, C) untuk `aslab1`; Basis Data (IF-D, E) untuk `aslab2`; Aslab ketiga tanpa lingkup.
- Tanpa CSV: akun sintetis `@demo.test`. Opsi: `--asprak`, `--praktikan`, `--belum-diplot` (per kelas akademik), `--tanpa-kelas`.
- Selalu menambah praktikan yang belum ditempatkan untuk mencoba penambahan satuan dan impor.
- Idempoten: data yang ada tidak ditimpa, kata sandi lama tidak diganti, tidak ada penghapusan.
- `verify` mencoba masuk dengan semua akun dan membaca profilnya melalui Rules.
- `late [A..E]` membuat sesi yang jam mulainya sudah lewat toleransi.

Hasil pada CSV tim: 236 akun diproses (15 di antaranya belum ditempatkan), 0 konflik, `verify` 236/236. IF-A sampai IF-D masing-masing 40 praktikan, IF-E 38, sebelum uji manual. Kata sandi CSV yang kurang dari 6 karakter ditambah angka `1` karena batas Firebase. File CSV berisi data pribadi dan tidak disimpan di repo.

## 7. Format CSV

| Jenis | Kolom | Wajib |
|---|---|---|
| Peserta | `nim,nama,kelas` | `nim`, `kelas` (A–E) |
| Asprak | `email,kelas,lab` | `email`, `kelas` (nama kelas praktikum) |
| Lab | `nama,praktikum,latitude,longitude,radiusMeters,gracePeriodMinutes` | `nama`, `praktikum` |

Baris pertama berisi nama kolom; urutan bebas dan beberapa nama alternatif diterima. Pemisah koma atau titik koma, tanda kutip, baris dalam kutip, dan BOM ditangani. NIM diperlakukan sebagai teks. Batas file 1 MB. Tiap jenis memiliki tombol unduh template. Isi CSV juga dapat ditempel.

## 8. Single insert dan bulk insert

Tiga jalur dipisah: **Peserta**, **Asprak**, **Lab**.

- **Satu peserta:** pilih kelas, cari NIM atau nama, periksa data, konfirmasi. Pesan khusus untuk akun tidak ditemukan, sudah di kelas ini, atau sudah di kelas lain.
- **Satu Asprak:** pilih akun `asprak` yang sudah ada, kelas, dan lab.
- **Satu lab:** formulir nama, koordinat, radius, toleransi.
- **Bulk:** unggah → validasi per baris → pratinjau → terima, tolak, atau perbaiki → ringkasan → konfirmasi → hasil.

Status baris: Siap, Perlu persetujuan, Bermasalah, Belum terdaftar, Sudah terdaftar, Ditolak. Baris "Perlu persetujuan" tidak disimpan sebelum diterima. Impor tidak membuat akun, tidak mengubah nama atau peran, dan aman diulang (F6, F9).

- **Keluarkan dari kelas:** menghapus keanggotaan saja. Akun, presensi, izin, dan tagihan tetap ada. Ditolak selama sesi kelas masih dibuka (S15, S17, R).

Penambahan banyak dikirim per 200 data dan dilaporkan per baris (F7). Impor lab melewati baris bermasalah, menahan baris yang belum lengkap sampai disetujui, dan tidak menggandakan saat diulang (U, F5).

## 9. Pemetaan kelas

- Pemetaan kelas akademik A–E ke kelas praktikum disimpan di `penyelenggaraan.pemetaanKelas`.
- Pada pratinjau impor, pemetaan dapat diubah dan disimpan; tiap baris dapat diarahkan ke kelas lain.
- Kelas akademik pada akun hanya diubah bila Aslab menyalakan "Perbarui kelas akademik sesuai file".
- Mengarsipkan kelas menghapusnya dari pemetaan (F13).

## 10. Pemilihan dari data Firebase dan "Pilih semua"

Aslab menyaring akun terdaftar menurut nama atau NIM, kelas akademik, dan status pada praktikum. "Pilih semua hasil saringan (n)" hanya menandai hasil yang sedang tampil. Jumlah pilihan di luar saringan ditunjukkan. Konfirmasi menampilkan daftar nama dan melewati yang sudah terdaftar. Bukti: U, R (saring kelas akademik C, pilih dua, tambahkan ke IF-C).

## 11. Penugasan Asprak

- Hanya akun berperan `asprak` yang sudah ada. Akun baru dibuat lewat provisioning.
- Menugaskan ke kelas yang sudah dipegang Asprak lain memerlukan persetujuan baris (CSV).
- Pemindahan antarkelas pada mata kuliah yang sama; bila tujuan sudah punya Asprak, keduanya bertukar.
- Sesi mendatang, izin, dan reservasi jadwal diserahterimakan. Bentrok jadwal menolak seluruh perubahan.
- Sesi selesai tetap pada petugas lama. Waktu dan lab jadwal tidak diubah.

Bukti: S18, S19, F9. Tampilan penugasan dan pemindahan Asprak belum dicoba di perangkat.

## 12. Integrasi lintas peran

| Alur | Isi | Bukti |
|---|---|---|
| A | Registrasi → belum terdaftar → ditambahkan Aslab → jadwal muncul | F4, F6, R |
| B | Distribusi CSV | F6, R |
| C | Saring → pilih semua | U, R |
| D | Penugasan Asprak | S18, F9 |
| E | Sesi → presensi → rekap → tutup → progres di dashboard | S3–S8, F12, R. Notifikasi: B, C |
| F | Izin → AI → keputusan → status praktikan | S6, F11, R. Notifikasi: B, C |
| G | Terlambat → satu tagihan → bayar → verifikasi → riwayat → keuangan | S10–S12, B, F12, R dengan **pembayaran simulasi** |
| H | Peta | U, F10, R |
| I | Pemindahan menjaga riwayat | S16, S18, R |

## 13. Sesi dan presensi

- Asprak membuat, mengubah (sebelum jam mulai), membuka, dan menutup sesi. Durasi sesi dua jam. Sesi tidak terbuka otomatis.
- Presensi dilakukan di halaman khusus (`/presensi/[sesiId]`). Backend memeriksa akurasi GPS maksimal 30 m, umur sampel maksimal 60 detik, jarak terhadap radius lab, keanggotaan, izin, dan duplikat. Waktu memakai server.

| Keadaan | Status yang tampil |
|---|---|
| Sesi belum dibuka | Belum dibuka |
| Dibuka, belum presensi | Belum hadir |
| Presensi sampai akhir toleransi | Tepat waktu |
| Presensi sesudahnya | Terlambat |
| Izin diterima | Tidak hadir dengan izin |
| Ditutup tanpa presensi | Tidak hadir |

Sesaat sebelum penilaian backend selesai, status tampil "Hadir". Asprak mendapat rekap real-time dengan hitungan, pencarian, dan filter. Bukti: U, S6–S9, R.

## 14. Izin dan AI

- Izin diajukan sebelum jam mulai, alasan 10–500 karakter.
- Analisis dibuat backend setelah dokumen tersimpan, disimpan di `analisisIzin`, hanya dibaca Asprak terkait.
- Kegagalan AI tidak menghambat pengajuan atau keputusan. AI tidak pernah memutuskan.
- Keputusan dan pembebasan tagihan dalam satu transaksi. Bila tagihan sudah lunas, statusnya tetap lunas dan ditandai untuk tinjauan manual.

| Penyedia | Sentimen (Sprint 4) | Kategori (Sprint 2) | Keadaan |
|---|---|---|---|
| `local` (bawaan) | Ya, model sentimen di `functions/ai` | Tidak tersedia; tidak dikarang | Teruji (U, F11, R) |
| `gemini` | Ya | Ya | Logika dan fallback diuji dengan pengganti (U). **Panggilan asli belum diverifikasi** |

API model AI dari pengajar tidak pernah diterima formatnya. Model lokal dan Gemini bukan pengganti yang sudah disetujui pengampu.

## 15. Denda dan Duitku

- Nominal tetap dari `ATTENDANCE_FINE_AMOUNT_IDR`; toleransi per lab. Satu presensi terlambat menghasilkan paling banyak satu tagihan.
- Pembayaran tidak mengubah status kehadiran. Izin diterima membebaskan denda.
- Checkout dibuat backend (`createInvoice`, Sandbox). Callback diverifikasi tanda tangannya, lalu status dikonfirmasi ulang ke gateway. "Cek status pembayaran" menempuh verifikasi yang sama.
- Duitku tidak menyediakan pembatalan invoice. Pembayaran susulan atas tagihan yang dibebaskan ditandai untuk tinjauan manual.
- `P3_PAYMENT_MODE=mock` mensimulasikan gateway tanpa jaringan.

Bukti: B, S10–S12, R (mode mock). **Transaksi dan callback Duitku Sandbox asli belum diverifikasi.** Panduan: [duitku-sandbox-windows.md](duitku-sandbox-windows.md).

## 16. Dashboard Aslab

Filter hari, minggu (Senin–Minggu), dan bulan menurut WIB, terbatas pada lingkup Aslab.

| Bagian | Isi |
|---|---|
| Sedang berlangsung | Sesi dibuka beserta hadir, terlambat, izin, belum hadir |
| Kegiatan | Jumlah lab, sesi terjadwal dan selesai pada periode, izin menunggu, kelas, Asprak, praktikan |
| Status laboratorium | Tiap lab: koordinat, radius, toleransi, sesi berlangsung, jadwal berikutnya |
| Jadwal pada periode | Sesi berlangsung dan akan datang |
| Riwayat kegiatan | Sesi selesai atau tidak dibuka, dengan rekap |
| Keuangan | Diterbitkan, diterima, belum dibayar; peringatan tinjauan manual dan pembayaran ganda |
| Riwayat keuangan | Tagihan terbit dan pembayaran terverifikasi: nama, kelas, waktu, nominal, status |

Transaksi simulasi ikut dihitung sebagai diterima dan diberi label. Daftar dibatasi 50 jadwal, 30 riwayat kegiatan, dan 50 catatan keuangan. Bukti: U, F12, R.

## 17. Bug yang ditemukan

| ID | Sumber | Bug | Akar masalah | Dampak |
|---|---|---|---|---|
| B01 | Review | Presensi tercatat tanpa pemeriksaan lokasi | Klien menulis langsung, Rules mengizinkan tanpa GPS | Kehadiran dan denda keliru |
| B02 | Review | Sesi baru terbuka otomatis menurut jam | Status dihitung dari waktu rencana | Asprak kehilangan kendali |
| B03 | Review | Izin diterima masih tampil hadir atau menyisakan tagihan | Keputusan hanya mengubah dokumen izin | Data bertentangan |
| B04 | Review | Asprak mengubah peserta; rekap lama berubah saat pemindahan | Wewenang terlalu luas; rekap memakai daftar kelas saat ini | Riwayat hilang |
| B05 | Review | Edit lab oleh Admin menghapus toleransi | `setDoc` mengganti seluruh dokumen | Denda tidak dinilai |
| B06 | Audit | NIM dapat diganti atau didaftarkan ganda | Tidak ada indeks unik | Salah orang saat distribusi |
| B07 | Audit | Hasil AI dibuat di perangkat praktikan dan terbaca olehnya | Analisis di klien | Dapat dipalsukan |
| B08 | Audit | Profil dan sesi terbaca di luar kewenangan | Rules baca terlalu luas | Kebocoran data pribadi |
| B09 | Review | Skrip regresi gagal sebelum skenario berjalan | Pemuat modul tidak menangani impor JSON | Tidak ada regresi |
| B10 | Audit | Log emulator belum diabaikan Git | `.gitignore` | Berisiko ter-commit |
| B11 | Runtime | Praktikan tidak melihat tagihannya | Pemeriksaan peran lama `PRAKTIKAN` | Pembayaran tidak dapat dilakukan |
| B12 | Kode | Skrip demo pembayaran menolak semua akun | Pemeriksaan peran lama | Skrip tidak berfungsi |
| B13 | Runtime | Registrasi dengan NIM ganda mengosongkan layar tanpa pesan | `AuthContext` melepas layar daftar saat memuat profil | Pengguna tidak tahu penyebabnya |
| B14 | Runtime | Kamera Peta berhenti di titik cadangan | Posisi awal dipasang sebelum data datang | Marker lab di luar layar |
| B15 | Runtime | Nama file impor tampil sebagai ID (`msf:37`) | Penyedia file Android hanya memberi ID | Membingungkan |
| B16 | Runtime | Pratinjau impor tanpa tombol tutup | Footer tidak lengkap | Sulit keluar |
| B17 | Runtime | Istilah "password" dan "kata sandi" bercampur | Pesan validasi | Tidak konsisten |
| B18 | Review akhir | Praktikan tidak dapat dikeluarkan dari kelas | Aksi lama milik Asprak dihapus tanpa pengganti | Salah penempatan tidak dapat dibatalkan |
| B19 | Regresi | Satu profil tanpa `nama` menjatuhkan daftar pengguna Aslab | Pengurutan menganggap `nama` selalu ada | Layar Kelola crash |
| B20 | Runtime | Satu dokumen lab tanpa `nama` menjatuhkan daftar lab | Sama | Aplikasi menampilkan error penuh |
| B21 | Review akhir | Dashboard tidak memuat jumlah lab, status tiap lab, jadwal mendatang, riwayat kegiatan, dan riwayat keuangan | Hanya ringkasan angka | Sprint 4 bagian 2 belum terpenuhi |

B19 dan B20 muncul karena uji backend meninggalkan dokumen fixture tidak lengkap pada emulator bersama.

## 18. Perbaikan

| ID | Perbaikan | Uji | Regresi |
|---|---|---|---|
| B01 | Presensi hanya lewat `submitAttendance` | S7, S8, R | Lulus |
| B02 | Buka dan tutup manual oleh Asprak | S4–S6, R | Lulus |
| B03 | `decidePermission` transaksional; izin mengalahkan catatan hadir di rekap | S6, S10–S12 | Lulus |
| B04 | Distribusi lewat callable; salinan `pesertaSesi` | S14–S19, R | Lulus |
| B05 | Admin dihapus; simpan lab hanya mengubah bidang formulir | F5 | Lulus |
| B06 | Koleksi `nim` dan Rules | F1, F3 | Lulus |
| B07 | Analisis di backend, koleksi terpisah | F11 | Lulus |
| B08 | Rules disempitkan; `aktivitasLab` untuk Peta | S14, F4, F10 | Lulus |
| B09 | Skrip uji ditulis ulang untuk tiga peran | S1–S19 | Lulus |
| B10 | Pola log dan folder ekspor emulator ditambahkan ke `.gitignore` | `git status` | — |
| B11 | Peran `praktikan` | R | Lulus |
| B12 | Peran `praktikan` | Skrip tidak dijalankan ulang | — |
| B13 | Menunggu registrasi selesai sebelum memuat profil | R | Lulus |
| B14 | `initialView` dan pemasangan ulang kamera | U, R | Lulus |
| B15 | Label "File terpilih" | R | Lulus |
| B16 | Tombol "Tutup" | R | Lulus |
| B17 | Pesan memakai "kata sandi" | U | Lulus |
| B18 | Aksi `removePraktikan` dan tombol "Keluarkan dari kelas" | S15, S17, R | Lulus |
| B19 | Profil tanpa `nama` dilewati | F6 (profil rusak disisipkan), R | Lulus |
| B20 | Lab tanpa `nama` dilewati | F6, R | Lulus |
| B21 | Bagian dashboard dilengkapi | F12, R | Lulus |

## 19. Perubahan UI/UX

- Navigasi per peran; Aslab: Beranda, Kelola (Kelas, Peserta, Asprak, Lab, Pindah), Peta, Profil.
- Lembar impor yang sama untuk tiga jenis bulk, dengan ringkasan status dan filter "Perlu tindakan".
- Konfirmasi sebelum penambahan, pemindahan, pengeluaran, pengarsipan, buka dan tutup sesi.
- Tampilan khusus praktikan yang belum ditempatkan.
- Halaman presensi terpisah dengan hasil pemeriksaan lokasi.
- Rekap dengan hitungan, pencarian, filter, dan penanda izin menunggu.
- Dashboard dengan label dasar waktu; daftar panjang dibuka bertahap.
- Peta dengan marker per lab (titik sama digabung), posisi pengguna, dan daftar lab.

Belum diuji: ukuran font besar, TalkBack, lebar layar lain, dan keyboard pada semua formulir.

## 20. File dibuat dan diubah

**Baru:**

- `functions/src/{distribution,dashboard,attendance,ai}/`, `functions/src/payments/{duitku,leaveDecision}.ts`
- `functions/ai/` (dipindahkan dari `ai/` di root)
- `scripts/{provision,migrate-roles,seed-emulator,test-final,test-unit}.cjs`, `scripts/lib/`
- `src/features/aslab/`: dashboard, kelas, impor, penambahan peserta, CSV, validasi baris
- `src/features/auth/{CompleteProfileScreen.tsx,validation.ts}`, `src/features/maps/{labActivity,activityService,useUserPosition}.ts`
- `src/features/rekap/status.ts`, `src/features/izin/AnalysisSummary.tsx`, `src/features/jadwal/UnenrolledState.tsx`, `src/features/attendance/services/checkAttendance.ts`
- `src/app/presensi/[sesiId].tsx`, `src/utils/textFiles(.web).ts`
- `docs/{LABPRESENSI_FINAL_REVIEW,LABPRESENSI_RBAC_AUDIT,review-sprint-1-4,tahap3-wewenang,duitku-sandbox-windows}.md`

**Diubah:** `firestore.rules`, `functions/src/index.ts`, pembayaran, tab Aslab dan Asprak, autentikasi, presensi, izin, jadwal, rekap, Peta, notifikasi, tipe, `README.md`, `.gitignore`, `app.json`, `package.json`.

**Dihapus:** layar Admin (`AdminCatalog`, `AdminClasses`), `src/features/ai/aiService.ts`, `ai/` di root (dipindahkan), `functions/src/payments/midtrans.ts`, dokumen panduan Midtrans.

`src/_legacy` dan tipe lama di `src/types.ts` dibiarkan sebagai kode mati.

## 21. Hasil pengujian otomatis

| Pemeriksaan | Hasil |
|---|---|
| `npx tsc --noEmit` | Lulus |
| `npx expo lint` | Lulus tanpa temuan |
| Build Functions | Lulus |
| Unit (`test-unit.cjs`) | 10/10 |
| Integrasi akhir (`test-final.cjs`) | 14/14 |
| Regresi (`test-sprint2.cjs`) | 19/19 |
| Backend pembayaran dan notifikasi | 17/17 |
| Klien notifikasi | 6/6 |
| `npx expo export` Android dan web | Berhasil membuat bundle |
| `npx expo-doctor` | 19/20; gagal pada selisih versi paket SDK |

Pemeriksaan tipe, lint, build Functions, dan seluruh uji dijalankan ulang pada kode terakhir. `expo export` dan `expo-doctor` dijalankan sesudah perubahan kode aplikasi terakhir. Kompilasi sementara uji klien notifikasi menampilkan galat tipe untuk alias `@/types` karena dijalankan tanpa konfigurasi proyek; pemeriksaan tipe proyek lulus.

## 22. Hasil runtime (emulator Android, emulator Firebase lokal)

Memakai development build yang sudah terpasang. Notifikasi dimatikan.

| Peran | Diverifikasi |
|---|---|
| Registrasi | Konfirmasi berbeda ditolak; NIM ganda; akun baru; tampilan belum terdaftar; profil; keluar |
| Aslab | Dashboard hari, minggu, bulan beserta lima bagiannya; tambah satu peserta; unduh template peserta; impor CSV (pemetaan, status baris, terima, simpan, impor ulang); pilih semua hasil saringan; keluarkan dari kelas; pindah IF-A → IF-B; buka bagian Kelas, Asprak, Lab; Peta |
| Asprak | Dashboard; buka sesi; rekap berubah langsung saat presensi masuk; buat sesi lewat pemilih tanggal dan jam; lihat alasan dan hasil AI; terima izin; tutup sesi; rekap akhir |
| Praktikan | Dashboard; cek lokasi di dalam radius; presensi; satu tagihan; checkout dan status **simulasi** sampai Lunas; ajukan izin |

Presensi yang memicu rekap Asprak dikirim lewat skrip yang memakai layanan aplikasi.

**Belum diverifikasi di perangkat:** formulir penyelenggaraan, kelas, dan lab; impor lab dan Asprak; penugasan dan pemindahan Asprak; notifikasi; lupa dan ganti kata sandi; di luar radius dan izin lokasi ditolak (tercakup S7); gangguan jaringan; tempel CSV; pergerakan posisi di Peta; web di browser; iOS.

## 23. Hasil regresi

Seluruh rangkaian pada bagian 21 lulus pada kode terakhir. Perilaku Sprint 1–4 yang dicakup skenario S1–S19 tetap lulus. Saat laporan ditinjau, penyimpanan impor lab ternyata belum tercakup uji; pemeriksaannya ditambahkan ke F5 dan lulus.

## 24. Masalah yang diketahui

1. Paket tertinggal dari versi SDK terbaru (misalnya `expo` 58.0.26, diharapkan ~58.1.1). Belum dinaikkan. `expo-file-system` 58.0.15 memuat perbaikan Android pada `copy()`/`move()` dengan overwrite; aplikasi tidak memakainya, dan development build terpasang memakai kode native yang lebih lama. Bangun ulang disarankan setelah pembaruan.
2. `firestore.rules` terkompilasi dengan dua peringatan (baris 153 dan 161, nilai bisa `null`).
3. Tidak ada pemeriksaan bentrok antar-Asprak pada lab yang sama.
4. Label sesi pada tagihan hanya nama mata kuliah; sesi dibedakan oleh waktu.
5. Izin menunggu milik praktikan yang dipindahkan atau dikeluarkan tetap pada Asprak lama.
6. Aslab tidak menerima notifikasi; Asprak tidak diberi tahu izin baru. Sprint tidak memintanya. Klien push hanya Android.
7. Dashboard membaca seluruh sesi, kelas, dan tagihan dalam lingkup setiap kali dimuat.
8. Uji backend meninggalkan dokumen fixture pada emulator; jalankan pada data yang boleh kotor.
9. Satu crash development build tercatat dari framework Android (`OverScroller`), tidak berulang. Satu galat dev launcher ("App react context shouldn't be created before") muncul saat tautan dibuka ketika aplikasi masih berjalan. Keduanya belum diselidiki lebih lanjut.
10. Tombol pengaturan development build menutupi tombol "Keluar" di header.
11. Marker pengguna dapat menutupi marker lab ketika berada di lab.
12. Kunci Gemini pernah dibagikan lewat percakapan; disarankan diganti.

## 25. Ketentuan yang belum terpenuhi

| Ketentuan | Keadaan | Yang diperlukan |
|---|---|---|
| Analisis memakai API model AI pengajar (Sprint 2 dan 4) | Belum; memakai model lokal, Gemini opsional | Format API dari pengajar, atau persetujuan penggantinya |
| Kategori alasan (Sprint 2) | Hanya lewat Gemini, belum diverifikasi asli | Satu uji Gemini dengan teks sintetis |
| Hapus data sesi (CRUD Sprint 2) | Sesi tidak dapat dihapus atau dibatalkan Asprak; hanya diubah, atau diarsipkan bersama kelas | Keputusan tim apakah perlu "batalkan sesi" |
| Transaksi Duitku Sandbox asli dan callback publik | Belum diverifikasi | Persetujuan membuka tunnel |
| Penerimaan push di perangkat | Belum diverifikasi | Konfigurasi FCM dan perangkat fisik |
| QR Code | Tidak dibuat | Opsional |
| Rilis ke proyek Firebase asli, migrasi, dan seeder asli | Tidak dilakukan | Instruksi dan persetujuan terpisah |

## 26. Ambiguitas dan tafsiran

| Hal | Tafsiran yang dipakai |
|---|---|
| "Perpindahan praktikan dan aslab" | Pemindahan penugasan **Asprak**. Belum dikonfirmasi pengampu |
| Kategori (Sprint 2) atau sentimen (Sprint 4) | Keduanya disimpan bila penyedia mampu |
| "Insert data praktikan/Asprak ke laboratorium" | Penempatan akun yang sudah ada ke kelas praktikum, yang terhubung ke lab (D3) |
| Cakupan toleransi | Per lab |
| "Asisten menentukan lokasi dan radius" (Sprint 3) | Radius dikelola Aslab (D2, D4); Asprak memilih lab per sesi |
| "Mengelola presensi" | Pemantauan, rekap, izin; tanpa koreksi manual (D5) |
| "Pembayaran gagal atau perlu penyelesaian" | Notifikasi tagihan baru dan pembayaran gagal; tidak ada peristiwa terpisah untuk pending |
| Midtrans pada requirement | Diganti Duitku atas keputusan tim; requirement mengizinkan gateway lain |
| Durasi sesi | Dua jam, mengikuti aturan yang sudah ada |

## 27. Daftar uji manual

- [ ] Daftar akun baru; coba NIM yang sudah dipakai dan konfirmasi berbeda.
- [ ] Masuk Aslab tanpa lingkup: hanya pesan belum ada tanggung jawab.
- [ ] Aslab: buat penyelenggaraan, lab, dan kelas; atur pemetaan.
- [ ] Aslab: tambah satu peserta, pilih semua hasil saringan, impor CSV dengan baris bermasalah, keluarkan satu peserta.
- [ ] Aslab: tugaskan Asprak satuan dan lewat CSV; impor lab dari template.
- [ ] Aslab: pindahkan praktikan dan Asprak; periksa rekap lama.
- [ ] Asprak: buat, ubah, buka sesi; pantau rekap; tutup.
- [ ] Praktikan: presensi di dalam radius, di luar radius, GPS mati, izin lokasi ditolak.
- [ ] Praktikan: ajukan izin; Asprak menerima dan menolak; periksa status di kedua sisi.
- [ ] Terlambat → tagihan → bayar lewat Duitku Sandbox → cek status → riwayat → dashboard.
- [ ] Buka aplikasi ulang; riwayat tetap ada.
- [ ] Notifikasi pada perangkat fisik: sesi dibuka, jadwal berubah, izin diputuskan, tagihan, hasil pembayaran.
- [ ] Putuskan jaringan saat presensi, impor, dan pembayaran.
- [ ] Peta: pindahkan posisi emulator; pilih marker; periksa kegiatan berlangsung dan berikutnya.

## 28. Menjalankan secara lokal

Port: Auth 19319, Firestore 18319, Functions 15319. `functions/.env.local` dan `functions/.secret.local` disalin dari file contoh dan tidak di-commit.

```cmd
npm --prefix functions run build
firebase emulators:start --project demo-labpresensi --only auth,firestore,functions
```

Pada jendela kedua:

```cmd
node scripts/seed-emulator.cjs seed "C:\path\seeder_labpresensi.csv"
node scripts/seed-emulator.cjs verify "C:\path\seeder_labpresensi.csv"
node scripts/seed-emulator.cjs late B
adb reverse tcp:8081 tcp:8081
adb reverse tcp:19319 tcp:19319
adb reverse tcp:18319 tcp:18319
adb reverse tcp:15319 tcp:15319
set "EXPO_NO_DOTENV=1"
set "EXPO_PUBLIC_USE_LOCAL_EMULATORS=1"
set "EXPO_PUBLIC_FIREBASE_PROJECT_ID=demo-labpresensi"
set "EXPO_PUBLIC_ENABLE_NOTIFICATIONS=0"
npx expo start --dev-client --localhost --port 8081 --clear
```

Data emulator hilang saat dihentikan kecuali diekspor. Hentikan Metro sebelum mengekspor di Windows, dan simpan hasil ekspor di luar repo karena berisi hash kata sandi. Provisioning, migrasi, pengujian, dan Duitku dijelaskan di [duitku-sandbox-windows.md](duitku-sandbox-windows.md).

## 29. Ringkasan git diff

- File terlacak: 69 berubah (61 diubah, 8 dihapus), sekitar +2.600 / −5.700 baris.
- File baru belum dilacak: 51 termasuk laporan ini.
- Tidak ada commit, push, merge, atau deploy.
- Jangan sertakan `firebase-debug.log`, `firestore-debug.log`, file `.env.local`, `.secret.local`, CSV seeder, atau folder ekspor emulator. Semua log dan secret tersebut sudah diabaikan Git.
- Pemindaian nilai kunci Duitku dan Gemini pada file repo tidak menemukan kecocokan.

## Lampiran: matriks ketertelusuran Sprint 1–4

Status: PASS, PARTIAL, FAIL, UNVERIFIED, OPTIONAL, SUPERSEDED. PASS berarti terbukti pada emulator lokal sesuai kolom bukti.

### Sprint 1

| Ketentuan | Status | Bukti |
|---|---|---|
| Jadwal dan detail sesi | PASS | S4, R |
| Buka dan tutup sesi terlihat di antarmuka terkait | PASS | S6, R |
| Presensi saat dibuka, waktu tercatat, tidak ganda | PASS | S7, S8, R |
| Rekap Asprak dan catatan pribadi | PASS | S6, S8, R |
| Form dan modal atau bottom sheet | PASS | R |
| Data lokal atau dummy dan pilihan identitas | SUPERSEDED | Firebase (Sprint 2) |
| Flexbox, navigasi, state, keadaan kosong | PASS | S2, R |
| Alur demo buka → presensi → rekap → tutup | PASS | R |

### Sprint 2

| Ketentuan | Status | Bukti |
|---|---|---|
| Registrasi, login, logout, peran | PASS | S1, S2, F1–F3, R |
| CRUD data praktikum; praktikan melihat yang terkait | PARTIAL | S3–S5, S13, S17, F13. Sesi tidak dapat dihapus |
| Presensi terintegrasi, sekali per sesi | PASS | S8 |
| Sinkronisasi real-time dan persisten | PASS | S3, S8, B, R |
| Pengajuan izin dengan status | PASS | S6, F11, R |
| AI: kategori dari API pengajar | PARTIAL | Bagian 14 |
| Pemeriksaan dan keputusan izin | PASS | S6, F11, R |
| Validasi, kegagalan layanan, Rules | PASS | U, S7, S14, F1–F4, F11. Gangguan jaringan belum diuji di perangkat |
| Alur demo presensi dan izin | PASS | R |

### Sprint 3

| Ketentuan | Status | Bukti |
|---|---|---|
| Halaman presensi terpisah | PASS | R |
| QR Code | OPTIONAL | Tidak dibuat |
| Validasi radius, hasil dan kegagalan ditampilkan | PASS | S7, S8, R (di dalam radius) |
| Koordinat dan radius di Firestore | PASS | S13, F5 |
| Peta, marker lab, posisi pengguna, pilih marker | PASS | U, R |
| Marker pengguna mengikuti pergerakan | UNVERIFIED | K |
| Kegiatan berlangsung dan berikutnya, mengikuti perubahan | PASS | U, F10, F13, R |
| Notifikasi: sesi dibuka, jadwal berubah, izin diterima atau ditolak | PARTIAL | B, C. Penerimaan di perangkat belum diverifikasi |
| Izin lokasi ditolak, layanan mati, koordinat kosong | PASS | S7, S9 |
| Izin notifikasi ditolak, notifikasi tak diterima | UNVERIFIED | C (logika) |
| Gangguan jaringan | UNVERIFIED | K |
| Alur 1 presensi berbasis lokasi | PASS | S8, R |
| Alur 2 peta | PASS | R |
| Alur 3 notifikasi | UNVERIFIED | B, C saja |

### Sprint 4

| Ketentuan | Status | Bukti |
|---|---|---|
| Kelola lab (nama, lokasi, koordinat, radius) | PASS | S13, F5. Formulir belum dicoba di perangkat |
| Single dan bulk insert lab per mata kuliah | PASS | U, F5. Impor lab belum dicoba di perangkat |
| Single dan bulk insert praktikan | PASS | F6, F7, R |
| Single dan bulk insert Asprak | PASS | U, F9. Belum dicoba di perangkat |
| Pemindahan praktikan dan Asprak tanpa memindah jadwal | PASS | S16, S18, R (praktikan) |
| Template unduhan; tiga bulk terpisah | PASS | K, R (template peserta) |
| Tinjau per baris: terima, tolak, ubah, isi kosong | PASS | U, F6, R |
| Radius dan batas keterlambatan | PASS | S13, B |
| Dashboard: jumlah lab dan praktikan, status, lokasi, waktu, jadwal, riwayat kegiatan | PASS | F12, R |
| Riwayat keuangan; filter hari, minggu, bulan | PASS | U, F12, R |
| Asprak: kelas dan sesi sendiri, buka, pantau, tutup, tanpa distribusi | PASS | S4, S5, S14, R |
| Keterlambatan dengan toleransi inklusif dan dapat diatur | PASS | B |
| Nominal tetap, satu tagihan, terhubung ke presensi | PASS | B, S10 |
| Bayar tidak mengubah kehadiran; izin membebaskan denda | PASS | S10–S12 |
| Tagihan, checkout lewat backend, pending/success/failed, riwayat | PASS | B, S10–S12, R (simulasi) |
| Integrasi gateway Sandbox dan callback valid | UNVERIFIED | B (pengganti gateway dan tanda tangan) |
| Secret hanya di backend | PASS | K, pemindaian repo |
| Notifikasi tagihan dan pembayaran | PARTIAL | B, C. Penerimaan di perangkat belum diverifikasi |
| Riwayat pembayaran persisten | PASS | B, K |
| Analisis sentimen lewat API pengajar | PARTIAL | Model lokal; bagian 14 |
| Hasil AI tersimpan, dibaca Asprak, hanya pendukung, tahan gangguan | PASS | U, F11, R |
| Izin disetujui: tidak hadir dengan izin, bebas denda | PASS | S6, S10–S12 |
| Finalisasi antarmuka modern dan konsisten | UNVERIFIED | R pada satu perangkat; penilaian subjektif, aksesibilitas belum diuji |

## 30. Verdict akhir

**`PARTIALLY_IMPLEMENTED`**

Alur registrasi, distribusi, sesi, presensi berbasis lokasi, izin, denda, dashboard, dan Peta berjalan konsisten pada emulator lokal, dan seluruh uji otomatis lulus. Ini tidak berarti aplikasi bebas bug.

Verdict dapat dinaikkan setelah:

1. API AI pengajar tersambung, atau pengampu menyetujui penggantinya.
2. Tim memutuskan kebutuhan hapus atau batalkan sesi, dan mengonfirmasi tafsiran "pindah Aslab".
3. Satu transaksi Duitku Sandbox asli beserta callback berhasil diverifikasi.
4. Notifikasi diterima pada perangkat fisik.
5. Butir yang belum dicoba di perangkat pada bagian 22 diuji.
