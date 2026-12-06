# LabPresensi: Audit Role-Based Access Control

Tanggal audit: 3 Desember 2026. Objek: working tree branch `fix/s4-major-fixes` (termasuk perubahan Tahap 1–3 dan Duitku yang belum di-commit).
Acuan: dokumen "Final Role-Based Access Control" dan `LABPRESENSI_REQUIREMENTS_SPRINT_1-4.md`.

Audit ini **tidak mengubah** source code, UI, business logic, Rules, database, atau data pengguna. Tidak ada commit, push, merge, atau deploy.

## 1. Ringkasan

- Tulisan sensitif sudah terkunci: role, lingkup Aslab, presensi, tagihan, status pembayaran, keputusan izin, dan distribusi tidak bisa diubah langsung oleh pengguna yang tidak berhak (13 dari 13 uji eskalasi ditolak).
- Masalah utama ada pada **pembacaan data yang terlalu luas**, **integritas NIM dan hasil AI**, **Asprak yang masih dapat membuat kelas**, serta **fitur Aslab yang belum ada** (dashboard, riwayat keuangan, Maps, notifikasi).
- Role `ADMIN` masih aktif dan memegang tugas yang belum punya pengganti. Menghapusnya tanpa pengganti akan membuat katalog kelas dan lingkup Aslab tidak dapat dikelola.
- **Tidak ada jalur di aplikasi untuk membuat akun Asprak.** Pendaftaran selalu menjadi Praktikan, dan "insert Asprak" hanya menugaskan akun yang sudah berperan Asprak.

### Arti status

| Status | Arti |
|---|---|
| PASS | Sesuai ketentuan |
| PARTIAL | Belum sepenuhnya sesuai |
| FAIL | Tidak sesuai atau belum tersedia |
| UNVERIFIED | Belum dapat diverifikasi |

PASS berarti sesuai menurut pembacaan kode dan, bila disebut, pengujian emulator. Bukan bukti pengujian pada perangkat atau layanan asli.

### Bukti pengujian

| Kode | Pengujian | Hasil |
|---|---|---|
| RP | 24 uji Rules pada namespace emulator terpisah `demo-rbac-audit` dengan data sintetis (3 Des 2026) | 14 sesuai, 10 menyimpang (bagian 6) |
| REG | `scripts/test-sprint2.cjs` setelah Tahap 3 | 21/21 lulus |
| SRV | Pengujian notifikasi dan pembayaran di server, setelah Tahap 3 | 17/17 lulus |

REG dan SRV tidak dijalankan ulang untuk audit ini karena kode tidak berubah.

## 2. Matriks hak akses yang diharapkan

| Kemampuan | Aslab | Asprak | Praktikan |
|---|:-:|:-:|:-:|
| Login/logout | Ya | Ya | Ya |
| Kelola lab, koordinat, radius, grace period | Lingkupnya | Tidak | Tidak |
| Single dan bulk insert lab, praktikan, Asprak | Lingkupnya | Tidak | Tidak |
| Distribusi, pemindahan praktikan, penugasan Asprak | Lingkupnya | Tidak | Tidak |
| Dashboard Aslab dan riwayat keuangan denda | Lingkupnya | Tidak | Tidak |
| Buka/tutup sesi, monitor presensi, rekap | Tidak | Penugasannya | Tidak |
| Melakukan presensi | Tidak | Tidak | Diri sendiri |
| Mengajukan izin | Tidak | Tidak | Diri sendiri |
| Memutuskan izin dan melihat hasil AI | Tidak | Tanggung jawabnya | Tidak |
| Tagihan dan pembayaran Duitku | Hanya riwayat | Tidak | Miliknya |
| Mengubah nominal atau status pembayaran | Tidak | Tidak | Tidak (backend saja) |
| Maps dan aktivitas lab | Ya | Ya | Ya |
| Notifikasi relevan | Ya | Ya | Ya |
| Mengubah role | Tidak | Tidak | Tidak |

## 3. Matriks hak akses aktual

Role di kode: `ASISTEN LAB`, `ASISTEN`, `PRAKTIKAN`, `ADMIN` ([src/types.ts](../src/types.ts)). Tidak ada `superadmin`.

