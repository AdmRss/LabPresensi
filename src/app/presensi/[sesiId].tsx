import { Redirect, useLocalSearchParams } from 'expo-router';
import { ScreenState } from '@/components/Interface';
import { useAuth } from '@/features/auth/AuthContext';
import AttendanceScreen from '@/features/attendance/screen/AttendanceScreen';

export default function PresensiRoute() {
  const { sesiId } = useLocalSearchParams<{ sesiId: string }>();
  const { user, loading } = useAuth();
  if (loading) return <ScreenState title="Memuat akun…" loading />;
  if (user?.role !== 'praktikan' || typeof sesiId !== 'string') return <Redirect href="/" />;
  return <AttendanceScreen key={user.uid + '/' + sesiId} sesiId={sesiId} user={user} />;
}
