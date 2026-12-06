import { Timestamp, type DocumentData, type Firestore, type QueryDocumentSnapshot } from 'firebase-admin/firestore';
import { HttpsError } from 'firebase-functions/v2/https';
import { requireAslab } from '../distribution/access';
import { sessionFinished } from '../distribution/sessionState';
import { isDocumentId } from '../notifications/types';
import { scheduledInstant } from '../notifications/scheduleChanged';
import type { PaymentCollections } from '../payments/fines';
import { periodWib, todayWibKey, type DashboardRange } from './period';

type Money = { count: number; amount: number };
const money = (): Money => ({ count: 0, amount: 0 });
function add(total: Money, amount: unknown) {
  total.count += 1;
  total.amount += typeof amount === 'number' ? amount : 0;
}
const millis = (value: unknown) => value instanceof Timestamp ? value.toMillis() : null;

const SCHEDULE_LIMIT = 50;
const HISTORY_LIMIT = 30;
const FINANCE_LIMIT = 50;

const startOf = (session: DocumentData) => scheduledInstant(session, 'startAt', 'jamMulai') ?? 0;
const sessionRef = (row: QueryDocumentSnapshot) => ({ sesiId: row.id, praktikum: row.get('praktikum'),
  kelasNama: row.get('kelasNama'), lab: row.get('lab'), tanggal: row.get('tanggal'),
  jamMulai: row.get('jamMulai'), jamSelesai: row.get('jamSelesai') });

function stateOf(session: DocumentData, now: number) {
  if (session.status === 'DIBUKA') return 'berlangsung' as const;
  if (session.status === 'DITUTUP') return 'selesai' as const;
  if (session.status === 'DIBATALKAN') return 'dibatalkan' as const;
  return sessionFinished(session, now) ? 'tidak-dibuka' as const : 'akan-datang' as const;
}

async function progress(db: Firestore, classes: QueryDocumentSnapshot[], session: QueryDocumentSnapshot) {
  const [snapshot, attended, leave] = await Promise.all([
    db.doc('pesertaSesi/' + session.id).get(),
    db.collection('presensi').where('sesiId', '==', session.id).get(),
    db.collection('izin').where('sesiId', '==', session.id).get(),
  ]);
  const kelas = classes.find(row => row.id === session.get('kelasId'));
  const members: string[] = (snapshot.exists ? snapshot : kelas)?.get('pesertaUids') ?? [];
  const excused = new Set(leave.docs.filter(row => row.get('status') === 'DITERIMA').map(row => row.get('praktikanUid')));
  const present = attended.docs.filter(row => !excused.has(row.get('praktikanUid')));
  return { ...sessionRef(session), peserta: members.length, hadir: present.length,
    terlambat: present.filter(row => row.get('statusKeterlambatan') === 'TERLAMBAT').length, izin: excused.size };
}

function billState(bill: QueryDocumentSnapshot) {
  if (bill.get('reviewRequired') === true) return 'tinjau' as const;
  if (bill.get('waivedByLeave') || bill.get('statusPembayaran') === 'waived') return 'dibebaskan' as const;
  const status = bill.get('statusPembayaran');
  return status === 'success' ? 'lunas' as const : status === 'failed' ? 'gagal' as const : 'menunggu' as const;
}

async function inBatches(db: Firestore, collection: string, field: string, values: string[]) {
  const rows: QueryDocumentSnapshot[] = [];
  for (let index = 0; index < values.length; index += 30) {
    rows.push(...(await db.collection(collection).where(field, 'in', values.slice(index, index + 30)).get()).docs);
  }
  return rows;
}

/**
 * Ringkasan untuk Aslab, dihitung backend dari data transaksi yang tersimpan dan dibatasi pada
 * mata kuliah tanggung jawab pemanggil.
 * - Diterbitkan: tagihan dengan createdAt pada periode.
 * - Diterima: transaksi terverifikasi berhasil dengan paidAt pada periode.
 * - Belum dibayar: posisi saat ini, tanpa tagihan yang dibebaskan.
 */
