import { FieldValue, Timestamp, type DocumentData, type Firestore, type Transaction } from 'firebase-admin/firestore';
import { isDocumentId } from '../notifications/types';
import { scheduledInstant } from '../notifications/scheduleChanged';

export type PaymentCollections = { bills: string; payments: string };
export type FinePolicy = { graceMinutes: number; amount: number };
export type PolicyReader = (tx: Transaction, session: DocumentData, recordedAt: Timestamp) => Promise<FinePolicy | null>;

export function positiveRupiah(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value > 0;
}

function validGraceMinutes(value: unknown): value is number {
  return typeof value === 'number' && value >= 0 && Number.isSafeInteger(Math.round(value * 60_000_000));
}

export function createLabPolicyReader(db: Firestore, readAmount: () => string): PolicyReader {
  return async (tx, session) => {
    const configuredAmount = readAmount().trim();
    const amount = Number(configuredAmount);
    if (!/^\d+$/.test(configuredAmount) || !positiveRupiah(amount) || !isDocumentId(session.lokasiId)) return null;

    const location = await tx.get(db.collection('lokasiPraktikum').doc(session.lokasiId));
    const graceMinutes = location.get('gracePeriodMinutes');
    if (!validGraceMinutes(graceMinutes)) return null;
    return { graceMinutes, amount };
  };
}

export function assessAttendance(start: Timestamp, recorded: Timestamp, policy: FinePolicy) {
  if (!validGraceMinutes(policy.graceMinutes) || !positiveRupiah(policy.amount)) {
    throw new Error('Kebijakan denda belum valid.');
  }
  // Firestore stores timestamps with microsecond precision.
  const graceMicros = Math.round(policy.graceMinutes * 60_000_000);
  const seconds = recorded.seconds - start.seconds - Math.floor(graceMicros / 1_000_000);
  const nanos = recorded.nanoseconds - start.nanoseconds - (graceMicros % 1_000_000) * 1_000;
  const lateMs = Math.max(0, Math.ceil(seconds * 1000 + nanos / 1e6));
  return { statusKeterlambatan: lateMs > 0 ? 'TERLAMBAT' : 'TEPAT_WAKTU', durasiLewatToleransiMs: lateMs,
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
    if (!policy) return 'policy-unavailable';
    const assessment = assessAttendance(start, recorded, policy);
    const late = assessment.statusKeterlambatan === 'TERLAMBAT';
    tx.update(attendance, { ...assessment, tagihanId: late ? bill.id : null });
    if (late) {
      const now = FieldValue.serverTimestamp();
      tx.create(bill, { praktikanUid: row.praktikanUid, sesiId: row.sesiId, presensiId: attendanceId,
        sesiLabel: session.praktikum || row.sesiId, praktikum: session.praktikum ?? null, kelasId: row.kelasId, lokasiId: session.lokasiId ?? null,
        nominal: policy.amount, tanggalTagihan: now, createdAt: now, updatedAt: now, statusPembayaran: 'pending',
        recordedAt: recorded, ...assessment });
    }
  });
}