| Kemampuan | ASISTEN LAB | ASISTEN | PRAKTIKAN | ADMIN |
|---|---|---|---|---|
| Lab: buat/ubah | Lingkupnya | Tidak | Tidak | Semua |
| Katalog kelas dan peserta katalog | Baca semua | Baca semua | Tidak | Kelola |
| Kelas: buat | Tidak | **Ya, dari katalog mana pun** | Tidak | Tidak |
| Kelas: ganti nama/arsip | Tidak | Tidak | Tidak | Ya |
| Peserta dan Asprak kelas | Lewat `manageDistribution`, lingkupnya | Tidak | Tidak | Tidak langsung |
| Lingkup Aslab | Baca milik sendiri | Tidak | Tidak | Kelola |
| Profil pengguna: baca | Semua Praktikan dan Asprak | **Semua pengguna** | Milik sendiri | Praktikan dan Aslab |
| Sesi: baca | **Semua** | **Semua** | **Semua** | **Semua** |
| Sesi: buat/buka/tutup | Tidak | Penugasannya | Tidak | Tidak |
| Presensi | Tidak | Baca miliknya | Via `submitAttendance` | Tidak |
| Izin | Tidak | Baca dan putuskan | Buat dan baca miliknya, **termasuk hasil AI** | Tidak |
| Tagihan dan transaksi | **Tidak dapat membaca** | Tidak | Baca dan bayar miliknya | Tidak |
| Dashboard Aslab | **Belum ada** | n/a | n/a | n/a |
| Maps di navigasi | **Belum ada** | Ada | Ada | Belum ada |
| Notifikasi | **Belum ada** | Perubahan jadwal | Ada | Tidak |

## 4. Status per hak akses

### 4.1 Aslab

| No | Hak atau batasan | Status | Bukti dan catatan |
|---|---|---|---|
| A1 | Login/logout | PASS | `AuthContext.tsx`, `AccountProfile`; seeder memverifikasi 222/222 login |
| A2 | Mengelola lab | PARTIAL | `AslabLabTab.tsx`; Rules `lokasiPraktikum`. Buat dan ubah ada; arsip lab hanya di layar Admin |
| A3 | Single insert lab | PASS | `AslabLabTab.tsx`, Rules `manages()` |
| A4 | Single insert praktikan | PARTIAL | `AslabPraktikanTab.tsx` hanya menambahkan akun yang sudah mendaftar ke kelas |
| A5 | Single insert Asprak | FAIL | `AslabAsprakTab.tsx` hanya menugaskan akun `ASISTEN`; tidak ada pembuatan akun Asprak di aplikasi |
| A6 | Bulk insert lab | PASS | `parseLabCsv`, `commitAcceptedLabs` |
| A7 | Bulk insert praktikan dan Asprak | PARTIAL | Impor ada, tetapi sebatas penugasan akun yang sudah ada |
| A8 | Template untuk tiap bulk | PARTIAL | `get*CsvTemplate` ditampilkan sebagai teks dan bisa diisikan ke kolom; belum bisa diunduh sebagai file. Sedang dikerjakan tim |
| A9 | Review, terima, tolak, lengkapi, edit per baris | PASS | Ketiga tab memiliki "Edit baris", "Terima", "Tolak", "Simpan baris diterima" |
| A10 | Distribusi dan pemindahan praktikan | PASS | `functions/src/distribution/manage.ts`; REG skenario distribusi |
| A11 | Penugasan Asprak | PASS | Sama dengan A10 |
| A12 | Nama, lokasi, koordinat, radius lab | PASS | `AslabLabTab.tsx`, `validLokasi()`. Pilih titik lewat peta belum ada; input angka |
| A13 | Grace period | PASS | Per lab; dipakai `submitAttendance`. Cakupan "per lab" belum dikonfirmasi pengampu |
| A14 | Dashboard (jumlah, status lab, jadwal, histori, filter) | FAIL | `AslabTabs.tsx` tidak memiliki dashboard (Tahap 4) |
| A15 | Riwayat keuangan denda | FAIL | Rules `tagihanDenda` dan `transaksiPembayaran` hanya untuk pemilik; RP F11 |
| A16 | Maps | FAIL | `AslabTabs.tsx` tidak memiliki tab Maps |
| A17 | Notifikasi relevan | FAIL | `AppHeader.tsx` hanya untuk `PRAKTIKAN`/`ASISTEN`; tidak ada penerima Aslab di `functions/src/notifications/` |
| A18 | Tidak melakukan presensi | PASS | `submitAttendance` mensyaratkan Praktikan |
| A19 | Tidak membuka/menutup sesi | PASS | Rules `sesi` mensyaratkan `isAsisten()` |
| A20 | Tidak mengurus izin | PASS | RP F10; `leaveDecision.ts` mensyaratkan `ASISTEN` |
| A21 | Tidak membayar atau membuka tagihan sebagai pemilik | PASS | `createPaymentTransaction` memeriksa role dan kepemilikan |
| A22 | Tidak mengakses lab di luar lingkup | PARTIAL | Tulis dibatasi. Baca masih luas: semua lab, semua katalog dan pesertanya (RP F5), semua Praktikan/Asprak, semua sesi |
| A23 | Tidak mengubah status pembayaran | PASS | Rules menolak tulis; RP E7 |