export async function getAslabDashboard(db: Firestore, paths: PaymentCollections, uid: string | undefined,
  input: unknown, now = Date.now()) {
  if (!uid) throw new HttpsError('unauthenticated', 'Masuk sebagai Aslab.');
  const data = (input ?? {}) as { range?: unknown; date?: unknown };
  const range = (data.range ?? 'day') as DashboardRange;
  const period = periodWib(range, typeof data.date === 'string' ? data.date : todayWibKey(now));
  if (!period) throw new HttpsError('invalid-argument', 'Periode dashboard tidak valid.');
  const courses = await db.runTransaction(tx => requireAslab(tx, db, uid));

  const classes = await inBatches(db, 'kelas', 'praktikum', courses);
  const activeClasses = classes.filter(row => !row.get('archived'));
  const sessions = (await inBatches(db, 'sesi', 'praktikum', courses)).filter(row => !row.get('archived'));
  const inPeriod = (value: number | null) => value !== null && value >= period.start && value < period.end;
  const planned = sessions.filter(row => inPeriod(scheduledInstant(row.data(), 'startAt', 'jamMulai')));
  const open = sessions.filter(row => row.get('status') === 'DIBUKA');

  const openProgress = await Promise.all(open.map(session => progress(db, classes, session)));

  // Status tiap lab memakai seluruh jadwal, bukan hanya periode terpilih, agar "berikutnya" selalu terisi.
  const labs = (await inBatches(db, 'lokasiPraktikum', 'praktikum', courses))
    .filter(row => !row.get('archived') && typeof row.get('nama') === 'string')
    .sort((a, b) => a.get('nama').localeCompare(b.get('nama'), 'id'))
    .map(lab => {
      const here = sessions.filter(row => row.get('lokasiId') === lab.id)
        .sort((a, b) => startOf(a.data()) - startOf(b.data()));
      const next = here.find(row => stateOf(row.data(), now) === 'akan-datang');
      return { id: lab.id, nama: lab.get('nama') as string, praktikum: lab.get('praktikum') as string,
        latitude: lab.get('latitude') ?? null, longitude: lab.get('longitude') ?? null,
        radiusMeters: lab.get('radiusMeters') ?? null, gracePeriodMinutes: lab.get('gracePeriodMinutes') ?? null,
        berlangsung: here.filter(row => row.get('status') === 'DIBUKA').map(sessionRef),
        berikutnya: next ? sessionRef(next) : null };
    });

  const ordered = [...planned].sort((a, b) => startOf(a.data()) - startOf(b.data()));
  const upcoming = ordered.filter(row => ['berlangsung', 'akan-datang'].includes(stateOf(row.data(), now)));
  const past = ordered.filter(row => ['selesai', 'tidak-dibuka', 'dibatalkan'].includes(stateOf(row.data(), now))).reverse();
  const held = planned.filter(row => row.get('status') !== 'DIBATALKAN');
  const schedule = upcoming.slice(0, SCHEDULE_LIMIT).map(row => ({ ...sessionRef(row), state: stateOf(row.data(), now) }));
  const history = await Promise.all(past.slice(0, HISTORY_LIMIT)
    .map(async row => ({ ...await progress(db, classes, row), state: stateOf(row.data(), now) })));

  const classIds = classes.map(row => row.id);
  const [bills, leaves] = await Promise.all([
    inBatches(db, paths.bills, 'kelasId', classIds),
    inBatches(db, 'izin', 'kelasId', classIds),
  ]);
  const billIds = new Set(bills.map(row => row.id));
  const cancelled = new Set(sessions.filter(row => row.get('status') === 'DIBATALKAN').map(row => row.id));

  const issued = money(), issuedWaived = money(), outstanding = money();
  const entries: { id: string; jenis: 'terbit' | 'diterima'; waktu: number; nominal: number;
    status: ReturnType<typeof billState>; simulasi: boolean; bill: QueryDocumentSnapshot }[] = [];
  let reviewRequired = 0;
  for (const bill of bills) {
    const waived = Boolean(bill.get('waivedByLeave')) || bill.get('statusPembayaran') === 'waived';
    if (inPeriod(millis(bill.get('createdAt')))) {
      entries.push({ id: 'tagihan-' + bill.id, jenis: 'terbit', waktu: millis(bill.get('createdAt'))!,
        nominal: bill.get('nominal') ?? 0, status: billState(bill), simulasi: false, bill });
      add(issued, bill.get('nominal'));
      if (waived) add(issuedWaived, bill.get('nominal'));
    }
    if (!waived && ['pending', 'failed'].includes(bill.get('statusPembayaran'))) add(outstanding, bill.get('nominal'));
    if (bill.get('reviewRequired') === true) reviewRequired += 1;
  }

  const paid = (await db.collection(paths.payments)
    .where('paidAt', '>=', Timestamp.fromMillis(period.start))
    .where('paidAt', '<', Timestamp.fromMillis(period.end)).get()).docs
    .filter(row => row.get('status') === 'success' && billIds.has(row.get('tagihanId')));
  const received = money(), simulated = money();
  const paidBills = new Set<string>();
  let duplicatePayments = 0;
  for (const transaction of paid) {
    const bill = bills.find(row => row.id === transaction.get('tagihanId'))!;
    entries.push({ id: 'bayar-' + transaction.id, jenis: 'diterima', waktu: millis(transaction.get('paidAt'))!,
      nominal: transaction.get('nominal') ?? 0, status: billState(bill), simulasi: transaction.id.startsWith('mock-'), bill });
    add(received, transaction.get('nominal'));
    if (transaction.id.startsWith('mock-')) add(simulated, transaction.get('nominal'));
    if (paidBills.has(transaction.get('tagihanId'))) duplicatePayments += 1;
    paidBills.add(transaction.get('tagihanId'));
  }

  entries.sort((a, b) => b.waktu - a.waktu);
  const shown = entries.slice(0, FINANCE_LIMIT);
  const payers = [...new Set<string>(shown.map(row => row.bill.get('praktikanUid')).filter(isDocumentId))];
  const profiles = payers.length ? await db.getAll(...payers.map(id => db.doc('users/' + id))) : [];
  const names = new Map(profiles.map(row => [row.id, row.get('nama') as string | undefined]));
  const ledger = shown.map(({ bill, ...row }) => ({ ...row, nama: names.get(bill.get('praktikanUid')) ?? 'Praktikan',
    praktikum: (bill.get('praktikum') ?? bill.get('sesiLabel') ?? '') as string,
    kelasNama: (classes.find(item => item.id === bill.get('kelasId'))?.get('nama') ?? '') as string }));

  return {
    range, from: period.from, to: period.to, generatedAt: now, courses,
    activity: {
      lab: labs.length,
      kelas: activeClasses.length,
      kelasTanpaAsprak: activeClasses.filter(row => !row.get('asistenId')).length,
      asprak: new Set(activeClasses.map(row => row.get('asistenId')).filter(Boolean)).size,
      praktikan: new Set(activeClasses.flatMap(row => row.get('pesertaUids') ?? [])).size,
      sesiDijadwalkan: held.length,
      sesiSelesai: held.filter(row => sessionFinished(row.data(), now)).length,
      sesiDibuka: openProgress,
      izinMenunggu: leaves.filter(row => row.get('status') === 'MENUNGGU' && !cancelled.has(row.get('sesiId'))).length,
    },
    finance: { issued, issuedWaived, received, simulated, outstanding, reviewRequired, duplicatePayments,
      history: ledger, historyTotal: entries.length },
    labs,
    schedule, scheduleTotal: upcoming.length,
    history, historyTotal: past.length,
  };
}
