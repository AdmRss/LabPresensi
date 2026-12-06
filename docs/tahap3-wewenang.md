# Tahap 3: pembagian wewenang dan distribusi

## Asumsi "pindah Aslab"

Requirement Sprint 4 menulis "perpindahan praktikan dan aslab nya saja". Tim menafsirkannya sebagai **perpindahan penugasan Asprak** dari satu laboratorium ke laboratorium lain, dalam mata kuliah dan kewenangan Aslab yang bersangkutan.

Ini **asumsi** atas kemungkinan salah ketik pada requirement asli. Ketentuan ini **belum dikonfirmasi oleh asprak pengampu**. Perpindahan penugasan Aslab, dan pemindahan Asprak ke bawah Aslab lain, tidak diimplementasikan.

Di aplikasi, kelompok praktikan dan Asprak dalam satu laboratorium diwakili oleh dokumen kelas (`kelas`).

## Wewenang

| Peran | Dapat mengubah |
|---|---|
| Aslab | Pada mata kuliah tanggung jawabnya: penyelenggaraan, kelas, lab, peserta, dan Asprak. Pemindahan hanya antarkelas dalam mata kuliah yang sama |
| Asprak | Sesi, rekap, dan izin untuk penugasannya. Daftar peserta hanya dapat dilihat |
| Praktikan | Presensi, izin, dan tagihan miliknya. Hanya membaca kelas yang diikutinya |

Tidak ada peran Admin. Katalog mata kuliah (`mataKuliah`), akun Aslab/Asprak awal, dan lingkup Aslab (`lingkupAslab/{uid}`) ditetapkan lewat provisioning tepercaya (`scripts/provision.cjs`). Aslab tidak dapat memperluas lingkupnya sendiri, dan Aslab tanpa mata kuliah tidak dapat mengubah apa pun.

## Perubahan distribusi

Semua perubahan peserta dan Asprak oleh Aslab berjalan lewat callable `manageDistribution` dalam satu transaksi. Waktu dan lokasi jadwal tidak diubah.

- **Sesi masih dibuka:** perubahan pada kelas tersebut ditolak sampai Asprak menutupnya.
- **Sesi selesai** (ditutup, atau jam rencananya lewat tanpa dibuka): daftar peserta disalin ke `pesertaSesi/{sesiId}` sebelum perubahan. Sesi dan rekapnya tetap milik Asprak sebelumnya, termasuk keputusan izin yang masih menunggu.
- **Sesi mendatang saat Asprak berganti:** sesi, izinnya, dan reservasi jadwal diserahterimakan. Perubahan ditolak bila jadwal Asprak penerima bertabrakan.
- **Kelas menjadi tanpa Asprak:** sesi mendatangnya menunggu pengganti dan ikut diserahterimakan saat Aslab menugaskan Asprak baru.
- **Sesi baru:** salinan peserta dibuat saat sesi dibuka.

## Data lama

- Sesi lama tanpa salinan tetap mengikuti daftar kelas sampai ada perubahan distribusi pertama, yang membekukannya.
- Sesi tertutup yang Aspraknya sudah berbeda dengan kelas sejak sebelum perubahan ini tidak ditebak pesertanya. Rekapnya hanya menampilkan catatan presensi dan izin, disertai keterangan.

## Sebelum dipakai pada data asli (deployment terpisah)

1. Rules, Functions, dan aplikasi harus dirilis bersamaan. Aplikasi versi lama akan ditolak.
2. Data lama dimigrasikan dari empat peran ke tiga peran. `scripts/migrate-roles.cjs` saat ini sengaja hanya berjalan pada emulator; menjalankannya pada data asli memerlukan persetujuan dan penyesuaian terpisah.
3. Lingkup tiap Aslab dan mata kuliah pada lab yang belum memilikinya ditetapkan lewat provisioning.
4. Nama mata kuliah pada katalog, lab, kelas, dan lingkup Aslab harus sama persis.

## Demo singkat (emulator lokal)

Jalankan emulator dan seeder sesuai [panduan lokal](duitku-sandbox-windows.md). Seeder menetapkan `aslab1` pada PBP (kelas A, B, C), `aslab2` pada Basis Data (kelas D, E), dan membiarkan `aslab3` tanpa penugasan. Kata sandi mengikuti file CSV.

1. Masuk `aslab3`: tampil "Belum ada mata kuliah tanggung jawab".
2. Masuk `aslab1`: hanya lab dan kelas PBP yang tampil. Masuk `aslab2`: hanya Basis Data.
3. Masuk Asprak `ikrar`, buka sesi IF-A. Sebagai `aslab1`, coba pindahkan praktikan IF-A: ditolak karena sesi masih dibuka.
4. Tutup sesi, pindahkan praktikan dari IF-A ke IF-B. Rekap sesi IF-A tetap sama; jadwal praktikan berpindah.
5. Pindahkan Asprak IF-A ke IF-B (bertukar). Sesi selesai tetap pada Asprak lama; sesi mendatang berpindah. Jika jadwal bertabrakan, pemindahan ditolak dengan alasannya.
