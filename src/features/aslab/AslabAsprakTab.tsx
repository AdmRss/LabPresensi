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
  assignAsprakToKelas,
  commitAcceptedAsprakRows,
  evaluateBulkAsprakRow,
  findUsersByRole,
  getAsprakCsvTemplate,
  parseAndEvaluateAsprakCsv,
  resolveAsprakIdentifier,
  type BulkAsprakRow,
  type BulkSummary,
} from "./aslabService";

function getKelasAsistenUids(kelas: Kelas): string[] {
  if (Array.isArray(kelas.asistenUids)) {
    return [...new Set(kelas.asistenUids.filter(Boolean))];
  }

  return kelas.asistenId ? [kelas.asistenId] : [];
}

export function AslabAsprakTab() {
  const [kelasList, setKelasList] = useState<Kelas[]>();
  const [asprakUsers, setAsprakUsers] = useState<AppUser[]>([]);
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);

  // Single assignment state
  const [singleOpen, setSingleOpen] = useState(false);
  const [selectedKelasId, setSelectedKelasId] = useState("");
  const [identifierInput, setIdentifierInput] = useState("");
  const [singleError, setSingleError] = useState("");
  const [singleSuccess, setSingleSuccess] = useState("");

  // Bulk CSV state
  const [bulkOpen, setBulkOpen] = useState(false);
  const [showTemplate, setShowTemplate] = useState(false);
  const [csvInput, setCsvInput] = useState("");
  const [rows, setRows] = useState<BulkAsprakRow[]>([]);
  const [editingIndex, setEditingIndex] = useState<number | null>(null);
  const [draftIdentifier, setDraftIdentifier] = useState("");
  const [draftKelasId, setDraftKelasId] = useState("");
  const [bulkError, setBulkError] = useState("");
  const [summary, setSummary] = useState<BulkSummary>();

  // Load kelas
  useEffect(() => {
    const unsub = onSnapshot(
      collection(db, "kelas"),
      (snap) => {
        const list = snap.docs
          .map((d) => ({
            ...(d.data() as Kelas),
            id: d.id,
          }))
          .filter((kelas) => !kelas.archived);

        setKelasList(list);
      },
      (err) => setError(mapFirebaseError(err)),
    );

    return () => unsub();
  }, []);

  // Load Asisten users
  useEffect(() => {
    let active = true;

    void findUsersByRole("ASISTEN").then((res) => {
      if (!active) return;

      if (res.ok) {
        setAsprakUsers(res.data);
      } else {
        setError(res.message);
      }
    });

    return () => {
      active = false;
    };
  }, []);

  const kelasById = useMemo(
    () =>
      new Map<string, Kelas>(
        (kelasList ?? []).map((kelas) => [kelas.id, kelas]),
      ),
    [kelasList],
  );

  const asprakByUid = useMemo(
    () => new Map<string, AppUser>(asprakUsers.map((user) => [user.uid, user])),
    [asprakUsers],
  );

  const kelasOptions = useMemo(
    () =>
      (kelasList ?? []).map((kelas) => ({
        id: kelas.id,
        label: `${kelas.praktikum} · ${kelas.nama}`,
      })),
    [kelasList],
  );

  // ==========================================================
  // SINGLE ASSIGNMENT
  // ==========================================================

  const handleSingleAssign = async () => {
    if (saving) return;

    setSingleError("");
    setSingleSuccess("");

    if (!selectedKelasId) {
      setSingleError("Pilih kelas/praktikum tujuan terlebih dahulu.");
      return;
    }

    const resolved = resolveAsprakIdentifier(identifierInput, asprakUsers);

    if (!resolved.ok || !resolved.user) {
      setSingleError(resolved.error ?? "Asisten tidak valid.");
      return;
    }

    const target = kelasById.get(selectedKelasId);

    if (!target) {
      setSingleError("Kelas tujuan tidak ditemukan.");
      return;
    }

    const currentUids = getKelasAsistenUids(target);

    if (currentUids.includes(resolved.user.uid)) {
      setSingleError("Asisten tersebut sudah ditugaskan pada kelas ini.");
      return;
    }

    if (currentUids.length >= 2) {
      setSingleError("Kelas sudah memiliki maksimal dua Asisten.");
      return;
    }

    setSaving(true);

    const res = await assignAsprakToKelas(selectedKelasId, resolved.user.uid);

    setSaving(false);

    if (!res.ok) {
      setSingleError(res.message);
      return;
    }

    setSingleSuccess(
      `${resolved.user.nama} berhasil ditugaskan ke ${target.nama}.`,
    );

    setIdentifierInput("");
  };

  // ==========================================================
  // CSV EVALUATION
  // ==========================================================

  const reevaluateAllRows = (nextRows: BulkAsprakRow[]): BulkAsprakRow[] => {
    const seenPairs = new Set<string>();

    return nextRows.map((row) => {
      const evaluated = evaluateBulkAsprakRow(
        {
          rowNumber: row.rowNumber,
          identifier: row.identifier,
          targetKelasId: row.targetKelasId,
        },
        asprakUsers,
        kelasById,
        seenPairs,
        row.status === "REJECTED" || row.status === "ACCEPTED"
          ? row.status
          : undefined,
      );

      // Catat hanya pasangan kelas dan UID yang valid.
      // Kelas yang sama boleh muncul maksimal dua kali,
      // selama Asistennya berbeda dan kapasitas masih tersedia.
      if (
        evaluated.status === "VALID" &&
        evaluated.resolvedUid &&
        evaluated.targetKelasId
      ) {
        seenPairs.add(`${evaluated.targetKelasId}::${evaluated.resolvedUid}`);
      }

      return evaluated;
    });
  };

  const handleParseCsv = () => {
    setBulkError("");
    setSummary(undefined);
    setEditingIndex(null);

    const parsed = parseAndEvaluateAsprakCsv(
      csvInput,
      asprakUsers,
      kelasList ?? [],
    );

    if (!parsed.length) {
      setBulkError("Masukkan baris CSV Asisten terlebih dahulu.");
      return;
    }

    setRows(parsed);
  };

  const setRowDecision = (idx: number, decision: "ACCEPTED" | "REJECTED") => {
    setRows((prev) => {
      const updated = prev.map((row, i) =>
        i === idx ? { ...row, status: decision } : row,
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
      const updated = prev.map((row, i) =>
        i === editingIndex
          ? {
              ...row,
              identifier: draftIdentifier.trim(),
              targetKelasId: draftKelasId.trim(),
              status: "VALID" as const,
            }
          : row,
      );

      return reevaluateAllRows(updated);
    });

    setEditingIndex(null);
  };

  const handleCommitBulk = async () => {
    if (!rows.length || saving) return;

    setSaving(true);
    setBulkError("");
    setSummary(undefined);

    const res = await commitAcceptedAsprakRows(rows);

    setSaving(false);

    if (!res.ok) {
      setBulkError(res.message);
      return;
    }

    setSummary(res.data);
  };

  // ==========================================================
  // RENDER
  // ==========================================================

  return (
    <>
      <ScrollView contentContainerStyle={surface.page}>
        <ScreenHeading title="Kelola Asprak" />

        <View style={styles.topActions}>
          <Action
            label="+ Tugaskan Asprak"
            disabled={saving}
            onPress={() => {
              setSingleError("");
              setSingleSuccess("");
              setSingleOpen(true);
            }}
          />

          <Action
            label="Bulk import Asprak (CSV)"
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
          <ScreenState title="Memuat penugasan Asprak..." loading />
        ) : kelasList.length === 0 ? (
          <ScreenState
            title="Belum ada kelas praktikum"
            description="Belum ada kelas untuk penugasan Asprak."
          />
        ) : (
          kelasList.map((kelas) => {
            const assignedUids = getKelasAsistenUids(kelas);

            const assignedUsers = assignedUids.map((uid) => ({
              uid,
              user: asprakByUid.get(uid),
            }));

            return (
              <View key={kelas.id} style={[surface.panel, styles.card]}>
                <View style={styles.rowHeader}>
                  <Text style={type.title}>{kelas.praktikum}</Text>

                  <Stamp label="ASISTEN" />
                </View>

                <Text style={type.body}>{kelas.nama}</Text>

                <Text style={type.label}>
                  Asisten ({assignedUids.length}/2)
                </Text>

                {assignedUsers.length === 0 ? (
                  <Text style={type.muted}>
                    Belum ada Asisten yang ditugaskan.
                  </Text>
                ) : (
                  assignedUsers.map(({ uid, user }, index) => (
                    <Text key={uid} style={type.muted}>
                      {`Asisten ${index + 1}: `}
                      {user ? `${user.nama} (${user.email})` : uid}
                    </Text>
                  ))
                )}

                {assignedUids.length < 2 ? (
                  <Text style={styles.capacityText}>
                    Tersedia {2 - assignedUids.length} slot Asisten.
                  </Text>
                ) : (
                  <Text style={styles.fullText}>
                    Kapasitas Asisten sudah penuh.
                  </Text>
                )}
              </View>
            );
          })
        )}
      </ScrollView>

      {/* ======================================================
          SINGLE ASSIGNMENT SHEET
      ====================================================== */}

      {singleOpen ? (
        <Sheet
          visible
          title="Tugaskan Asprak ke Kelas"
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
            label="Kelas / Praktikum"
            value={selectedKelasId}
            disabled={saving}
            options={kelasOptions}
            onChange={setSelectedKelasId}
          />

          {selectedKelasId
            ? (() => {
                const target = kelasById.get(selectedKelasId);
                const count = target ? getKelasAsistenUids(target).length : 0;

                return (
                  <Notice
                    message={
                      count >= 2
                        ? "Kelas ini sudah memiliki dua Asisten."
                        : `Kelas ini memiliki ${count} Asisten. Masih tersedia ${2 - count} slot.`
                    }
                    tone={count >= 2 ? "warning" : "info"}
                  />
                );
              })()
            : null}

          <FieldGroup label="Email / UID / NIM Asprak">
            <Field
              value={identifierInput}
              editable={!saving}
              autoCapitalize="none"
              onChangeText={setIdentifierInput}
              placeholder="Contoh: asprak1@kampus.ac.id"
            />
          </FieldGroup>

          {singleError ? <Notice message={singleError} /> : null}

          {singleSuccess ? (
            <Notice message={singleSuccess} tone="success" />
          ) : null}
        </Sheet>
      ) : null}

      {/* ======================================================
          BULK CSV IMPORT SHEET
      ====================================================== */}

      {bulkOpen ? (
        <Sheet
          visible
          title="Bulk Import Asprak"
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
                  : "Lihat template CSV Asprak"
              }
              variant="quiet"
              onPress={() => setShowTemplate((prev) => !prev)}
            />

            <Action
              label="Isi contoh template"
              variant="quiet"
              onPress={() => {
                setCsvInput(getAsprakCsvTemplate());
                setShowTemplate(true);
              }}
            />
          </View>

          {showTemplate ? (
            <View style={[surface.panel, styles.templateBox]}>
              <Text style={type.label}>Template CSV Khusus Asprak</Text>

              <Text style={type.muted}>
                Kolom: identifier (email/UID/NIM),targetKelasId
              </Text>

              <Text style={type.mono}>{getAsprakCsvTemplate()}</Text>

              <Text style={type.muted}>
                Dua Asisten berbeda boleh menggunakan targetKelasId yang sama,
                selama kelas belum memiliki dua Asisten.
              </Text>
            </View>
          ) : null}

          <FieldGroup label="Data CSV Asprak">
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
              <Text style={type.title}>Ringkasan Import Asprak</Text>

              <Text style={type.body}>
                Total: {summary.total} · Berhasil: {summary.accepted}
                {" · "}Ditolak: {summary.rejected}
                {" · "}Gagal: {summary.failed}
              </Text>

              {summary.reasons.map((reason, index) => (
                <Text key={index} style={type.muted}>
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

              <FieldGroup label="Identifier (Email/UID/NIM)">
                <Field
                  value={draftIdentifier}
                  editable={!saving}
                  autoCapitalize="none"
                  onChangeText={setDraftIdentifier}
                />
              </FieldGroup>

              <Dropdown
                label="Kelas tujuan"
                value={draftKelasId}
                disabled={saving}
                options={kelasOptions}
                onChange={setDraftKelasId}
              />

              <View style={styles.cardActions}>
                <Action
                  label="Batal edit"
                  variant="secondary"
                  disabled={saving}
                  onPress={() => setEditingIndex(null)}
                />

                <Action
                  label="Terapkan"
                  disabled={saving}
                  onPress={saveRowEdit}
                />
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
  card: {
    padding: space.inset,
    gap: space.xs,
    marginBottom: space.sm,
  },
  cardActions: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: space.xs,
    marginTop: space.xs,
  },
  templateBox: {
    padding: space.md,
    gap: space.xs,
    marginVertical: space.xs,
  },
  rowHeader: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    gap: space.xs,
  },
  errText: {
    color: color.cobalt,
  },
  capacityText: {
    color: color.muted,
    fontSize: 12,
  },
  fullText: {
    color: color.cobalt,
    fontSize: 12,
  },
});
