// Perhitungan Peta tanpa dependensi UI atau Firebase agar dapat diuji.
export type Activity = {
  sesiId: string; lokasiId: string; praktikum: string; kelasNama: string; tanggal: string;
  jamMulai: string; jamSelesai: string; status: string; startAt: number; endAt: number;
};

export type Point = { id: string; nama: string; latitude?: number; longitude?: number };

/** Lab dengan koordinat sama digabung menjadi satu penanda agar semuanya tetap dapat dipilih. */
export function groupMarkers<T extends Point>(labs: T[]) {
  const groups = new Map<string, { key: string; lngLat: [number, number]; labs: T[] }>();
  for (const lab of labs) {
    if (typeof lab.latitude !== 'number' || typeof lab.longitude !== 'number') continue;
    const key = lab.latitude.toFixed(6) + ',' + lab.longitude.toFixed(6);
    const group = groups.get(key);
    if (group) group.labs.push(lab);
    else groups.set(key, { key, lngLat: [lab.longitude, lab.latitude], labs: [lab] });
  }
  return [...groups.values()];
}

/** Pandangan awal Peta yang memuat semua penanda. Titik cadangan dipakai bila belum ada koordinat. */
export function initialView(points: [number, number][], fallback: [number, number]) {
  if (!points.length) return { center: fallback, zoom: 16 };
  const longitudes = points.map(point => point[0]), latitudes = points.map(point => point[1]);
  const west = Math.min(...longitudes), east = Math.max(...longitudes);
  const south = Math.min(...latitudes), north = Math.max(...latitudes);
  // Rentang di bawah sekitar 200 m memakai zoom tetap agar tidak diperbesar berlebihan.
  if (east - west < 0.002 && north - south < 0.002) {
    return { center: [(west + east) / 2, (south + north) / 2] as [number, number], zoom: 16 };
  }
  return { bounds: [west, south, east, north] as [number, number, number, number],
    padding: { top: 96, right: 48, bottom: 48, left: 48 } };
}

/**
 * Kegiatan "sedang berlangsung" adalah sesi yang dibuka Asprak. "Berikutnya" adalah jadwal terdekat
 * yang belum dibuka dan belum lewat jam selesainya.
 */
export function labSchedule(activities: Activity[], lokasiId: string, now: number) {
  const own = activities.filter(row => row.lokasiId === lokasiId).sort((a, b) => a.startAt - b.startAt);
  return {
    current: own.filter(row => row.status === 'DIBUKA'),
    next: own.find(row => row.status === 'BELUM_DIBUKA' && row.endAt > now),
  };
}
