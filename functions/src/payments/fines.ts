import { FieldValue, Timestamp, type DocumentData, type Firestore, type Transaction } from 'firebase-admin/firestore';
import { isDocumentId } from '../notifications/types';
import { scheduledInstant } from '../notifications/scheduleChanged';

export type PaymentCollections = { bills: string; payments: string };
export type FinePolicy = { graceMinutes: number; amount: number };
export type PolicyReader = (tx: Transaction, session: DocumentData, recordedAt: Timestamp) => Promise<FinePolicy>;

export function positiveRupiah(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value > 0;
}

export function assessAttendance(start: Timestamp, recorded: Timestamp, policy: FinePolicy) {
  if (!Number.isSafeInteger(policy.graceMinutes) || policy.graceMinutes < 0 || !positiveRupiah(policy.amount)) {
    throw new Error('Kebijakan denda belum valid.');
  }
  const seconds = recorded.seconds - start.seconds - policy.graceMinutes * 60;
  const nanos = recorded.nanoseconds - start.nanoseconds;
  const late = seconds > 0 || (seconds === 0 && nanos > 0);
  const lateMs = late ? Math.ceil(seconds * 1000 + nanos / 1e6) : 0;
  return { statusKeterlambatan: late ? 'TERLAMBAT' : 'TEPAT_WAKTU', durasiLewatToleransiMs: lateMs,
    graceMinutes: policy.graceMinutes, waktuMulai: start };
}

export function createFineIfLate(db: Firestore, paths: PaymentCollections, readPolicy: PolicyReader, attendanceId: string) {
  const attendance = db.collection('presensi').doc(attendanceId);
  const bill = db.collection(paths.bills).doc(attendanceId);
  return db.runTransaction(async tx => {
    const snapshot = await tx.get(attendance);
    const row = snapshot.data();
    if (!row || row.statusKeterlambatan) return;
    if (!isDocumentId(row.sesiId) || !isDocumentId(row.praktikanUid) ||
      attendanceId !== row.sesiId + '_' + row.praktikanUid) throw new Error('Relasi presensi tidak valid.');
    const leave = await tx.get(db.collection('izin').doc(attendanceId));
    if (leave.get('status') === 'DITERIMA') return;
    const session = (await tx.get(db.collection('sesi').doc(row.sesiId))).data();
    if (!session) throw new Error('Sesi presensi tidak tersedia.');
    const startMs = scheduledInstant(session, 'startAt', 'jamMulai');
    // Old attendance records have a client clock string. Firestore creation time is server-owned.
    const recorded = row.recordedAt ?? snapshot.createTime;
    if (startMs === null || !(recorded instanceof Timestamp)) throw new Error('Waktu presensi/sesi belum valid.');
    const start = session.startAt instanceof Timestamp ? session.startAt : Timestamp.fromMillis(startMs);
    const policy = await readPolicy(tx, session, recorded);
    const assessment = assessAttendance(start, recorded, policy);
    const late = assessment.statusKeterlambatan === 'TERLAMBAT';
    tx.update(attendance, { ...assessment, tagihanId: late ? bill.id : null });
    if (late) {
      const now = FieldValue.serverTimestamp();
      tx.create(bill, { praktikanUid: row.praktikanUid, sesiId: row.sesiId, presensiId: attendanceId,
        sesiLabel: session.praktikum || row.sesiId, kelasId: row.kelasId, lokasiId: session.lokasiId ?? null,
        nominal: policy.amount, tanggalTagihan: now, createdAt: now, updatedAt: now, statusPembayaran: 'pending',
        recordedAt: recorded, ...assessment });
    }
  });
}
