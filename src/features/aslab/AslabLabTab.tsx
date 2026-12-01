import { collection, doc, setDoc, updateDoc } from "firebase/firestore";
import { useEffect, useMemo, useState } from "react";
import { ScrollView, StyleSheet, Text, View } from "react-native";

import {
    Action,
    Field,
    FieldGroup,
    Notice,
    ScreenHeading,
    ScreenState,
    Stamp,
} from "@/components/Interface";
import { Sheet } from "@/components/Sheet";
import { color, space, surface, type } from "@/constants/design";
import {
    subscribeCatalog
} from "@/features/kelola/kelolaService";
import { db } from "@/lib/firebase";
import { mapFirebaseError } from "@/utils/firebaseError";
import {
    commitAcceptedLabs,
    evaluateBulkLabRow,
    getLabCsvTemplate,
    parseLabCsv,
    validateLabCoordinates,
    validatePositiveNumber,
    type BulkLabRow,
    type BulkSummary,
    type LabRecord,
} from "./aslabService";

type SingleFormState = {
  id?: string;
  nama: string;
  praktikum: string;
  latitude: string;
  longitude: string;
  radiusMeters: string;
  gracePeriodMinutes: string;
};

const emptyForm: SingleFormState = {
  nama: "",
  praktikum: "",
  latitude: "",
  longitude: "",
  radiusMeters: "",
  gracePeriodMinutes: "",
};