### 4.2 Asprak

| No | Hak atau batasan | Status | Bukti dan catatan |
|---|---|---|---|
| S1 | Login/logout | PASS | `AuthContext.tsx` |
| S2 | Kelas, jadwal, detail sesi miliknya | PASS | `AsistenTabs.tsx`; Rules `kelas` membatasi `asistenId` |
| S3 | Buka/tutup sesi | PASS | `sesiService.ts`, Rules `sesi`; REG |
| S4 | Monitor dan kelola presensi | PARTIAL | Monitor tersedia (`RekapTab.tsx`). Koreksi manual tidak ada (`presensi` write ditolak). Arti "mengelola" perlu keputusan |
| S5 | Rekap dengan waktu dan status | PASS | `rekapService.ts`, snapshot `pesertaSesi` |
| S6 | Maps | PARTIAL | `MapsTab.tsx` hanya satu marker tetap (Gedung E) |
| S7 | Lihat izin, alasan, analisis AI | PARTIAL | `PemeriksaanIzinTab.tsx`. AI berupa model lokal `ai/model-edom.json` yang dihitung di perangkat, bukan API pengajar (Tahap 5) |
| S8 | Terima/tolak izin | PASS | `decidePermission`; REG |
| S9 | Notifikasi relevan | PARTIAL | Menerima perubahan jadwal. Tidak menerima pemberitahuan izin baru |
| S10 | Tidak insert lab/Asprak/praktikan, tidak distribusi | PARTIAL | Peserta dan penugasan ditolak (RP E13). **Masih dapat membuat kelas** untuk mata kuliah mana pun dengan dirinya sebagai Asprak (RP F3; `kelolaService.ts`) |
| S11 | Tidak mengubah lokasi, radius, grace | PASS | RP E12 |
| S12 | Tidak mengakses dashboard/keuangan Aslab | PASS | RP E10 |
| S13 | Tidak mengakses kelas/sesi di luar penugasan | FAIL | Membaca semua profil (RP F1, F2), semua katalog beserta peserta, semua sesi |
| S14 | Tidak presensi atau izin sebagai praktikan | PASS | `submitAttendance`, Rules `izin` |
| S15 | Tidak membayar atau mengubah status pembayaran | PASS | `paymentFunctions.ts`, Rules |

`markAssistantPresent` (presensi kehadiran Asprak, `presensiAsisten`) tidak disebut di dokumen RBAC. Fungsinya berbeda dari presensi praktikan; disarankan dipertahankan.

### 4.3 Praktikan

