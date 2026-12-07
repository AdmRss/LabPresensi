import { Text, View } from 'react-native';

import { Dropdown } from '@/components/Dropdown';
import { space, type } from '@/constants/design';

export function CourseSelector({ courses, value, onChange }: {
  courses: string[]; value: string; onChange: (course: string) => void;
}) {
  if (courses.length === 1) {
    return <View style={{ gap: space.xs }}>
      <Text style={type.label}>Praktikum</Text>
      <Text style={type.title}>{courses[0]}</Text>
    </View>;
  }
  return <Dropdown label="Praktikum" value={value} onChange={onChange}
    options={courses.map(course => ({ id: course, label: course }))} />;
}
