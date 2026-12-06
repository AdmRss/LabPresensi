import { FieldValue, type DocumentData, type Firestore, type QueryDocumentSnapshot,
  type QuerySnapshot } from 'firebase-admin/firestore';
import { HttpsError } from 'firebase-functions/v2/https';
import { isDocumentId } from '../notifications/types';
import { classSessions, minuteOf, pendingFreeze, rejectOpenSession, requireAslab, requireCourse, roster,
  sessionLabel as label, writeFreeze, type Freeze } from './access';
import { sessionFinished } from './sessionState';

const ACTIONS = ['assignPraktikan', 'movePraktikan', 'removePraktikan', 'assignAsprak', 'moveAsprak'] as const;
type Action = (typeof ACTIONS)[number];
// Untuk removePraktikan, toKelasId adalah kelas yang pesertanya dikeluarkan.
type Request = { action: Action; memberUid: string; toKelasId: string; fromKelasId?: string; lokasiId?: string };
type Handover = { session: QueryDocumentSnapshot; from: string; to: string };

function parse(input: unknown): Request {
  const data = (input ?? {}) as Partial<Request>;
  const moving = data.action === 'movePraktikan' || data.action === 'moveAsprak';
  if (!ACTIONS.includes(data.action as Action) || !isDocumentId(data.memberUid) || !isDocumentId(data.toKelasId)
      || (moving && (!isDocumentId(data.fromKelasId) || data.fromKelasId === data.toKelasId))
      || (data.lokasiId !== undefined && (data.action !== 'assignAsprak' || !isDocumentId(data.lokasiId)))) {
    throw new HttpsError('invalid-argument', 'Data distribusi tidak valid.');
  }
  return { action: data.action as Action, memberUid: data.memberUid, toKelasId: data.toKelasId,
    ...(moving ? { fromKelasId: data.fromKelasId } : {}), ...(data.lokasiId ? { lokasiId: data.lokasiId } : {}) };
}

function overlaps(a: DocumentData, b: DocumentData) {
  return a.tanggal === b.tanggal && a.jamMulai < b.jamSelesai && a.jamSelesai > b.jamMulai;
}

/**
 * Satu-satunya jalur perubahan peserta dan Asprak oleh Aslab. Jadwal (waktu dan lab) tidak pernah diubah.
 * Dalam satu transaksi: rekap sesi selesai dibekukan, lalu sesi mendatang diserahterimakan bila Asprak berganti.
 */