export function AslabLabTab() {
  const [labs, setLabs] = useState<LabRecord[]>();
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);

  // Single lab modal state (SRS-002)
  const [form, setForm] = useState<SingleFormState>();
  const [formError, setFormError] = useState("");

  // Bulk lab import modal state (SRS-003)
  const [bulkOpen, setBulkOpen] = useState(false);
  const [showTemplate, setShowTemplate] = useState(false);
  const [csvInput, setCsvInput] = useState("");
  const [rows, setRows] = useState<BulkLabRow[]>([]);
  const [editingRowIndex, setEditingRowIndex] = useState<number | null>(null);
  const [rowDraft, setRowDraft] = useState<SingleFormState>(emptyForm);
  const [bulkError, setBulkError] = useState("");
  const [summary, setSummary] = useState<BulkSummary>();

  useEffect(() => {
    return subscribeCatalog<LabRecord>("lokasiPraktikum", setLabs, setError);
  }, []);

  const existingNames = useMemo(
    () =>
      new Set(
        (labs ?? [])
          .map((item) => item.nama.trim().toLowerCase())
          .filter(Boolean),
      ),
    [labs],
  );

  const openSingle = (item?: LabRecord) => {
    setFormError("");
    if (!item) {
      setForm(emptyForm);
      return;
    }
    setForm({
      id: item.id,
      nama: item.nama ?? "",
      praktikum: item.praktikum ?? "",
      latitude: item.latitude !== undefined ? String(item.latitude) : "",
      longitude: item.longitude !== undefined ? String(item.longitude) : "",
      radiusMeters:
        item.radiusMeters !== undefined ? String(item.radiusMeters) : "",
      gracePeriodMinutes:
        item.gracePeriodMinutes !== undefined
          ? String(item.gracePeriodMinutes)
          : "",
    });
  };

  const saveSingle = async () => {
    if (!form || saving) return;
    const cleanName = form.nama.trim();
    if (!cleanName) {
      setFormError("Nama laboratorium wajib diisi.");
      return;
    }

    const coords = validateLabCoordinates(form.latitude, form.longitude);
    if (!coords.ok && coords.error) {
      setFormError(coords.error);
      return;
    }

    const radius = validatePositiveNumber(form.radiusMeters, "Radius");
    if (!radius.ok && radius.error) {
      setFormError(radius.error);
      return;
    }

    const grace = validatePositiveNumber(
      form.gracePeriodMinutes,
      "Grace period",
    );
    if (!grace.ok && grace.error) {
      setFormError(grace.error);
      return;
    }

    setSaving(true);
    setFormError("");
    try {
      const payload: Record<string, unknown> = {
        nama: cleanName,
        archived: false,
      };
      if (form.praktikum.trim()) payload.praktikum = form.praktikum.trim();
      if (coords.latitude !== undefined) payload.latitude = coords.latitude;
      if (coords.longitude !== undefined) payload.longitude = coords.longitude;
      if (radius.value !== undefined) payload.radiusMeters = radius.value;
      if (grace.value !== undefined) payload.gracePeriodMinutes = grace.value;

      const ref = form.id
        ? doc(db, "lokasiPraktikum", form.id)
        : doc(collection(db, "lokasiPraktikum"));
      await setDoc(ref, payload, { merge: Boolean(form.id) });
      setSaving(false);
      setForm(undefined);
    } catch (e) {
      setSaving(false);
      setFormError(mapFirebaseError(e));
    }
  };

  const archiveLab = async (item: LabRecord) => {
    if (saving) return;
    setSaving(true);
    setError("");
    try {
      await updateDoc(doc(db, "lokasiPraktikum", item.id), { archived: true });
    } catch (e) {
      setError(mapFirebaseError(e));
    } finally {
      setSaving(false);
    }
  };

  const parseCsvRows = () => {
    setBulkError("");
    setSummary(undefined);
    setEditingRowIndex(null);
    const parsed = parseLabCsv(csvInput, existingNames);
    if (!parsed.length) {
      setBulkError("Masukkan data CSV terlebih dahulu sesuai format template.");
      return;
    }
    setRows(parsed);
  };

  const setRowDecision = (
    index: number,
    nextStatus: "ACCEPTED" | "REJECTED",
  ) => {
    setRows((prev) =>
      prev.map((item, idx) => {
        if (idx !== index) return item;
        if (nextStatus === "REJECTED") {
          return { ...item, status: "REJECTED" };
        }
        return evaluateBulkLabRow(
          {
            rowNumber: item.rowNumber,
            nama: item.nama,
            praktikum: item.praktikum,
            latitude: item.latitude,
            longitude: item.longitude,
            radiusMeters: item.radiusMeters,
            gracePeriodMinutes: item.gracePeriodMinutes,
          },
          existingNames,
          "ACCEPTED",
        );
      }),
    );
  };

  const startEditRow = (index: number) => {
    const target = rows[index];
    if (!target) return;
    setEditingRowIndex(index);
    setRowDraft({
      nama: target.nama,
      praktikum: target.praktikum,
      latitude: target.latitude,
      longitude: target.longitude,
      radiusMeters: target.radiusMeters,
      gracePeriodMinutes: target.gracePeriodMinutes,
    });
  };

  const applyRowEdit = () => {
    if (editingRowIndex === null) return;
    setRows((prev) =>
      prev.map((item, idx) => {
        if (idx !== editingRowIndex) return item;
        return evaluateBulkLabRow(
          {
            rowNumber: item.rowNumber,
            nama: rowDraft.nama,
            praktikum: rowDraft.praktikum,
            latitude: rowDraft.latitude,
            longitude: rowDraft.longitude,
            radiusMeters: rowDraft.radiusMeters,
            gracePeriodMinutes: rowDraft.gracePeriodMinutes,
          },
          existingNames,
        );
      }),
    );
    setEditingRowIndex(null);
  };

  const confirmBulkSave = async () => {
    if (!rows.length || saving) return;
    setSaving(true);
    setBulkError("");
    const result = await commitAcceptedLabs(rows);
    setSaving(false);
    if (!result.ok) {
      setBulkError(result.message);
      return;
    }
    setSummary(result.data);
  };

  return (
    <>
      <ScrollView contentContainerStyle={surface.page}>
        <ScreenHeading title="Kelola Laboratorium" />
        <View style={styles.topActions}>
          <Action
            label="+ Tambah lab"
            onPress={() => openSingle()}
            disabled={saving}
          />
          <Action
            label="Bulk import lab (CSV)"
            variant="secondary"
            onPress={() => {
              setBulkError("");
              setSummary(undefined);
              setRows([]);
              setBulkOpen(true);
            }}
            disabled={saving}
          />
        </View>

        {error ? <Notice message={error} /> : null}

        {!labs ? (
          <ScreenState title="Memuat laboratorium..." loading />
        ) : labs.length === 0 ? (
          <ScreenState
            title="Belum ada laboratorium"
            description="Tambahkan data laboratorium secara satuan atau melalui bulk import CSV."
          />
        ) : (
          labs.map((item) => (
            <View key={item.id} style={[surface.panel, styles.card]}>
              <Text style={type.title}>{item.nama}</Text>
              {item.praktikum ? (
                <Text style={type.body}>Praktikum: {item.praktikum}</Text>
              ) : null}
              <Text style={type.muted}>
                Koordinat: {item.latitude ?? "-"}, {item.longitude ?? "-"}
              </Text>
              <Text style={type.muted}>
                Radius:{" "}
                {item.radiusMeters !== undefined
                  ? `${item.radiusMeters} m`
                  : "Belum diatur"}{" "}
                · Grace period:{" "}
                {item.gracePeriodMinutes !== undefined
                  ? `${item.gracePeriodMinutes} menit`
                  : "Belum diatur"}
              </Text>
              <View style={styles.cardActions}>
                <Action
                  label="Edit"
                  variant="quiet"
                  onPress={() => openSingle(item)}
                  disabled={saving}
                />
                <Action
                  label="Arsipkan"
                  variant="danger"
                  onPress={() => void archiveLab(item)}
                  disabled={saving}
                />
              </View>
            </View>
          ))
        )}
      </ScrollView>

      {/* Single Lab Modal (SRS-002) */}
      {form ? (
        <Sheet
          visible
          title={form.id ? "Edit Laboratorium" : "Tambah Laboratorium"}
          onClose={() => {
            if (!saving) setForm(undefined);
          }}
          footer={
            <>
              <Action
                label="Batal"
                variant="secondary"
                disabled={saving}
                onPress={() => setForm(undefined)}
              />
              <Action
                label="Simpan"
                busy={saving}
                onPress={() => void saveSingle()}
              />
            </>
          }
        >
          <FieldGroup label="Nama laboratorium">
            <Field
              value={form.nama}
              editable={!saving}
              onChangeText={(nama) => setForm({ ...form, nama })}
            />
          </FieldGroup>
          <FieldGroup label="Praktikum terkait (opsional)">
            <Field
              value={form.praktikum}
              editable={!saving}
              onChangeText={(praktikum) => setForm({ ...form, praktikum })}
            />
          </FieldGroup>
          <FieldGroup label="Latitude">
            <Field
              value={form.latitude}
              editable={!saving}
              keyboardType="numeric"
              onChangeText={(latitude) => setForm({ ...form, latitude })}
            />
          </FieldGroup>
          <FieldGroup label="Longitude">
            <Field
              value={form.longitude}
              editable={!saving}
              keyboardType="numeric"
              onChangeText={(longitude) => setForm({ ...form, longitude })}
            />
          </FieldGroup>
          <FieldGroup label="Radius presensi (meter)">
            <Field
              value={form.radiusMeters}
              editable={!saving}
              keyboardType="numeric"
              onChangeText={(radiusMeters) =>
                setForm({ ...form, radiusMeters })
              }
            />
          </FieldGroup>
          <FieldGroup label="Grace period (menit)">
            <Field
              value={form.gracePeriodMinutes}
              editable={!saving}
              keyboardType="numeric"
              onChangeText={(gracePeriodMinutes) =>
                setForm({ ...form, gracePeriodMinutes })
              }
            />
          </FieldGroup>
          {formError ? <Notice message={formError} /> : null}
        </Sheet>
      ) : null}

      {/* Separate Bulk Lab Import Modal (SRS-003) */}
      {bulkOpen ? (
        <Sheet
          visible
          title="Bulk Import Laboratorium"
          onClose={() => {
            if (!saving) setBulkOpen(false);
          }}
          footer={
            <>
              <Action
                label="Tutup"
                variant="secondary"
                disabled={saving}
                onPress={() => setBulkOpen(false)}
              />
              {rows.length > 0 ? (
                <Action
                  label="Simpan baris diterima"
                  busy={saving}
                  onPress={() => void confirmBulkSave()}
                />
              ) : null}
            </>
          }
        >
          <View style={styles.topActions}>
            <Action
              label={
                showTemplate
                  ? "Sembunyikan template CSV"
                  : "Lihat template CSV lab"
              }
              variant="quiet"
              onPress={() => setShowTemplate((prev) => !prev)}
            />
            <Action
              label="Isi contoh template"
              variant="quiet"
              onPress={() => {
                setCsvInput(getLabCsvTemplate());
                setShowTemplate(true);
              }}
            />
          </View>

          {showTemplate ? (
            <View style={[surface.panel, styles.templateBox]}>
              <Text style={type.label}>Template CSV Khusus Laboratorium</Text>
              <Text style={type.muted}>
                Kolom:
                nama,praktikum,latitude,longitude,radiusMeters,gracePeriodMinutes
              </Text>
              <Text style={type.mono}>{getLabCsvTemplate()}</Text>
            </View>
          ) : null}

          <FieldGroup label="Data CSV (baris pertama boleh header)">
            <Field
              multiline
              value={csvInput}
              editable={!saving}
              onChangeText={setCsvInput}
              placeholder="nama,praktikum,latitude,longitude,radiusMeters,gracePeriodMinutes"
            />
          </FieldGroup>

          <Action
            label="Proses & pratinjau baris"
            variant="secondary"
            disabled={saving}
            onPress={parseCsvRows}
          />

          {bulkError ? <Notice message={bulkError} /> : null}

          {summary ? (
            <View style={[surface.panel, styles.card]}>
              <Text style={type.title}>Ringkasan Import</Text>
              <Text style={type.body}>
                Total: {summary.total} · Berhasil: {summary.accepted} · Ditolak:{" "}
                {summary.rejected} · Gagal: {summary.failed}
              </Text>
              {summary.reasons.map((reason, i) => (
                <Text key={i} style={type.muted}>
                  {reason}
                </Text>
              ))}
            </View>
          ) : null}

          {rows.map((row, idx) => (
            <View
              key={`${row.rowNumber}-${idx}`}
              style={[surface.panel, styles.card]}
            >
              <View style={styles.rowHeader}>
                <Text style={type.title}>
                  Baris {row.rowNumber}: {row.nama || "(Tanpa nama)"}
                </Text>
                <Stamp label={row.status} />
              </View>
              <Text style={type.muted}>
                {row.praktikum || "-"} · ({row.latitude || "-"},{" "}
                {row.longitude || "-"}) · R:{row.radiusMeters || "-"} · G:
                {row.gracePeriodMinutes || "-"}
              </Text>
              {row.errors.map((errMsg, errIdx) => (
                <Text key={errIdx} style={[type.muted, styles.errText]}>
                  • {errMsg}
                </Text>
              ))}
              <View style={styles.cardActions}>
                <Action
                  label="Edit baris"
                  variant="quiet"
                  onPress={() => startEditRow(idx)}
                  disabled={saving}
                />
                <Action
                  label="Terima"
                  variant="quiet"
                  onPress={() => setRowDecision(idx, "ACCEPTED")}
                  disabled={saving || row.errors.length > 0}
                />
                <Action
                  label="Tolak"
                  variant="danger"
                  onPress={() => setRowDecision(idx, "REJECTED")}
                  disabled={saving}
                />
              </View>
            </View>
          ))}

          {editingRowIndex !== null ? (
            <View style={[surface.panel, styles.card]}>
              <Text style={type.title}>
                Ubah Baris #{rows[editingRowIndex]?.rowNumber}
              </Text>
              <FieldGroup label="Nama">
                <Field
                  value={rowDraft.nama}
                  onChangeText={(nama) => setRowDraft({ ...rowDraft, nama })}
                />
              </FieldGroup>
              <FieldGroup label="Praktikum">
                <Field
                  value={rowDraft.praktikum}
                  onChangeText={(praktikum) =>
                    setRowDraft({ ...rowDraft, praktikum })
                  }
                />
              </FieldGroup>
              <FieldGroup label="Latitude">
                <Field
                  value={rowDraft.latitude}
                  keyboardType="numeric"
                  onChangeText={(latitude) =>
                    setRowDraft({ ...rowDraft, latitude })
                  }
                />
              </FieldGroup>
              <FieldGroup label="Longitude">
                <Field
                  value={rowDraft.longitude}
                  keyboardType="numeric"
                  onChangeText={(longitude) =>
                    setRowDraft({ ...rowDraft, longitude })
                  }
                />
              </FieldGroup>
              <FieldGroup label="Radius (m)">
                <Field
                  value={rowDraft.radiusMeters}
                  keyboardType="numeric"
                  onChangeText={(radiusMeters) =>
                    setRowDraft({ ...rowDraft, radiusMeters })
                  }
                />
              </FieldGroup>
              <FieldGroup label="Grace period (menit)">
                <Field
                  value={rowDraft.gracePeriodMinutes}
                  keyboardType="numeric"
                  onChangeText={(gracePeriodMinutes) =>
                    setRowDraft({ ...rowDraft, gracePeriodMinutes })
                  }
                />
              </FieldGroup>
              <View style={styles.cardActions}>
                <Action
                  label="Batal edit"
                  variant="secondary"
                  onPress={() => setEditingRowIndex(null)}
                />
                <Action label="Terapkan ke baris" onPress={applyRowEdit} />
              </View>
            </View>
          ) : null}
        </Sheet>
      ) : null}
    </>
  );
}

const styles = StyleSheet.create({
  topActions: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: space.sm,
    marginBottom: space.md,
  },
  card: { padding: space.inset, gap: space.xs, marginBottom: space.sm },
  cardActions: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: space.xs,
    marginTop: space.xs,
  },
  templateBox: { padding: space.md, gap: space.xs, marginVertical: space.xs },
  rowHeader: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    gap: space.xs,
  },
  errText: { color: color.cobalt },
});