| No | Hak atau batasan | Status | Bukti dan catatan |
|---|---|---|---|
| P1 | Login/logout | PASS | `authService.ts` |
| P2 | Jadwal sendiri, detail, status realtime | PASS | `PraktikanHome.tsx`, `jadwalService.ts` |
| P3 | Halaman presensi khusus | PASS | `src/app/presensi/[sesiId].tsx` |
| P4 | Presensi hanya saat dibuka dan dalam radius | PASS | `functions/src/attendance/record.ts`; REG |
| P5 | Hasil cek lokasi, waktu, status, riwayat | PASS | `AttendanceScreen.tsx`, `RiwayatTab.tsx` |
| P6 | Maps dan aktivitas lab | PARTIAL | Seperti S6 |
| P7 | Ajukan izin dan status realtime | PASS | `izinService.ts`; REG |
| P8 | Notifikasi | PARTIAL / UNVERIFIED | Semua jenis ada di backend. Push pada perangkat belum diverifikasi |
| P9 | Tagihan, detail, riwayat | PASS | `PaymentScreen.tsx`, Rules |
| P10 | Bayar via Duitku Sandbox | UNVERIFIED | Alur mock lulus (SRV, REG). Pelunasan Sandbox asli dan callback publik belum diverifikasi |
| P11 | Tidak mengelola lab/distribusi/sesi | PASS | Rules dan `manageDistribution` |
| P12 | Tidak mengelola presensi orang lain atau ganda | PASS | ID `{sesiId}_{uid}` dan transaksi; RP E8 |
| P13 | Tidak memutuskan izin | PASS | `izin` update ditolak |
| P14 | **Tidak mengakses hasil analisis AI** | FAIL | `IzinSayaTab.tsx` menampilkan "Sentimen EDOM eksperimental"; dokumen `izin` dapat dibaca pemilik (RP F7) |
| P15 | Tidak mengakses data pengguna lain | PARTIAL | Tagihan, presensi, izin, profil terlindungi (RP E9). Semua dokumen `sesi` terbaca (RP F4) |
| P16 | Tidak mengubah nominal/status pembayaran | PASS | RP E7 |
| P17 | Tidak membuka dashboard Aslab | PASS | `AppRouter.tsx`; data dilindungi Rules |

### 4.4 Lintas role

| No | Ketentuan | Status | Bukti dan catatan |
|---|---|---|---|
| X1 | Akses terbatas sesuai lingkup | PARTIAL | Lihat A22, S13, P15 |
| X2 | Tidak bisa mengubah role/eskalasi | PASS | RP E3–E6 |
| X3 | Registrasi tidak bisa mempromosikan diri | PASS | RP E1–E3 |
| X4 | Akun Aslab awal lewat provisioning aman tanpa Admin | FAIL | Hanya `scripts/seed-emulator.cjs` untuk emulator; lingkup Aslab ditetapkan Admin |
| X5 | Dibatasi di backend dan Rules | PARTIAL | Tulis dibatasi; sebagian baca hanya dibatasi tampilan |
| X6 | Nominal dan status hanya oleh backend | PASS | Webhook memeriksa signature dan status gateway (`paymentFunctions.ts`); SRV |
| X7 | Notifikasi hanya ke yang berkepentingan | PASS (penerima yang ada) | `recipientResolver.ts`; SRV |
| X8 | Hanya tiga role | FAIL | `ADMIN` masih ada |

## 5. Cakupan 18 area pemeriksaan

| No | Area | Status | Rujukan |
|---|---|---|---|
| 1 | Definisi role | FAIL | X8; nilai role juga tidak sama dengan `aslab`/`asprak`/`praktikan` |
| 2 | Autentikasi/registrasi | PARTIAL | Registrasi aman (X3); NIM tidak unik (R1) |
| 3 | Penetapan/provisioning role | FAIL | X4, A5 |
| 4 | Navigasi per role | PARTIAL | `AppRouter.tsx`; `ADMIN` masih punya cabang, role tak dikenal jatuh ke tampilan Praktikan (nilai role sudah disaring `parseAppUser`) |
| 5 | Dashboard | FAIL | A14 |
| 6 | Izin layar/route | PASS | Satu route `/` menurut role; `/presensi/[sesiId]` mengalihkan non-Praktikan |
| 7 | Pembatasan UI | PARTIAL | P14 |
| 8 | Otorisasi backend | PASS | Callable memeriksa auth, role, dan kepemilikan |
| 9 | Firestore Rules | PARTIAL | R2, R4, R5 |
| 10 | Otorisasi Functions | PASS | `submitAttendance`, `manageDistribution`, `decidePermission`, pembayaran, token notifikasi |
| 11 | Kepemilikan data dan scoping query | PARTIAL | R2, R5 |
| 12 | Penugasan dan distribusi Asprak | PARTIAL | Distribusi lulus; R4 membuka jalur penugasan mandiri |
| 13 | Presensi dan sesi | PASS | S3, P4; REG |
| 14 | Izin dan AI | FAIL | P14, R3 |
| 15 | Denda, pembayaran, riwayat | PARTIAL | A15, P10 |
| 16 | Notifikasi | PARTIAL | A17, S9, P8 |
| 17 | Ketergantungan role lama | Terpetakan | Bagian 8 |
| 18 | Eskalasi dan akses tidak sah | PARTIAL | RP: eskalasi role ditolak; R1, R4 tersisa |

