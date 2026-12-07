import { Timestamp, type Firestore } from 'firebase-admin/firestore';
import { scheduledInstant } from '../notifications/scheduleChanged';

/**
 * Ringkasan jadwal per lab untuk Peta. Hanya berisi data jadwal umum: tanpa peserta, Asprak, atau rekap,
 * sehingga boleh dibaca semua pengguna masuk tanpa membuka dokumen sesi.
 * Membaca sesi terbaru, bukan isi event, agar event yang datang tidak berurutan tetap menghasilkan data akhir.
 */
export async function projectLabActivity(db: Firestore, sesiId: string) {
  const target = db.doc('aktivitasLab/' + sesiId);
  await db.runTransaction(async tx => {
    const session = await tx.get(db.doc('sesi/' + sesiId));
    const data = session.data();
    const start = data ? scheduledInstant(data, 'startAt', 'jamMulai') : null;
    const end = data ? scheduledInstant(data, 'endAt', 'jamSelesai') : null;
    if (!data || data.archived || data.status === 'DITUTUP' || data.status === 'DIBATALKAN'
        || !data.lokasiId || start === null || end === null) {
      tx.delete(target);
      return;
    }
    tx.set(target, { sesiId, lokasiId: data.lokasiId, praktikum: data.praktikum, kelasNama: data.kelasNama,
      tanggal: data.tanggal, jamMulai: data.jamMulai, jamSelesai: data.jamSelesai, status: data.status,
      startAt: Timestamp.fromMillis(start), endAt: Timestamp.fromMillis(end) });
  });
}
