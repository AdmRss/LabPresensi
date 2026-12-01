import { collection, onSnapshot } from "firebase/firestore";
import { useEffect, useMemo, useState } from "react";
import { ScrollView, StyleSheet, Text, View } from "react-native";

import { Dropdown } from "@/components/Dropdown";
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
import { db } from "@/lib/firebase";
import type { AppUser, Kelas } from "@/types";
import { mapFirebaseError } from "@/utils/firebaseError";
import {
  assignPraktikanToKelas,
  commitAcceptedPraktikanRows,
  evaluateBulkPraktikanRow,
  findUsersByRole,
  getPraktikanCsvTemplate,
  parseAndEvaluatePraktikanCsv,
  resolvePraktikanIdentifier,
  type BulkPraktikanRow,
  type BulkSummary,
} from "./aslabService";

export function AslabPraktikanTab() {
  const [kelasList, setKelasList] = useState<Kelas[]>();
  const [praktikanUsers, setPraktikanUsers] = useState<AppUser[]>([]);
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);

  // Single assign state (SRS-004)
  const [singleOpen, setSingleOpen] = useState(false);
  const [selectedKelasId, setSelectedKelasId] = useState("");
  const [identifierInput, setIdentifierInput] = useState("");
  const [singleError, setSingleError] = useState("");
  const [singleSuccess, setSingleSuccess] = useState("");

  // Separate bulk import state (SRS-004)
  const [bulkOpen, setBulkOpen] = useState(false);
  const [showTemplate, setShowTemplate] = useState(false);
  const [csvInput, setCsvInput] = useState("");
  const [rows, setRows] = useState<BulkPraktikanRow[]>([]);
  const [editingIndex, setEditingIndex] = useState<number | null>(null);
  const [draftIdentifier, setDraftIdentifier] = useState("");
  const [draftKelasId, setDraftKelasId] = useState("");
  const [bulkError, setBulkError] = useState("");
  const [summary, setSummary] = useState<BulkSummary>();

  useEffect(() => {
    const unsub = onSnapshot(
      collection(db, "kelas"),
      (snap) => {
        const list = snap.docs
          .map((d) => ({ ...(d.data() as Kelas), id: d.id }))
          .filter((k) => !k.archived);
        setKelasList(list);
      },
      (err) => setError(mapFirebaseError(err)),
    );
    return () => unsub();
  }, []);

  useEffect(() => {
    let active = true;
    void findUsersByRole("PRAKTIKAN").then((res) => {
      if (!active) return;
      if (res.ok) setPraktikanUsers(res.data);
      else setError(res.message);
    });
    return () => {
      active = false;
    };
  }, []);

  const kelasById = useMemo(
    () => new Map<string, Kelas>((kelasList ?? []).map((k) => [k.id, k])),
    [kelasList],
  );

  const userByUid = useMemo(
    () => new Map<string, AppUser>(praktikanUsers.map((u) => [u.uid, u])),
    [praktikanUsers],
  );

  const handleSingleAssign = async () => {
    if (saving) return;
    setSingleError("");
    setSingleSuccess("");

    if (!selectedKelasId) {
      setSingleError("Pilih kelas/kelompok tujuan terlebih dahulu.");
      return;
    }

    const resolved = await resolvePraktikanIdentifier(
      identifierInput,
      praktikanUsers,
    );
    if (!resolved.ok || !resolved.user) {
      setSingleError(resolved.error ?? "Praktikan tidak valid.");
      return;
    }

    const target = kelasById.get(selectedKelasId);
    if (target?.pesertaUids?.includes(resolved.user.uid)) {
      setSingleError("Praktikan sudah terdaftar pada kelas ini.");
      return;
    }

    setSaving(true);
    const res = await assignPraktikanToKelas(
      selectedKelasId,
      resolved.user.uid,
    );
    setSaving(false);

    if (!res.ok) {
      setSingleError(res.message);
      return;
    }
    setSingleSuccess(
      `${resolved.user.nama} berhasil ditambahkan ke ${target?.nama ?? selectedKelasId}.`,
    );
    setIdentifierInput("");
  };

  const reevaluateAllRows = (nextRows: BulkPraktikanRow[]) => {
    const seen = new Set<string>();
    return nextRows.map((r) => {
      const evaluated = evaluateBulkPraktikanRow(
        {
          rowNumber: r.rowNumber,
          identifier: r.identifier,
          targetKelasId: r.targetKelasId,
        },
        praktikanUsers,
        kelasById,
        seen,
        r.status === "REJECTED" || r.status === "ACCEPTED"
          ? r.status
          : undefined,
      );
      if (evaluated.resolvedUid && evaluated.targetKelasId) {
        seen.add(`${evaluated.targetKelasId}::${evaluated.resolvedUid}`);
      }
      return evaluated;
    });
  };

  const handleParseCsv = () => {
    setBulkError("");
    setSummary(undefined);
    setEditingIndex(null);
    const parsed = parseAndEvaluatePraktikanCsv(
      csvInput,
      praktikanUsers,
      kelasList ?? [],
    );
    if (!parsed.length) {
      setBulkError("Masukkan baris CSV praktikan terlebih dahulu.");
      return;
    }
    setRows(parsed);
  };

  const setRowDecision = (idx: number, decision: "ACCEPTED" | "REJECTED") => {
    setRows((prev) => {
      const updated = prev.map((r, i) =>
        i === idx ? { ...r, status: decision } : r,
      );
      return reevaluateAllRows(updated);
    });
  };

  const beginEditRow = (idx: number) => {
    const target = rows[idx];
    if (!target) return;
    setEditingIndex(idx);
    setDraftIdentifier(target.identifier);
    setDraftKelasId(target.targetKelasId);
  };

  const saveRowEdit = () => {
    if (editingIndex === null) return;
    setRows((prev) => {
      const updated = prev.map((r, i) =>
        i === editingIndex
          ? {
              ...r,
              identifier: draftIdentifier.trim(),
              targetKelasId: draftKelasId.trim(),
              status: "VALID" as const,
            }
          : r,
      );
      return reevaluateAllRows(updated);
    });
    setEditingIndex(null);
  };

  const handleCommitBulk = async () => {
    if (!rows.length || saving) return;
    setSaving(true);
    setBulkError("");
    const res = await commitAcceptedPraktikanRows(rows);
    setSaving(false);
    if (!res.ok) {
      setBulkError(res.message);
      return;
    }
    setSummary(res.data);
  };

  const kelasOptions = (kelasList ?? []).map((k) => ({
    id: k.id,
    label: `${k.praktikum} · ${k.nama}`,
  }));

  return (
    <>
      <ScrollView contentContainerStyle={surface.page}>
        <ScreenHeading title="Kelola Praktikan" />
        <View style={styles.topActions}>
          <Action
            label="+ Tambah praktikan"
            disabled={saving}
            onPress={() => {
              setSingleError("");
              setSingleSuccess("");
              setSingleOpen(true);
            }}
          />
          <Action
            label="Bulk import praktikan (CSV)"
            variant="secondary"
            disabled={saving}
            onPress={() => {
              setBulkError("");
              setSummary(undefined);
              setRows([]);
              setBulkOpen(true);
            }}
          />
        </View>

        {error ? <Notice message={error} /> : null}

        {!kelasList ? (
          <ScreenState title="Memuat distribusi praktikan..." loading />
        ) : kelasList.length === 0 ? (
          <ScreenState
            title="Belum ada kelas praktikum"
            description="Data kelas belum tersedia untuk distribusi praktikan."
          />
        ) : (
          kelasList.map((kelas) => (
            <View key={kelas.id} style={[surface.panel, styles.card]}>
              <View style={styles.rowHeader}>
                <Text style={type.title}>{kelas.praktikum}</Text>
                <Stamp label={`${kelas.pesertaUids?.length ?? 0} praktikan`} />
              </View>
              <Text style={type.body}>{kelas.nama}</Text>
              {(kelas.pesertaUids ?? []).length > 0 ? (
                <Text style={type.muted}>
                  {(kelas.pesertaUids ?? [])
                    .map((uid) => {
                      const u = userByUid.get(uid);
                      return u ? `${u.nama} (${u.nim ?? uid})` : uid;
                    })
                    .join(", ")}
                </Text>
              ) : (
                <Text style={type.muted}>Belum ada praktikan terdaftar.</Text>
              )}
            </View>
          ))
        )}
      </ScrollView>

      {/* Single Praktikan Assignment Sheet (SRS-004) */}
      {singleOpen ? (
        <Sheet
          visible
          title="Tambah Praktikan ke Kelas"
          onClose={() => {
            if (!saving) setSingleOpen(false);
          }}
          footer={
            <>
              <Action
                label="Tutup"
                variant="secondary"
                disabled={saving}
                onPress={() => setSingleOpen(false)}
              />
              <Action
                label="Simpan"
                busy={saving}
                onPress={() => void handleSingleAssign()}
              />
            </>
          }
        >
          <Dropdown
            label="Kelas praktikum"
            value={selectedKelasId}
            disabled={saving}
            options={kelasOptions}
            onChange={setSelectedKelasId}
          />
          <FieldGroup label="NIM / Email / UID Praktikan">
            <Field
              value={identifierInput}
              editable={!saving}
              autoCapitalize="none"
              onChangeText={setIdentifierInput}
              placeholder="Contoh: 24060122140001"
            />
          </FieldGroup>
          {singleError ? <Notice message={singleError} /> : null}
          {singleSuccess ? (
            <Notice message={singleSuccess} tone="success" />
          ) : null}
        </Sheet>
      ) : null}

      {/* Separate Bulk Praktikan Import Sheet (SRS-004) */}
      {bulkOpen ? (
        <Sheet
          visible
          title="Bulk Import Praktikan"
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
                  onPress={() => void handleCommitBulk()}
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
                  : "Lihat template CSV praktikan"
              }
              variant="quiet"
              onPress={() => setShowTemplate((prev) => !prev)}
            />
            <Action
              label="Isi contoh template"
              variant="quiet"
              onPress={() => {
                setCsvInput(getPraktikanCsvTemplate());
                setShowTemplate(true);
              }}
            />
          </View>

          {showTemplate ? (
            <View style={[surface.panel, styles.templateBox]}>
              <Text style={type.label}>Template CSV Khusus Praktikan</Text>
              <Text style={type.muted}>
                Kolom: identifier (NIM/email/UID),targetKelasId
              </Text>
              <Text style={type.mono}>{getPraktikanCsvTemplate()}</Text>
            </View>
          ) : null}

          <FieldGroup label="Data CSV Praktikan">
            <Field
              multiline
              value={csvInput}
              editable={!saving}
              autoCapitalize="none"
              onChangeText={setCsvInput}
              placeholder="identifier,targetKelasId"
            />
          </FieldGroup>

          <Action
            label="Proses & pratinjau baris"
            variant="secondary"
            disabled={saving}
            onPress={handleParseCsv}
          />

          {bulkError ? <Notice message={bulkError} /> : null}

          {summary ? (
            <View style={[surface.panel, styles.card]}>
              <Text style={type.title}>Ringkasan Import Praktikan</Text>
              <Text style={type.body}>
                Total: {summary.total} · Berhasil: {summary.accepted} · Ditolak:{" "}
                {summary.rejected} · Gagal: {summary.failed}
              </Text>
              {summary.reasons.map((r, i) => (
                <Text key={i} style={type.muted}>
                  {r}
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
                  Baris {row.rowNumber}: {row.identifier || "(Kosong)"}
                </Text>
                <Stamp label={row.status} />
              </View>
              <Text style={type.muted}>
                Kelas:{" "}
                {kelasById.get(row.targetKelasId)?.nama ?? row.targetKelasId}
                {row.resolvedName ? ` · ${row.resolvedName}` : ""}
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
                  disabled={saving}
                  onPress={() => beginEditRow(idx)}
                />
                <Action
                  label="Terima"
                  variant="quiet"
                  disabled={saving || row.errors.length > 0}
                  onPress={() => setRowDecision(idx, "ACCEPTED")}
                />
                <Action
                  label="Tolak"
                  variant="danger"
                  disabled={saving}
                  onPress={() => setRowDecision(idx, "REJECTED")}
                />
              </View>
            </View>
          ))}

          {editingIndex !== null ? (
            <View style={[surface.panel, styles.card]}>
              <Text style={type.title}>
                Ubah Baris #{rows[editingIndex]?.rowNumber}
              </Text>
              <FieldGroup label="Identifier (NIM/Email/UID)">
                <Field
                  value={draftIdentifier}
                  autoCapitalize="none"
                  onChangeText={setDraftIdentifier}
                />
              </FieldGroup>
              <Dropdown
                label="Kelas tujuan"
                value={draftKelasId}
                options={kelasOptions}
                onChange={setDraftKelasId}
              />
              <View style={styles.cardActions}>
                <Action
                  label="Batal edit"
                  variant="secondary"
                  onPress={() => setEditingIndex(null)}
                />
                <Action label="Terapkan" onPress={saveRowEdit} />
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
