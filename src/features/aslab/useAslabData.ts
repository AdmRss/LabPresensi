import { useEffect, useState } from 'react';

import { subscribeLocations } from '@/features/kelola/kelolaService';
import type { AppUser, Kelas } from '@/types';
import { subscribeManagedClasses, subscribeOfferings, subscribeUsers, type LabRecord, type Offering } from './aslabService';

export type AslabData = {
  courses: string[];
  classes: Kelas[];
  labs: LabRecord[];
  offerings: Offering[];
  praktikan: AppUser[];
  asprak: AppUser[];
};

/** Data administrasi dalam lingkup Aslab, diperbarui langsung dari Firestore. */
export function useAslabData(courses: string[]) {
  const [classes, setClasses] = useState<Kelas[]>();
  const [labs, setLabs] = useState<LabRecord[]>();
  const [offerings, setOfferings] = useState<Offering[]>();
  const [praktikan, setPraktikan] = useState<AppUser[]>();
  const [asprak, setAsprak] = useState<AppUser[]>();
  const [error, setError] = useState('');

  useEffect(() => {
    const stops = [
      subscribeManagedClasses(courses, setClasses, setError),
      subscribeOfferings(courses, setOfferings, setError),
      subscribeLocations(rows => setLabs(rows.filter(lab => courses.includes(lab.praktikum ?? ''))), setError),
      subscribeUsers('praktikan', setPraktikan, setError),
      subscribeUsers('asprak', setAsprak, setError),
    ];
    return () => stops.forEach(stop => stop());
  }, [courses]);

  const data: AslabData | undefined = classes && labs && offerings && praktikan && asprak
    ? { courses, classes, labs, offerings, praktikan, asprak } : undefined;
  return { data, error };
}
