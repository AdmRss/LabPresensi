import { inspectLocation, type LabArea } from '../../../../functions/src/attendance/geo';
import { createPresensi } from '@/features/jadwal/services/jadwalService';
import type { AppUser } from '@/types';
import { getCurrentLocation } from './locationService';

export async function checkAttendance(sesiId: string, user: AppUser, lab: LabArea, save: boolean) {
  const sample = await getCurrentLocation();
  const { inside } = inspectLocation(sample, lab);
  const result = save && inside ? await createPresensi(sesiId, user, sample) : undefined;
  return { sample, result };
}