## 6. Risiko keamanan

| Kode | Tingkat | Risiko | Bukti | Dampak |
|---|---|---|---|---|
| R1 | Tinggi | NIM bisa diganti ke milik orang lain, atau didaftarkan ganda | RP F8, F9; Rules `users` | Aslab yang menambahkan praktikan lewat NIM bisa memilih akun yang salah; rekap tertukar |
| R2 | Tinggi | Asprak membaca semua profil (nama, email, NIM), termasuk Aslab dan praktikan di luar kelasnya | RP F1, F2 | Kebocoran data pribadi |
| R3 | Sedang | Hasil AI dibuat di perangkat praktikan, dapat dipalsukan, dan terbaca olehnya | RP F6, F7; `izinService.ts` | Asprak bisa disesatkan; melanggar batasan Praktikan |
| R4 | Sedang | Asprak membuat kelas sendiri untuk mata kuliah mana pun | RP F3 | Sesi dan aktivitas lab muncul tanpa penugasan Aslab. Peserta kelas baru tetap kosong |
| R5 | Sedang | Semua pengguna masuk membaca semua sesi; Asprak dan Aslab membaca semua katalog beserta UID peserta | RP F4, F5 | Data di luar lingkup terbuka |
| R6 | Rendah | `firebase-debug.log` dan `firestore-debug.log` belum diabaikan Git | `git status`, `.gitignore` | Log emulator bisa ikut ter-commit. Jangan sertakan saat commit |

Yang sudah ditolak dengan benar: daftar mandiri sebagai Aslab/Asprak/Admin (E1–E3), mengubah role sendiri (E4, E5), memperluas lingkup (E6), menulis status tagihan atau presensi (E7, E8), membaca tagihan atau token orang lain (E9–E11), Asprak mengubah radius atau peserta (E12, E13), Aslab membaca izin (F10).

## 7. Konflik dengan requirement Sprint 1–4

| No | Konflik atau ambiguitas | Keadaan sekarang |
|---|---|---|
| K1 | Sprint 4 menulis "perpindahan praktikan dan aslab nya saja". Kemungkinan salah ketik | Ditafsirkan sebagai perpindahan **penugasan Asprak** antarlab dalam lingkup Aslab ([tahap3-wewenang.md](tahap3-wewenang.md)). **Asumsi, belum dikonfirmasi asprak pengampu** |
| K2 | Sprint 1–3 memakai "asisten"; Sprint 4 memisahkan Aslab dan Asprak | `ASISTEN` = Asprak, `ASISTEN LAB` = Aslab |
| K3 | Sprint 2 meminta prediksi kategori alasan; Sprint 4 analisis sentimen | Model lokal sentimen EDOM. Belum diputuskan |
| K4 | Dokumen RBAC melarang Praktikan melihat hasil AI; requirement hanya menyebut Asprak sebagai pengguna hasil | Praktikan masih melihatnya. Dokumen RBAC lebih tegas, disarankan diikuti |
| K5 | Cakupan grace period tidak dirinci | Per lab |
| K6 | Sprint 4 meminta Aslab insert data praktikan/Asprak; dokumen RBAC melarang role tambahan | Tanpa pembuatan akun, "insert" hanya berarti penugasan. Perlu keputusan (D3) |
| K7 | Alur lama mengizinkan Asprak membuat kelas; dokumen RBAC tidak mencantumkannya | Masih diizinkan (D4) |
| K8 | Requirement menyebut Midtrans "boleh lainnya"; dokumen RBAC menyebut Duitku Sandbox | Duitku |

