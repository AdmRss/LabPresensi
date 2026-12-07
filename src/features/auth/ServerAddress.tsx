import { reloadAppAsync } from 'expo';
import { useState } from 'react';
import { Text, View } from 'react-native';

import { Action, Field, FieldGroup } from '@/components/Interface';
import { space, surface, type } from '@/constants/design';
import { emulatorHost, isPrivateHost, saveEmulatorHost } from '@/lib/emulatorHost';

/** Pengaturan APK demo jaringan lokal: alamat komputer server dapat berubah tanpa membangun ulang. */
export function ServerAddress() {
  const [current] = useState(emulatorHost);
  const [value, setValue] = useState(current);
  const [editing, setEditing] = useState(false);
  const [error, setError] = useState<string>();

  const save = async () => {
    const next = value.trim();
    if (!isPrivateHost(next)) {
      setError('Isi alamat IPv4 jaringan lokal, misalnya 192.168.1.10.');
      return;
    }
    saveEmulatorHost(next);
    await reloadAppAsync('Alamat server demo diubah');
  };

  return (
    <View style={[surface.panel, { gap: space.sm, padding: space.inset }]}>
      <Text style={type.muted}>Mode demo jaringan lokal. Server: {current}</Text>
      {editing ? (
        <>
          <FieldGroup label="Alamat IP komputer server" error={error}>
            <Field accessibilityLabel="Alamat IP komputer server" autoCapitalize="none" autoCorrect={false}
              keyboardType="numbers-and-punctuation" onChangeText={text => { setValue(text); setError(undefined); }} value={value} />
          </FieldGroup>
          <Action label="Simpan dan muat ulang" onPress={() => void save()} />
        </>
      ) : <Action label="Ubah alamat server" variant="secondary" onPress={() => setEditing(true)} />}
    </View>
  );
}
