import { useMemo, useState, type ReactNode } from 'react';
import { FlatList, StyleSheet, Text, View } from 'react-native';

import { Action, Field, FieldGroup, Notice, ScreenState, Stamp, type Tone } from '@/components/Interface';
import { Sheet } from '@/components/Sheet';
import { space, surface, type } from '@/constants/design';
import { pickTextFile, saveTextFile } from '@/utils/textFiles';
import type { CommitOutcome } from './aslabService';
import { readTable, type Column } from './csv';
import { countRows, ROW_STATUS_LABELS, type Draft, type Evaluated, type RowStatus } from './importRows';

const TONES: Record<RowStatus, Tone> = {
  siap: 'success', tinjau: 'warning', masalah: 'danger', 'belum-terdaftar': 'warning', sudah: 'info', ditolak: 'neutral',
};

const FILTERS = [
  { key: 'semua', label: 'Semua' },
  { key: 'perhatian', label: 'Perlu tindakan' },
] as const;

export type EditorField = { key: string; label: string; options?: { id: string; label: string }[] };

type Props<T> = {
  title: string;
  columns: Column[];
  template: { name: string; content: string };
  evaluate: (drafts: Draft[]) => Evaluated<T>[];
  commit: (rows: Evaluated<T>[]) => Promise<CommitOutcome>;
  describeRow: (draft: Draft) => string;
  /** Pengaturan di atas pratinjau, misalnya pemetaan kelas. */
  setup?: ReactNode;
  /** Bidang tambahan pada editor baris yang tidak berasal dari kolom CSV. */
  extraFields?: EditorField[];
  /** Ringkasan yang ditampilkan pada konfirmasi sebelum menyimpan. */
  summarize?: (ready: Evaluated<T>[]) => string[];
  /** Perubahan lain yang tetap perlu disimpan walau tidak ada baris baru. */
  alsoCommits?: (rows: Evaluated<T>[]) => boolean;
  onClose: () => void;
};