## 8. Role lama dan ketergantungannya

Role lama yang ditemukan: `ASISTEN`, `ASISTEN LAB`, `PRAKTIKAN`, `ADMIN`. Tidak ada `superadmin`.

| Lokasi | Ketergantungan |
|---|---|
| `src/types.ts`, `auth/AuthContext.tsx` (`parseAppUser`), `auth/roleLabels.ts` | Definisi dan penyaringan role |
| `navigation/AppRouter.tsx` | `ADMIN` ke `AdminClasses` |
| `components/AppHeader.tsx`, `notifications/NotificationRuntime.tsx`, `notificationNavigation.ts` | Siapa menerima dan membuka notifikasi |
| `dashboard/Dashboard.tsx`, `izin/PemeriksaanIzinTab.tsx` | Pemeriksaan `ASISTEN` |
| `aslab/AslabAsprakTab.tsx`, `AslabTransferTab.tsx`, `AslabTabs.tsx` | Query `ASISTEN`; pesan "Minta Admin" |
| `kelola/AdminClasses.tsx`, `AdminCatalog.tsx`, `AdminAslab.tsx`, `kelolaService.ts` | Layar dan pesan Admin |
| `functions/src/distribution/manage.ts`, `payments/leaveDecision.ts` | Pemeriksaan role di backend |
| `firestore.rules` | `isAdmin()`, `isAslab()`, `isAsisten()` |
| `scripts/seed-emulator.cjs`, `scripts/test-sprint2.cjs`, `notificationClient.test.ts` | Akun dan data uji |
| `src/_legacy/**` | Layar dummy lama; dikecualikan dari TypeScript dan lint, tidak perlu migrasi |

### Tugas yang saat ini hanya dipegang Admin

| Tugas Admin | Pengganti yang disarankan |
|---|---|
| Menetapkan mata kuliah tiap Aslab (`lingkupAslab`) | Skrip provisioning dengan Admin SDK, dijalankan pemilik proyek |
| Membuat dan mengubah katalog kelas dan pesertanya | Aslab, hanya mata kuliah dalam lingkupnya |
| Mengganti nama atau mengarsipkan kelas | Aslab dalam lingkupnya |
| Mengubah atau mengarsipkan lab, termasuk lab tanpa mata kuliah | Aslab dalam lingkupnya; lab tanpa mata kuliah diberi mata kuliah lewat skrip |
| Membaca `presensiAsisten` dan `pesertaSesi` | Aslab dalam lingkupnya |
| Menambah mata kuliah baru | Skrip provisioning, karena Aslab tidak boleh memperluas lingkup sendiri |

## 9. Rencana penghapusan Admin (menunggu persetujuan)

1. Buat skrip provisioning (Aslab awal dan lingkupnya) dengan mode uji coba tanpa tulis.
2. Pindahkan wewenang katalog, kelas, dan lab ke Aslab berlingkup di Rules dan layar Aslab. Pakai ulang komponen `AdminCatalog` dan `AdminClasses`.
3. Hapus role `ADMIN`, cabang routing, layar `AdminAslab`, `isAdmin()`, akun `admin@demo.test`, dan skenario ujinya.
4. Akun `ADMIN` yang sudah ada pada data asli **tidak dipetakan otomatis**. Tiap akun diputuskan manual: menjadi Aslab dengan lingkup eksplisit, atau dinonaktifkan.
5. Akun `ASISTEN` menjadi Asprak, `ASISTEN LAB` menjadi Aslab tanpa menambah lingkup. Data kelas, sesi, presensi, izin, dan tagihan tidak berubah karena terikat UID.
6. Tes: eskalasi, lingkup Aslab, alur lama tiap role, dan seeder.
7. Rules, Functions, dan aplikasi dirilis bersamaan (deployment perlu instruksi terpisah).

## 10. Rekomendasi menurut prioritas