export async function manageDistribution(db: Firestore, uid: string | undefined, input: unknown) {
  if (!uid) throw new HttpsError('unauthenticated', 'Masuk sebagai Aslab.');
  const request = parse(input);
  const { action, memberUid } = request;
  const asprak = action === 'assignAsprak' || action === 'moveAsprak';

  return db.runTransaction(async tx => {
    const courses = await requireAslab(tx, db, uid);
    const member = await tx.get(db.doc('users/' + memberUid));

    const ids = [request.toKelasId, ...(request.fromKelasId ? [request.fromKelasId] : [])];
    const classes = await tx.getAll(...ids.map(id => db.doc('kelas/' + id)));
    for (const kelas of classes) {
      if (!kelas.exists || kelas.get('archived')) throw new HttpsError('failed-precondition', 'Kelas aktif tidak ditemukan.');
      requireCourse(courses, kelas.get('praktikum'));
    }
    const [to, from] = classes;
    if (from && from.get('praktikum') !== to.get('praktikum')) {
      throw new HttpsError('failed-precondition', 'Pemindahan hanya antarkelas pada mata kuliah yang sama.');
    }
    if (member.get('role') !== (asprak ? 'asprak' : 'praktikan')) {
      throw new HttpsError('failed-precondition', asprak ? 'Pengguna harus berperan Asprak.' : 'Pengguna harus berperan Praktikan.');
    }

    // Perubahan yang akan ditulis ke tiap kelas.
    const changes = new Map<string, { pesertaUids?: string[]; asistenId?: string; lokasiId?: string }>();
    if (action === 'removePraktikan') {
      // Aman diulang. Presensi, izin dan tagihan lama tidak disentuh.
      if (roster(to).includes(memberUid)) changes.set(to.id, { pesertaUids: roster(to).filter(id => id !== memberUid) });
    } else if (action === 'assignPraktikan' || action === 'movePraktikan') {
      if (from && !roster(from).includes(memberUid)) {
        throw new HttpsError('failed-precondition', 'Praktikan tidak terdaftar pada kelas asal.');
      }
      if (!roster(to).includes(memberUid)) {
        // Membaca seluruh kelas mata kuliah juga menyerialkan dua penempatan yang bersamaan.
        const siblings = await tx.get(db.collection('kelas').where('praktikum', '==', to.get('praktikum')));
        const other = siblings.docs.find(row => row.id !== to.id && row.id !== from?.id && !row.get('archived')
          && roster(row).includes(memberUid));
        if (other) {
          throw new HttpsError('failed-precondition',
            `Praktikan sudah terdaftar pada kelas ${other.get('nama')}. Gunakan menu Pindah.`);
        }
        changes.set(to.id, { pesertaUids: [...roster(to), memberUid] });
      }
      if (from) changes.set(from.id, { pesertaUids: roster(from).filter(id => id !== memberUid) });
    } else {
      if (from && from.get('asistenId') !== memberUid) {
        throw new HttpsError('failed-precondition', 'Asprak bukan penanggung jawab kelas asal.');
      }
      // Pemindahan ke kelas yang sudah memiliki Asprak menukar keduanya.
      if (from) changes.set(from.id, { asistenId: to.get('asistenId') || '' });
      if (to.get('asistenId') !== memberUid) changes.set(to.id, { asistenId: memberUid });
      if (request.lokasiId && request.lokasiId !== to.get('lokasiId')) {
        const lab = await tx.get(db.doc('lokasiPraktikum/' + request.lokasiId));
        if (!lab.exists || lab.get('archived') || lab.get('praktikum') !== to.get('praktikum')) {
          throw new HttpsError('failed-precondition', 'Laboratorium harus lab aktif pada mata kuliah kelas ini.');
        }
        changes.set(to.id, { ...changes.get(to.id), lokasiId: request.lokasiId });
      }
    }
    if (!changes.size) return { handedOver: 0, waiting: 0 };

    const freeze: Freeze[] = [];
    const handovers: Handover[] = [];
    let waiting = 0;
    for (const kelas of classes) {
      const change = changes.get(kelas.id);
      // Mengganti lab bawaan saja tidak mengubah daftar peserta atau sesi yang sudah dijadwalkan.
      if (!change || (change.pesertaUids === undefined && change.asistenId === undefined)) continue;
      const sessions = await classSessions(tx, db, kelas.id);
      rejectOpenSession(sessions);
      for (const session of sessions) {
        if (sessionFinished(session.data())) continue;
        if (change.asistenId === undefined || session.get('asistenId') === change.asistenId) continue;
        if (change.asistenId) handovers.push({ session, from: session.get('asistenId'), to: change.asistenId });
        else waiting += 1;
      }
      freeze.push(...await pendingFreeze(tx, db, kelas, sessions));
    }

    // Asprak penerima tidak boleh mendapat dua sesi yang bertabrakan.
    const leaving = new Set(handovers.map(row => row.session.id));
    for (const officer of new Set(handovers.map(row => row.to))) {
      const kept = (await tx.get(db.collection('sesi').where('asistenId', '==', officer))).docs
        .filter(row => !row.get('archived') && row.get('status') !== 'DIBATALKAN' && !leaving.has(row.id))
        .map(row => row.data());
      for (const { session, to: receiver } of handovers) {
        if (receiver !== officer) continue;
        const clash = kept.find(other => overlaps(other, session.data()));
        if (clash) {
          throw new HttpsError('failed-precondition',
            `Jadwal ${label(session.data())} bertabrakan dengan ${label(clash)} milik Asprak penerima.`);
        }
        kept.push(session.data());
      }
    }

    const permits: QuerySnapshot[] = [];
    for (const handover of handovers) {
      permits.push(await tx.get(db.collection('izin').where('sesiId', '==', handover.session.id)));
    }

    // Pindahkan reservasi menit milik Asprak lama ke Asprak baru. Lepas semua dahulu agar pertukaran aman.
    const days = new Map<string, { sesiId: string; minutes: string }>();
    const registered = handovers.filter(row => row.session.get('jadwalTerdaftar'));
    for (const { session, from: previous, to: next } of registered) {
      for (const officer of [previous, next]) {
        const path = `users/${officer}/jadwalSesi/${session.get('tanggal')}`;
        if (days.has(path)) continue;
        days.set(path, { sesiId: session.id,
          minutes: (await tx.get(db.doc(path))).get('minutes') ?? '0'.repeat(24 * 60) });
      }
    }
    for (const [officerKey, bit] of [['from', '0'], ['to', '1']] as const) {
      for (const handover of registered) {
        const session = handover.session.data();
        const day = days.get(`users/${handover[officerKey]}/jadwalSesi/${session.tanggal}`)!;
        const start = minuteOf(session.jamMulai), end = minuteOf(session.jamSelesai);
        day.minutes = day.minutes.slice(0, start) + bit.repeat(end - start) + day.minutes.slice(end);
        day.sesiId = handover.session.id;
      }
    }

    const now = FieldValue.serverTimestamp();
    writeFreeze(tx, db, freeze, now);
    handovers.forEach((handover, index) => {
      tx.update(handover.session.ref, { asistenId: handover.to });
      for (const row of permits[index].docs) tx.update(row.ref, { asistenId: handover.to });
    });
    for (const [path, day] of days) tx.set(db.doc(path), { ...day, updatedAt: now });
    for (const kelas of classes) {
      const change = changes.get(kelas.id);
      if (change) tx.update(kelas.ref, change);
    }
    return { handedOver: handovers.length, waiting };
  });
}
