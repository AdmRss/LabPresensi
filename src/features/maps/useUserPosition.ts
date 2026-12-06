import * as Location from 'expo-location';
import { useCallback, useEffect, useRef, useState } from 'react';

/** Posisi pengguna diikuti selama halaman Peta terpasang, lalu pemantauan dilepas saat ditinggalkan. */
export function useUserPosition() {
  const [position, setPosition] = useState<[number, number]>();
  const [status, setStatus] = useState('Lokasi belum aktif.');
  const subscription = useRef<Location.LocationSubscription | null>(null);
  const mounted = useRef(true);
  const starting = useRef(false);

  const watchPosition = useCallback(async () => {
    if (starting.current || subscription.current) return;
    starting.current = true;
    try {
      setStatus('Mencari posisi…');
      const watch = await Location.watchPositionAsync(
        { accuracy: Location.Accuracy.Balanced, distanceInterval: 5, timeInterval: 3000 },
        update => {
          setPosition([update.coords.longitude, update.coords.latitude]);
          setStatus('Posisi Anda diperbarui.');
        },
        () => setStatus('Posisi tidak dapat diperbarui. Periksa layanan lokasi.'),
      );
      // Halaman bisa sudah ditinggalkan selagi izin atau GPS ditunggu.
      if (mounted.current) subscription.current = watch;
      else watch.remove();
    } catch {
      setStatus('Gagal mengambil posisi. Pastikan layanan lokasi aktif.');
    } finally {
      starting.current = false;
    }
  }, []);

  useEffect(() => {
    mounted.current = true;
    // Izin yang sudah diberikan langsung dipakai tanpa memunculkan dialog baru.
    Location.getForegroundPermissionsAsync().then(permission => {
      if (permission.granted && mounted.current) void watchPosition();
    }).catch(() => {});
    return () => {
      mounted.current = false;
      subscription.current?.remove();
      subscription.current = null;
    };
  }, [watchPosition]);

  async function enable() {
    try {
      const permission = await Location.requestForegroundPermissionsAsync();
      if (permission.granted) await watchPosition();
      else setStatus(permission.canAskAgain
        ? 'Izin lokasi ditolak.'
        : 'Izin lokasi diblokir. Aktifkan lewat pengaturan perangkat.');
    } catch {
      setStatus('Izin lokasi tidak dapat diperiksa.');
    }
  }

  return { position, status, enable };
}