| Prioritas | Perbaikan | Menutup |
|---|---|---|
| P1 | Hapus Admin beserta penggantinya dan provisioning aman | X4, X8 |
| P1 | NIM unik dan tidak dapat diubah sendiri setelah terdaftar (dokumen indeks NIM atau callable); periksa duplikat data lama | R1 |
| P1 | Sempitkan baca profil Asprak ke data yang diperlukan; pindahkan pembuatan kelas ke Aslab | R2, R4, S10, S13 |
| P1 | Sembunyikan hasil AI dari Praktikan: simpan terpisah dan hasilkan di backend | R3, P14 |
| P2 | Tahap 4: Dashboard Aslab dan riwayat keuangan berlingkup | A14, A15 |
| P2 | Pembuatan akun Asprak/Praktikan oleh Aslab lewat backend (tidak pernah role Aslab) | A4, A5, A7 |
| P2 | Batasi baca `sesi` dan `katalogKelas` sesuai penugasan; perlu penyesuaian query | R5, A22, P15 |
| P3 | Maps untuk Aslab dan marker per lab; API AI pengajar; notifikasi Aslab dan izin baru Asprak (Tahap 5) | A16, A17, S6, S7, S9 |
| P3 | Verifikasi Sandbox asli dan push di perangkat; template CSV yang dapat diunduh (tim) | P8, P10, A8 |

Memisahkan hasil AI dan membatasi baca `sesi` mengubah struktur data atau query, sehingga perlu diuji bersama semua layar.

## 11. Rencana Tahap 4: Dashboard Aslab (menunggu persetujuan)

- **Sumber data:** callable backend baru yang menghitung ringkasan hanya untuk mata kuliah di `lingkupAslab`. Rules tagihan tidak perlu dilonggarkan.
- **Isi:** jumlah lab aktif dan praktikan unik; status tiap lab (aktif bila ada sesi dibuka); lokasi dan waktu; jadwal berjalan dan berikutnya; histori aktivitas; ringkasan dan riwayat denda (ditagih, belum dibayar, lunas).
- **Filter:** hari, minggu (Senin–Minggu), bulan, memakai batas WIB.
- **UI:** mobile lebih dulu, tab pertama Aslab, memakai komponen yang ada.
- **Uji:** dua mata kuliah tidak saling terlihat, transaksi tepat di batas WIB, praktikan di dua kelas dihitung satu, keadaan kosong, gagal muat.

## 12. Keputusan yang diperlukan

| Kode | Pertanyaan | Saran |
|---|---|---|
| D1 | Ganti nilai tersimpan menjadi `aslab`/`asprak`/`praktikan`, atau pertahankan nilai lama dan hanya samakan label? | Ganti, dengan skrip migrasi yang diuji coba dulu, sebelum seeder dimasukkan ke Firebase |
| D2 | Setuju pengganti Admin pada bagian 8? | Setuju |
| D3 | Apakah "insert" praktikan/Asprak berarti membuat akun baru? Bagaimana kata sandi awalnya? | Ya, lewat backend dengan tautan atur kata sandi |
| D4 | Apakah Asprak masih boleh membuat kelas? | Tidak; Aslab yang membuat dan menugaskan |
| D5 | Apakah "mengelola presensi" mencakup koreksi manual oleh Asprak? | Jangan ditambahkan sebelum dikonfirmasi pengampu |
| D6 | Filter keuangan dashboard memakai tanggal apa? | Ditagih menurut tanggal tagihan dibuat, lunas menurut tanggal bayar, belum dibayar sebagai posisi saat ini |

K1 (perpindahan Aslab), K3 (kategori atau sentimen), dan K5 (cakupan grace period) sebaiknya dikonfirmasi ke pengampu.

## 13. Batas verifikasi

- Pengujian Rules dan backend hanya di emulator lokal.
- UI tidak diverifikasi pada Android untuk audit ini maupun setelah Tahap 3.
- Pembayaran Duitku Sandbox asli, callback publik, push pada perangkat, dan layanan AI pengajar belum diverifikasi.
- Data proyek Firebase asli tidak diperiksa, jadi jumlah akun `ADMIN` atau NIM ganda di sana belum diketahui.
