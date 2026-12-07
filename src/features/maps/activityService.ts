import { collection, onSnapshot } from 'firebase/firestore';

import { db } from '@/lib/firebase';
import { mapFirebaseError } from '@/utils/firebaseError';
import type { Activity } from './labActivity';

/** Ringkasan jadwal per lab yang disusun backend dari data sesi. */
export function subscribeLabActivity(onData: (rows: Activity[]) => void, onError: (message: string) => void) {
  return onSnapshot(collection(db, 'aktivitasLab'),
    snapshot => onData(snapshot.docs.map(row => {
      const data = row.data();
      return { ...data, startAt: data.startAt?.toMillis() ?? 0, endAt: data.endAt?.toMillis() ?? 0 } as Activity;
    })),
    error => onError(mapFirebaseError(error)));
}