export function BulkImportSheet<T>({
  title, columns, template, evaluate, commit, describeRow, setup, extraFields = [], summarize, alsoCommits, onClose,
}: Props<T>) {
  const [drafts, setDrafts] = useState<Draft[]>();
  const [source, setSource] = useState('');
  const [pasting, setPasting] = useState(false);
  const [pasted, setPasted] = useState('');
  const [filter, setFilter] = useState<(typeof FILTERS)[number]['key']>('semua');
  const [editing, setEditing] = useState<Draft>();
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [info, setInfo] = useState('');
  const [outcome, setOutcome] = useState<CommitOutcome>();

  const rows = useMemo(() => drafts ? evaluate(drafts) : [], [drafts, evaluate]);
  const counts = countRows(rows);
  const ready = rows.filter(row => row.status === 'siap');
  const savable = ready.length > 0 || Boolean(alsoCommits?.(rows));
  const shown = filter === 'semua' ? rows
    : rows.filter(row => ['tinjau', 'masalah', 'belum-terdaftar'].includes(row.status));

  function load(text: string, name: string) {
    const table = readTable(text, columns);
    if (!table.ok) {
      setError(table.message);
      return;
    }
    setError('');
    setInfo('');
    setOutcome(undefined);
    setFilter('semua');
    setSource(name);
    setDrafts(table.rows.map((row, index) => ({ id: index + 1, line: row.line, values: row.values })));
    setPasting(false);
    setPasted('');
  }

  async function run(task: () => Promise<void>) {
    if (busy) return;
    setBusy(true);
    setError('');
    try {
      await task();
    } catch (failure) {
      setError(failure instanceof Error && failure.message ? failure.message : 'File tidak dapat diproses.');
    } finally {
      setBusy(false);
    }
  }

  const upload = () => run(async () => {
    const file = await pickTextFile();
    if (file) load(file.text, file.name);
  });
  const download = () => run(async () => {
    setInfo(await saveTextFile(template.name, template.content) ?? '');
  });
  const save = () => run(async () => {
    const result = await commit(rows);
    setConfirming(false);
    setDrafts(undefined);
    setOutcome(result);
  });

  const update = (id: number, change: Partial<Draft>) =>
    setDrafts(current => current?.map(draft => draft.id === id ? { ...draft, ...change } : draft));

  const close = () => { if (!busy) onClose(); };

  if (editing) {
    const fields: EditorField[] = [...columns.map(column => ({ key: column.key, label: column.label })), ...extraFields];
    return (
      <Sheet visible title={'Perbaiki baris ' + editing.line} onClose={() => setEditing(undefined)}
        footer={<>
          <Action label="Batal" variant="secondary" onPress={() => setEditing(undefined)} />
          <Action label="Terapkan" onPress={() => {
            update(editing.id, { values: editing.values, accepted: false, rejected: false });
            setEditing(undefined);
          }} />
        </>}>
        {fields.map(field => field.options ? (
          <View key={field.key} style={styles.group}>
            <Text style={type.label}>{field.label}</Text>
            <View style={styles.actions}>
              {[{ id: '', label: 'Ikuti pemetaan' }, ...field.options].map(option => (
                <Action key={option.id || 'default'} label={option.label}
                  variant={(editing.values[field.key] ?? '') === option.id ? 'primary' : 'secondary'}
                  accessibilityState={{ selected: (editing.values[field.key] ?? '') === option.id }}
                  onPress={() => setEditing({ ...editing, values: { ...editing.values, [field.key]: option.id } })} />
              ))}
            </View>
          </View>
        ) : (
          <FieldGroup key={field.key} label={field.label}>
            <Field accessibilityLabel={field.label} autoCapitalize="none" autoCorrect={false}
              value={editing.values[field.key] ?? ''}
              onChangeText={value => setEditing({ ...editing, values: { ...editing.values, [field.key]: value } })} />
          </FieldGroup>
        ))}
      </Sheet>
    );
  }

  if (confirming) {
    return (
      <Sheet visible title="Konfirmasi impor" onClose={() => { if (!busy) setConfirming(false); }}
        footer={<>
          <Action label="Kembali" variant="secondary" disabled={busy} onPress={() => setConfirming(false)} />
          <Action label="Simpan" busy={busy} onPress={() => void save()} />
        </>}>
        <Text style={type.title}>{ready.length} baris akan disimpan</Text>
        <Text style={type.muted}>
          {counts.total - ready.length} baris lain dilewati: {counts.bermasalah} bermasalah, {counts.belumTerdaftar} belum
          terdaftar, {counts.sudah} sudah terdaftar, {counts.ditolak} ditolak.
        </Text>
        {(summarize?.(rows) ?? []).map(line => <Text key={line} style={type.body}>{line}</Text>)}
        {error ? <Notice message={error} /> : null}
      </Sheet>
    );
  }

  if (!drafts) {
    return (
      <Sheet visible title={title} onClose={close}
        footer={<Action label="Tutup" variant="secondary" disabled={busy} onPress={close} />}>
        {outcome ? (
          <View style={styles.group}>
            <Notice tone={outcome.failed.length ? 'warning' : 'success'}
              message={`${outcome.success} baris berhasil disimpan${outcome.failed.length ? `, ${outcome.failed.length} gagal` : ''}.`} />
            {outcome.note ? <Text style={type.body}>{outcome.note}</Text> : null}
            {outcome.failed.map((reason, index) => <Text key={index} style={type.muted}>{reason}</Text>)}
          </View>
        ) : null}
        <Text style={type.muted}>
          Kolom CSV: {columns.map(column => column.key + (column.required ? ' (wajib)' : '')).join(', ')}.
          Baris pertama harus berisi nama kolom.
        </Text>
        <Action label="Unduh template CSV" variant="secondary" disabled={busy} onPress={() => void download()} />
        <Action label="Pilih file CSV" busy={busy} onPress={() => void upload()} />
        <Action label={pasting ? 'Tutup kolom tempel' : 'Atau tempel isi CSV'} variant="quiet" disabled={busy}
          onPress={() => setPasting(value => !value)} />
        {pasting ? (
          <View style={styles.group}>
            <Field multiline accessibilityLabel="Isi CSV" autoCapitalize="none" autoCorrect={false}
              placeholder={template.content} value={pasted} onChangeText={setPasted} />
            <Action label="Periksa baris" variant="secondary" disabled={!pasted.trim()}
              onPress={() => load(pasted, 'teks tempel')} />
          </View>
        ) : null}
        {info ? <Notice tone="success" message={info} /> : null}
        {error ? <Notice message={error} /> : null}
      </Sheet>
    );
  }

  return (
    <Sheet list visible title={title} onClose={close}
      footer={<>
        <Action label="Tutup" variant="quiet" disabled={busy} onPress={close} />
        <Action label="Ganti file" variant="secondary" disabled={busy} onPress={() => setDrafts(undefined)} />
        <Action label={`Lanjut (${ready.length})`} disabled={!savable || busy} onPress={() => { setError(''); setConfirming(true); }} />
      </>}>
      <FlatList
        data={shown}
        keyExtractor={row => String(row.draft.id)}
        keyboardShouldPersistTaps="handled"
        initialNumToRender={8}
        windowSize={7}
        contentContainerStyle={styles.list}
        ListHeaderComponent={<View style={styles.group}>
          <Text style={type.muted}>{source}</Text>
          <View style={styles.stamps}>
            <Stamp label={`Total ${counts.total}`} />
            <Stamp label={`Akan ditambahkan ${counts.siap}`} tone="success" />
            <Stamp label={`Bermasalah ${counts.bermasalah}`} tone="danger" />
            <Stamp label={`Belum terdaftar ${counts.belumTerdaftar}`} tone="warning" />
            <Stamp label={`Sudah terdaftar ${counts.sudah}`} tone="info" />
            {counts.ditolak ? <Stamp label={`Ditolak ${counts.ditolak}`} /> : null}
          </View>
          {setup}
          <View style={styles.actions}>
            {FILTERS.map(item => <Action key={item.key} label={item.label}
              variant={filter === item.key ? 'primary' : 'secondary'}
              accessibilityState={{ selected: filter === item.key }} onPress={() => setFilter(item.key)} />)}
          </View>
          {error ? <Notice message={error} /> : null}
        </View>}
        ListEmptyComponent={<ScreenState title="Tidak ada baris pada saringan ini" />}
        renderItem={({ item }) => (
          <View style={[surface.panel, styles.row]}>
            <Text style={type.title}>Baris {item.draft.line}: {describeRow(item.draft)}</Text>
            <Stamp label={ROW_STATUS_LABELS[item.status]} tone={TONES[item.status]} />
            {item.messages.map((message, index) => <Text key={index} style={type.muted}>{message}</Text>)}
            <View style={styles.actions}>
              <Action label="Edit" variant="quiet" accessibilityLabel={'Edit baris ' + item.draft.line}
                onPress={() => setEditing(item.draft)} />
              {item.status === 'tinjau' ? (
                <Action label="Terima" variant="secondary" accessibilityLabel={'Terima baris ' + item.draft.line}
                  onPress={() => update(item.draft.id, { accepted: true })} />
              ) : null}
              <Action label={item.draft.rejected ? 'Pulihkan' : 'Tolak'} variant={item.draft.rejected ? 'quiet' : 'danger'}
                accessibilityLabel={(item.draft.rejected ? 'Pulihkan baris ' : 'Tolak baris ') + item.draft.line}
                onPress={() => update(item.draft.id, { rejected: !item.draft.rejected, accepted: false })} />
            </View>
          </View>
        )}
      />
    </Sheet>
  );
}

const styles = StyleSheet.create({
  group: { gap: space.sm },
  list: { gap: space.sm, paddingBottom: space.md },
  stamps: { flexDirection: 'row', flexWrap: 'wrap', gap: space.xs },
  actions: { flexDirection: 'row', flexWrap: 'wrap', gap: space.xs },
  row: { padding: space.md, gap: space.xs },
});
