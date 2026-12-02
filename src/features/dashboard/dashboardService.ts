import { collection, onSnapshot, query, where, type Unsubscribe } from 'firebase/firestore';

import { db } from '@/lib/firebase';
import { readPresensi } from '@/features/jadwal/services/jadwalService';
import type { Presensi } from '@/types';

export function subscribeAsistenAttendance(
  uid: string,
  onData: (rows: Presensi[]) => void,
  onError: (error: unknown) => void,
): Unsubscribe {
  if (!uid) {
    onData([]);
    return () => {};
  }

  return onSnapshot(
    query(collection(db, 'presensi'), where('asistenId', '==', uid)),
    { includeMetadataChanges: true },
    snapshot => {
      if (snapshot.metadata.hasPendingWrites) return;
      onData(snapshot.docs
        .map(row => readPresensi(row.data()))
        .sort((a, b) => b.timestamp.localeCompare(a.timestamp)));
    },
    onError,
  );
}
