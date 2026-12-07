import { useEffect, useState } from 'react';
import { StyleSheet, View } from 'react-native';

import { AccountProfile } from '@/components/AccountProfile';
import { Notice, ScreenState, Segments } from '@/components/Interface';
import { space } from '@/constants/design';
import { AslabDashboardTab } from '@/features/aslab/AslabDashboardTab';
import { AslabKelola } from '@/features/aslab/AslabKelola';
import { subscribeAslabScope } from '@/features/aslab/aslabService';
import { useAuth } from '@/features/auth/AuthContext';
import { MapsTab } from '@/features/maps/MapsTab';

const TABS = [
  { key: 'BERANDA', label: 'Beranda', symbol: { ios: 'house', android: 'home', web: 'home' } },
  { key: 'KELOLA', label: 'Kelola', symbol: { ios: 'person.3', android: 'groups', web: 'groups' } },
  { key: 'PETA', label: 'Peta', symbol: { ios: 'map', android: 'map', web: 'map' } },
  { key: 'PROFIL', label: 'Profil', symbol: { ios: 'person', android: 'person', web: 'person' } },
] as const;

export function AslabTabs() {
  const { user } = useAuth();
  const [activeTab, setActiveTab] = useState<(typeof TABS)[number]['key']>('BERANDA');
  const [courses, setCourses] = useState<string[]>();
  const [scopeError, setScopeError] = useState('');
  const uid = user?.uid;
  useEffect(() => uid ? subscribeAslabScope(uid, setCourses, setScopeError) : undefined, [uid]);

  if (!user) return null;

  return (
    <View style={styles.container}>
      <View style={styles.container}>
        {activeTab === 'PROFIL' ? <AccountProfile user={user} />
          : activeTab === 'PETA' ? <MapsTab />
            : scopeError ? <View style={styles.message}><Notice message={scopeError} /></View>
              : !courses ? <ScreenState title="Memuat tanggung jawab Aslab…" loading />
                : !courses.length ? (
                  <View style={styles.message}>
                    <ScreenState title="Belum ada mata kuliah tanggung jawab"
                      description="Tanggung jawab Aslab ditetapkan lewat provisioning tepercaya oleh pengelola sistem." />
                  </View>
                ) : activeTab === 'BERANDA' ? <AslabDashboardTab /> : <AslabKelola courses={courses} />}
      </View>
      <Segments items={TABS} selected={activeTab} onChange={setActiveTab} placement="bottom" label="Navigasi Aslab" />
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1 },
  message: { padding: space.gutter },
});
