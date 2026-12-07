import { useState } from 'react';
import { ScrollView, StyleSheet, View } from 'react-native';

import { Action, Notice, ScreenState } from '@/components/Interface';
import { space } from '@/constants/design';
import { AslabAsprakTab } from './AslabAsprakTab';
import { AslabKelasTab } from './AslabKelasTab';
import { AslabLabTab } from './AslabLabTab';
import { AslabPraktikanTab } from './AslabPraktikanTab';
import { AslabTransferTab } from './AslabTransferTab';
import { CourseSelector } from './CourseSelector';
import { useAslabData } from './useAslabData';

const SECTIONS = [
  { key: 'KELAS', label: 'Kelas' },
  { key: 'PESERTA', label: 'Peserta' },
  { key: 'ASPRAK', label: 'Asprak' },
  { key: 'LAB', label: 'Lab' },
  { key: 'PINDAH', label: 'Pindah' },
] as const;

export function AslabKelola({ courses }: { courses: string[] }) {
  const [section, setSection] = useState<(typeof SECTIONS)[number]['key']>('KELAS');
  const [picked, setPicked] = useState('');
  const { data, error } = useAslabData(courses);
  const course = courses.includes(picked) ? picked : courses[0];
  const selector = <CourseSelector courses={courses} value={course} onChange={setPicked} />;

  return (
    <View style={styles.container}>
      {/* Lima menu digeser mendatar agar labelnya tidak terpotong pada layar kecil. */}
      <View>
        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.nav}
          accessibilityRole="tablist" accessibilityLabel="Menu kelola">
          {SECTIONS.map(item => (
            <Action key={item.key} label={item.label} variant={section === item.key ? 'primary' : 'secondary'}
              accessibilityRole="tab" accessibilityState={{ selected: section === item.key }}
              onPress={() => setSection(item.key)} />
          ))}
        </ScrollView>
      </View>
      {error ? <View style={styles.message}><Notice message={error} /></View> : null}
      {!data ? (error ? null : <ScreenState title="Memuat data praktikum…" loading />) : (
        // key membuang isian yang belum disimpan saat praktikum berganti.
        <View key={course} style={styles.container}>
          {section === 'KELAS' ? <AslabKelasTab data={data} course={course} selector={selector} /> : null}
          {section === 'PESERTA' ? <AslabPraktikanTab data={data} course={course} selector={selector} /> : null}
          {section === 'ASPRAK' ? <AslabAsprakTab data={data} course={course} selector={selector} /> : null}
          {section === 'LAB' ? <AslabLabTab data={data} course={course} selector={selector} /> : null}
          {section === 'PINDAH' ? <AslabTransferTab data={data} course={course} selector={selector} /> : null}
        </View>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1 },
  nav: { gap: space.xs, paddingHorizontal: space.gutter, paddingTop: space.md, paddingBottom: space.xs },
  message: { paddingHorizontal: space.gutter },
});
