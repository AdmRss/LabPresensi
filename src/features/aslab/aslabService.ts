import type { LokasiPraktikum } from "@/features/kelola/kelolaService";
import { db } from "@/lib/firebase";
import type { AppUser, Kelas, Result } from "@/types";
import { mapFirebaseError } from "@/utils/firebaseError";
import {
  arrayRemove,
  arrayUnion,
  collection,
  doc,
  getDocFromServer,
  getDocs,
  query,
  runTransaction,
  setDoc,
  updateDoc,
  where,
} from "firebase/firestore";

// ============================================================
// TYPES
// ============================================================

export type LabRecord = LokasiPraktikum & {
  praktikum?: string;
  gracePeriodMinutes?: number;
};

export type BulkRowStatus = "VALID" | "NEEDS_FIX" | "ACCEPTED" | "REJECTED";

export type BulkLabRow = {
  rowNumber: number;
  nama: string;
  praktikum: string;
  latitude: string;
  longitude: string;
  radiusMeters: string;
  gracePeriodMinutes: string;
  status: BulkRowStatus;
  errors: string[];
};

export type BulkMemberRow = {
  rowNumber: number;
  identifier: string;
  targetKelasId: string;
  status: BulkRowStatus;
  errors: string[];
  resolvedUid?: string;
  resolvedName?: string;
};

export type BulkSummary = {
  total: number;
  accepted: number;
  rejected: number;
  failed: number;
  reasons: string[];
};

export type BulkPraktikanRow = {
  rowNumber: number;
  identifier: string;
  targetKelasId: string;
  status: BulkRowStatus;
  errors: string[];
  resolvedUid?: string;
  resolvedName?: string;
  resolvedNim?: string;
};

export type BulkAsprakRow = {
  rowNumber: number;
  identifier: string;
  targetKelasId: string;
  status: BulkRowStatus;
  errors: string[];
  resolvedUid?: string;
  resolvedName?: string;
  resolvedEmail?: string;
};

// ============================================================
// INTERNAL HELPERS
// ============================================================

/**
 * Mengambil daftar Asisten suatu kelas.
 *
 * asistenUids merupakan field utama.
 * asistenId hanya digunakan sebagai fallback untuk dokumen lama.
 */
function getKelasAsistenUids(
  kelas: Partial<Kelas> & { asistenUids?: string[] },
): string[] {
  if (Array.isArray(kelas.asistenUids)) {
    return [...new Set(kelas.asistenUids.filter(Boolean))];
  }

  return kelas.asistenId ? [kelas.asistenId] : [];
}

/**
 * Membuat key unik untuk pasangan kelas dan Asisten.
 * Digunakan untuk mendeteksi duplikasi dalam CSV.
 */
function getAsprakPairKey(kelasId: string, uid: string): string {
  return `${kelasId}::${uid}`;
}

/**
 * Menghitung jumlah Asisten yang sudah direncanakan
 * untuk suatu kelas dalam proses evaluasi CSV.
 */
function countAsprakRowsForKelas(
  kelasId: string,
  seenPairs: Set<string>,
): number {
  const prefix = `${kelasId}::`;

  return [...seenPairs].filter((key) => key.startsWith(prefix)).length;
}

// ============================================================
// LAB VALIDATION
// ============================================================

export function validateLabCoordinates(
  latStr: string,
  lonStr: string,
): {
  ok: boolean;
  latitude?: number;
  longitude?: number;
  error?: string;
} {
  const latTrim = latStr.trim();
  const lonTrim = lonStr.trim();

  if (!latTrim && !lonTrim) {
    return { ok: true };
  }

  if (!latTrim || !lonTrim) {
    return {
      ok: false,
      error: "Latitude dan longitude harus diisi bersamaan.",
    };
  }

  const latitude = Number(latTrim);
  const longitude = Number(lonTrim);

  if (!Number.isFinite(latitude) || latitude < -90 || latitude > 90) {
    return {
      ok: false,
      error: "Latitude harus di antara -90 dan 90.",
    };
  }

  if (!Number.isFinite(longitude) || longitude < -180 || longitude > 180) {
    return {
      ok: false,
      error: "Longitude harus di antara -180 dan 180.",
    };
  }

  return { ok: true, latitude, longitude };
}

export function validatePositiveNumber(
  raw: string,
  label: string,
): {
  ok: boolean;
  value?: number;
  error?: string;
} {
  const trimmed = raw.trim();

  if (!trimmed) {
    return { ok: true };
  }

  const parsed = Number(trimmed);

  if (!Number.isFinite(parsed) || parsed <= 0) {
    return {
      ok: false,
      error: `${label} harus berupa angka lebih besar dari 0.`,
    };
  }

  return { ok: true, value: parsed };
}

// ============================================================
// LAB CSV
// ============================================================

export function evaluateBulkLabRow(
  row: Omit<BulkLabRow, "status" | "errors">,
  existingNames: Set<string>,
  overrideStatus?: BulkRowStatus,
): BulkLabRow {
  const errors: string[] = [];
  const cleanName = row.nama.trim();

  if (!cleanName) {
    errors.push("Nama laboratorium wajib diisi.");
  } else if (existingNames.has(cleanName.toLowerCase())) {
    errors.push("Nama laboratorium sudah terdaftar.");
  }

  const coords = validateLabCoordinates(row.latitude, row.longitude);

  if (!coords.ok && coords.error) {
    errors.push(coords.error);
  }

  const radius = validatePositiveNumber(row.radiusMeters, "Radius");

  if (!radius.ok && radius.error) {
    errors.push(radius.error);
  }

  const grace = validatePositiveNumber(row.gracePeriodMinutes, "Grace period");

  if (!grace.ok && grace.error) {
    errors.push(grace.error);
  }

  const computedStatus: BulkRowStatus = errors.length ? "NEEDS_FIX" : "VALID";

  const status =
    overrideStatus === "REJECTED"
      ? "REJECTED"
      : overrideStatus === "ACCEPTED" && errors.length === 0
        ? "ACCEPTED"
        : computedStatus;

  return {
    ...row,
    status,
    errors,
  };
}

export function getLabCsvTemplate(): string {
  return [
    "nama,praktikum,latitude,longitude,radiusMeters,gracePeriodMinutes",
    "Lab Komputer 1,Dasar Pemrograman,-7.0482375,110.4407656,25,15",
  ].join("\n");
}

export function parseLabCsv(
  csvText: string,
  existingNames: Set<string>,
): BulkLabRow[] {
  const lines = csvText
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);

  if (!lines.length) {
    return [];
  }

  const firstCells = lines[0]
    .split(",")
    .map((cell) => cell.trim().toLowerCase());

  const hasHeader = firstCells[0] === "nama" || firstCells[0] === "name";

  const dataLines = hasHeader ? lines.slice(1) : lines;

  return dataLines.map((line, idx) => {
    const cols = line.split(",").map((cell) => cell.trim());

    return evaluateBulkLabRow(
      {
        rowNumber: idx + 1,
        nama: cols[0] ?? "",
        praktikum: cols[1] ?? "",
        latitude: cols[2] ?? "",
        longitude: cols[3] ?? "",
        radiusMeters: cols[4] ?? "",
        gracePeriodMinutes: cols[5] ?? "",
      },
      existingNames,
    );
  });
}

export async function commitAcceptedLabs(
  rows: BulkLabRow[],
): Promise<Result<BulkSummary>> {
  const accepted = rows.filter(
    (row) => row.status === "ACCEPTED" || row.status === "VALID",
  );

  const rejectedCount = rows.filter((row) => row.status === "REJECTED").length;

  const reasons: string[] = [];
  let saved = 0;
  let failed = 0;

  for (const row of accepted) {
    if (row.errors.length) {
      failed += 1;
      reasons.push(`Baris ${row.rowNumber}: ${row.errors.join("; ")}`);
      continue;
    }

    const coords = validateLabCoordinates(row.latitude, row.longitude);

    const radius = validatePositiveNumber(row.radiusMeters, "Radius");

    const grace = validatePositiveNumber(
      row.gracePeriodMinutes,
      "Grace period",
    );

    try {
      const ref = doc(collection(db, "lokasiPraktikum"));

      await setDoc(ref, {
        nama: row.nama.trim(),
        ...(row.praktikum.trim() ? { praktikum: row.praktikum.trim() } : {}),
        ...(coords.latitude !== undefined ? { latitude: coords.latitude } : {}),
        ...(coords.longitude !== undefined
          ? { longitude: coords.longitude }
          : {}),
        ...(radius.value !== undefined ? { radiusMeters: radius.value } : {}),
        ...(grace.value !== undefined
          ? { gracePeriodMinutes: grace.value }
          : {}),
        archived: false,
      });

      saved += 1;
    } catch (error) {
      failed += 1;
      reasons.push(
        `Baris ${row.rowNumber} (${row.nama}): ${mapFirebaseError(error)}`,
      );
    }
  }

  return {
    ok: true,
    data: {
      total: rows.length,
      accepted: saved,
      rejected: rejectedCount,
      failed,
      reasons,
    },
  };
}

// ============================================================
// PRAKTIKAN ASSIGNMENT
// ============================================================

export async function assignPraktikanToKelas(
  kelasId: string,
  praktikanUid: string,
): Promise<Result> {
  try {
    const userSnap = await getDocFromServer(doc(db, "users", praktikanUid));

    if (!userSnap.exists()) {
      return {
        ok: false,
        code: "USER_NOT_FOUND",
        message: "Akun praktikan tidak ditemukan.",
      };
    }

    if (userSnap.data()?.role !== "PRAKTIKAN") {
      return {
        ok: false,
        code: "INVALID_ROLE",
        message: "Pengguna harus memiliki role PRAKTIKAN.",
      };
    }

    await updateDoc(doc(db, "kelas", kelasId), {
      pesertaUids: arrayUnion(praktikanUid),
    });

    return { ok: true, data: undefined };
  } catch (error) {
    return {
      ok: false,
      code: "ASSIGN_PRAKTIKAN_FAILED",
      message: mapFirebaseError(error),
    };
  }
}

// ============================================================
// ASPRAK / ASISTEN ASSIGNMENT
// ============================================================

/**
 * Menambahkan Asisten ke kelas.
 *
 * Aturan:
 * - Satu kelas minimal memiliki satu Asisten.
 * - Satu kelas maksimal memiliki dua Asisten.
 * - Asisten yang sama tidak boleh ditambahkan dua kali.
 * - asistenUids menjadi field utama.
 * - asistenId lama hanya digunakan sebagai fallback.
 */
export async function assignAsprakToKelas(
  kelasId: string,
  asprakUid: string,
): Promise<Result> {
  try {
    await runTransaction(db, async (tx) => {
      const kelasRef = doc(db, "kelas", kelasId);
      const userRef = doc(db, "users", asprakUid);

      const [kelasSnap, userSnap] = await Promise.all([
        tx.get(kelasRef),
        tx.get(userRef),
      ]);

      if (!kelasSnap.exists()) {
        throw new Error("Kelas tidak ditemukan.");
      }

      if (!userSnap.exists()) {
        throw new Error("Akun Asisten tidak ditemukan.");
      }

      if (userSnap.data()?.role !== "ASISTEN") {
        throw new Error("Pengguna harus memiliki role ASISTEN.");
      }

      const kelasData = kelasSnap.data() as Kelas;
      const currentUids = getKelasAsistenUids(kelasData);

      if (currentUids.includes(asprakUid)) {
        throw new Error("Asisten sudah ditugaskan pada kelas ini.");
      }

      if (currentUids.length >= 2) {
        throw new Error("Kelas sudah memiliki maksimal dua Asisten.");
      }

      tx.update(kelasRef, {
        asistenUids: [...currentUids, asprakUid],
      });
    });

    return { ok: true, data: undefined };
  } catch (error) {
    return {
      ok: false,
      code: "ASSIGN_ASPRAK_FAILED",
      message: mapFirebaseError(error),
    };
  }
}

// ============================================================
// PRAKTIKAN TRANSFER
// ============================================================

export async function transferPraktikanKelas(params: {
  fromKelasId: string;
  toKelasId: string;
  praktikanUid: string;
}): Promise<Result> {
  if (params.fromKelasId === params.toKelasId) {
    return {
      ok: false,
      code: "SAME_TARGET",
      message: "Kelas asal dan tujuan tidak boleh sama.",
    };
  }

  try {
    await runTransaction(db, async (tx) => {
      const fromRef = doc(db, "kelas", params.fromKelasId);
      const toRef = doc(db, "kelas", params.toKelasId);

      const [fromSnap, toSnap] = await Promise.all([
        tx.get(fromRef),
        tx.get(toRef),
      ]);

      if (!fromSnap.exists() || !toSnap.exists()) {
        throw new Error("Kelas asal atau tujuan tidak ditemukan.");
      }

      const fromData = fromSnap.data() as Kelas;

      if (!fromData.pesertaUids?.includes(params.praktikanUid)) {
        throw new Error("Praktikan tidak terdaftar pada kelas asal.");
      }

      tx.update(fromRef, {
        pesertaUids: arrayRemove(params.praktikanUid),
      });

      tx.update(toRef, {
        pesertaUids: arrayUnion(params.praktikanUid),
      });
    });

    return { ok: true, data: undefined };
  } catch (error) {
    return {
      ok: false,
      code: "TRANSFER_PRAKTIKAN_FAILED",
      message: mapFirebaseError(error),
    };
  }
}

// ============================================================
// ASPRAK / ASISTEN TRANSFER
// ============================================================

/**
 * Memindahkan satu Asisten dari kelas asal ke kelas tujuan.
 *
 * Aturan:
 * - Kelas asal harus tetap memiliki minimal satu Asisten.
 * - Kelas tujuan maksimal memiliki dua Asisten.
 * - Asisten yang dipindahkan harus terdaftar di kelas asal.
 * - Asisten tidak boleh sudah terdaftar di kelas tujuan.
 * - Identitas Asisten lain tidak boleh tertimpa.
 */
export async function transferAsprakKelas(params: {
  fromKelasId: string;
  toKelasId: string;
  asprakUid: string;
}): Promise<Result> {
  if (params.fromKelasId === params.toKelasId) {
    return {
      ok: false,
      code: "SAME_TARGET",
      message: "Kelas asal dan tujuan tidak boleh sama.",
    };
  }

  try {
    await runTransaction(db, async (tx) => {
      const fromRef = doc(db, "kelas", params.fromKelasId);
      const toRef = doc(db, "kelas", params.toKelasId);

      const [fromSnap, toSnap] = await Promise.all([
        tx.get(fromRef),
        tx.get(toRef),
      ]);

      if (!fromSnap.exists() || !toSnap.exists()) {
        throw new Error("Kelas asal atau tujuan tidak ditemukan.");
      }

      const fromData = fromSnap.data() as Kelas;
      const toData = toSnap.data() as Kelas;

      const fromUids = getKelasAsistenUids(fromData);
      const toUids = getKelasAsistenUids(toData);

      if (!fromUids.includes(params.asprakUid)) {
        throw new Error("Asisten tidak terdaftar pada kelas asal.");
      }

      if (fromUids.length <= 1) {
        throw new Error(
          "Kelas asal harus tetap memiliki minimal satu Asisten.",
        );
      }

      if (toUids.includes(params.asprakUid)) {
        throw new Error("Asisten sudah terdaftar pada kelas tujuan.");
      }

      if (toUids.length >= 2) {
        throw new Error("Kelas tujuan sudah memiliki maksimal dua Asisten.");
      }

      const nextFromUids = fromUids.filter((uid) => uid !== params.asprakUid);

      const nextToUids = [...toUids, params.asprakUid];

      tx.update(fromRef, {
        asistenUids: nextFromUids,
      });

      tx.update(toRef, {
        asistenUids: nextToUids,
      });
    });

    return { ok: true, data: undefined };
  } catch (error) {
    return {
      ok: false,
      code: "TRANSFER_ASPRAK_FAILED",
      message: mapFirebaseError(error),
    };
  }
}

// ============================================================
// USER LOOKUP
// ============================================================

export async function findUsersByRole(
  role: AppUser["role"],
): Promise<Result<AppUser[]>> {
  try {
    const snap = await getDocs(
      query(collection(db, "users"), where("role", "==", role)),
    );

    return {
      ok: true,
      data: snap.docs.map((d) => ({
        ...(d.data() as AppUser),
        uid: d.id,
      })),
    };
  } catch (error) {
    return {
      ok: false,
      code: "READ_USERS_FAILED",
      message: mapFirebaseError(error),
    };
  }
}

// ============================================================
// PRAKTIKAN CSV
// ============================================================

export function getPraktikanCsvTemplate(): string {
  return [
    "identifier,targetKelasId",
    "24060122140001,53R5GQ9C4pTPq2Ae5DWJ",
  ].join("\n");
}

export async function resolvePraktikanIdentifier(
  rawIdentifier: string,
  usersByRolePraktikan: AppUser[],
): Promise<{
  ok: boolean;
  user?: AppUser;
  error?: string;
}> {
  const clean = rawIdentifier.trim();

  if (!clean) {
    return {
      ok: false,
      error: "Identifier praktikan (NIM/email/UID) wajib diisi.",
    };
  }

  const lower = clean.toLowerCase();

  const matched = usersByRolePraktikan.find(
    (user) =>
      user.uid === clean ||
      (user.nim && user.nim.trim() === clean) ||
      (user.email && user.email.trim().toLowerCase() === lower),
  );

  if (!matched) {
    return {
      ok: false,
      error: `Praktikan "${clean}" tidak ditemukan atau bukan role PRAKTIKAN.`,
    };
  }

  return {
    ok: true,
    user: matched,
  };
}

export function evaluateBulkPraktikanRow(
  row: Omit<
    BulkPraktikanRow,
    "status" | "errors" | "resolvedUid" | "resolvedName" | "resolvedNim"
  >,
  usersByRolePraktikan: AppUser[],
  kelasById: Map<string, Kelas>,
  seenPairsInBatch: Set<string>,
  overrideStatus?: BulkRowStatus,
): BulkPraktikanRow {
  const errors: string[] = [];
  const cleanId = row.identifier.trim();
  const cleanKelasId = row.targetKelasId.trim();

  const targetKelas = cleanKelasId ? kelasById.get(cleanKelasId) : undefined;

  if (!cleanKelasId) {
    errors.push("targetKelasId wajib diisi.");
  } else if (!targetKelas) {
    errors.push(`Kelas "${cleanKelasId}" tidak ditemukan.`);
  }

  const lower = cleanId.toLowerCase();

  const matchedUser = cleanId
    ? usersByRolePraktikan.find(
        (user) =>
          user.uid === cleanId ||
          (user.nim && user.nim.trim() === cleanId) ||
          (user.email && user.email.trim().toLowerCase() === lower),
      )
    : undefined;

  if (!cleanId) {
    errors.push("Identifier praktikan wajib diisi.");
  } else if (!matchedUser) {
    errors.push(`Praktikan "${cleanId}" tidak ditemukan.`);
  } else if (targetKelas) {
    if (targetKelas.pesertaUids?.includes(matchedUser.uid)) {
      errors.push("Praktikan sudah terdaftar pada kelas ini.");
    }

    const pairKey = `${targetKelas.id}::${matchedUser.uid}`;

    if (seenPairsInBatch.has(pairKey)) {
      errors.push(
        "Duplikat penugasan praktikan pada kelas yang sama dalam file.",
      );
    }
  }

  const computedStatus: BulkRowStatus = errors.length ? "NEEDS_FIX" : "VALID";

  const status =
    overrideStatus === "REJECTED"
      ? "REJECTED"
      : overrideStatus === "ACCEPTED" && errors.length === 0
        ? "ACCEPTED"
        : computedStatus;

  return {
    ...row,
    identifier: cleanId,
    targetKelasId: cleanKelasId,
    status,
    errors,
    resolvedUid: matchedUser?.uid,
    resolvedName: matchedUser?.nama,
    resolvedNim: matchedUser?.nim ?? undefined,
  };
}

export function parseAndEvaluatePraktikanCsv(
  csvText: string,
  usersByRolePraktikan: AppUser[],
  kelasList: Kelas[],
): BulkPraktikanRow[] {
  const lines = csvText
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);

  if (!lines.length) {
    return [];
  }

  const firstCells = lines[0]
    .split(",")
    .map((cell) => cell.trim().toLowerCase());

  const hasHeader =
    firstCells[0] === "identifier" ||
    firstCells[0] === "nim" ||
    firstCells[0] === "email";

  const dataLines = hasHeader ? lines.slice(1) : lines;

  const kelasById = new Map<string, Kelas>(
    kelasList.map((kelas) => [kelas.id, kelas]),
  );

  const seenPairs = new Set<string>();

  return dataLines.map((line, idx) => {
    const cols = line.split(",").map((cell) => cell.trim());

    const row = evaluateBulkPraktikanRow(
      {
        rowNumber: idx + 1,
        identifier: cols[0] ?? "",
        targetKelasId: cols[1] ?? "",
      },
      usersByRolePraktikan,
      kelasById,
      seenPairs,
    );

    if (row.resolvedUid && row.targetKelasId) {
      seenPairs.add(`${row.targetKelasId}::${row.resolvedUid}`);
    }

    return row;
  });
}

export async function commitAcceptedPraktikanRows(
  rows: BulkPraktikanRow[],
): Promise<Result<BulkSummary>> {
  const accepted = rows.filter(
    (row) => row.status === "ACCEPTED" || row.status === "VALID",
  );

  const rejectedCount = rows.filter((row) => row.status === "REJECTED").length;

  const reasons: string[] = [];
  let saved = 0;
  let failed = 0;

  for (const row of accepted) {
    if (row.errors.length || !row.resolvedUid || !row.targetKelasId) {
      failed += 1;
      reasons.push(
        `Baris ${row.rowNumber}: ${
          row.errors.join("; ") || "Data baris belum valid."
        }`,
      );
      continue;
    }

    const result = await assignPraktikanToKelas(
      row.targetKelasId,
      row.resolvedUid,
    );

    if (result.ok) {
      saved += 1;
    } else {
      failed += 1;
      reasons.push(
        `Baris ${row.rowNumber} (${row.identifier}): ${result.message}`,
      );
    }
  }

  return {
    ok: true,
    data: {
      total: rows.length,
      accepted: saved,
      rejected: rejectedCount,
      failed,
      reasons,
    },
  };
}

// ============================================================
// ASPRAK / ASISTEN CSV
// ============================================================

export function getAsprakCsvTemplate(): string {
  return [
    "identifier,targetKelasId",
    "asprak1@kampus.ac.id,53R5GQ9C4pTPq2Ae5DWJ",
    "asprak2@kampus.ac.id,53R5GQ9C4pTPq2Ae5DWJ",
  ].join("\n");
}

export function resolveAsprakIdentifier(
  rawIdentifier: string,
  usersByRoleAsisten: AppUser[],
): {
  ok: boolean;
  user?: AppUser;
  error?: string;
} {
  const clean = rawIdentifier.trim();

  if (!clean) {
    return {
      ok: false,
      error: "Identifier Asisten (email/UID/NIM) wajib diisi.",
    };
  }

  const lower = clean.toLowerCase();

  const matched = usersByRoleAsisten.find(
    (user) =>
      user.uid === clean ||
      (user.email && user.email.trim().toLowerCase() === lower) ||
      (user.nim && user.nim.trim() === clean),
  );

  if (!matched) {
    return {
      ok: false,
      error: `Asisten "${clean}" tidak ditemukan atau bukan role ASISTEN.`,
    };
  }

  return {
    ok: true,
    user: matched,
  };
}

/**
 * Mengevaluasi satu baris CSV Asisten.
 *
 * seenKelasInBatch menyimpan pasangan:
 * kelasId::asistenUid
 *
 * Dengan demikian:
 * - UID yang sama pada kelas yang sama dianggap duplikat.
 * - UID berbeda pada kelas yang sama diperbolehkan.
 * - Jumlah total Asisten tetap dibatasi maksimal dua.
 */
export function evaluateBulkAsprakRow(
  row: Omit<
    BulkAsprakRow,
    "status" | "errors" | "resolvedUid" | "resolvedName" | "resolvedEmail"
  >,
  usersByRoleAsisten: AppUser[],
  kelasById: Map<string, Kelas>,
  seenKelasInBatch: Set<string>,
  overrideStatus?: BulkRowStatus,
): BulkAsprakRow {
  const errors: string[] = [];

  const cleanId = row.identifier.trim();
  const cleanKelasId = row.targetKelasId.trim();

  const targetKelas = cleanKelasId ? kelasById.get(cleanKelasId) : undefined;

  if (!cleanKelasId) {
    errors.push("targetKelasId wajib diisi.");
  } else if (!targetKelas) {
    errors.push(`Kelas "${cleanKelasId}" tidak ditemukan.`);
  }

  const resolved = cleanId
    ? resolveAsprakIdentifier(cleanId, usersByRoleAsisten)
    : {
        ok: false,
        error: "Identifier Asisten wajib diisi.",
      };

  if (!resolved.ok || !resolved.user) {
    errors.push(resolved.error ?? "Asisten tidak valid.");
  } else if (targetKelas) {
    const currentUids = getKelasAsistenUids(targetKelas);

    if (currentUids.includes(resolved.user.uid)) {
      errors.push("Asisten sudah terdaftar pada kelas ini.");
    }

    const pairKey = getAsprakPairKey(targetKelas.id, resolved.user.uid);

    if (seenKelasInBatch.has(pairKey)) {
      errors.push(
        "Asisten yang sama sudah ditugaskan pada kelas ini di baris sebelumnya.",
      );
    }

    const plannedCount = countAsprakRowsForKelas(
      targetKelas.id,
      seenKelasInBatch,
    );

    if (currentUids.length + plannedCount >= 2) {
      errors.push("Kelas hanya dapat memiliki maksimal dua Asisten.");
    }
  }

  const computedStatus: BulkRowStatus = errors.length ? "NEEDS_FIX" : "VALID";

  const status =
    overrideStatus === "REJECTED"
      ? "REJECTED"
      : overrideStatus === "ACCEPTED" && errors.length === 0
        ? "ACCEPTED"
        : computedStatus;

  return {
    ...row,
    identifier: cleanId,
    targetKelasId: cleanKelasId,
    status,
    errors,
    resolvedUid: resolved.user?.uid,
    resolvedName: resolved.user?.nama,
    resolvedEmail: resolved.user?.email,
  };
}

export function parseAndEvaluateAsprakCsv(
  csvText: string,
  usersByRoleAsisten: AppUser[],
  kelasList: Kelas[],
): BulkAsprakRow[] {
  const lines = csvText
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);

  if (!lines.length) {
    return [];
  }

  const firstCells = lines[0]
    .split(",")
    .map((cell) => cell.trim().toLowerCase());

  const hasHeader =
    firstCells[0] === "identifier" ||
    firstCells[0] === "email" ||
    firstCells[0] === "uid" ||
    firstCells[0] === "asprak";

  const dataLines = hasHeader ? lines.slice(1) : lines;

  const kelasById = new Map<string, Kelas>(
    kelasList.map((kelas) => [kelas.id, kelas]),
  );

  const seenKelasInBatch = new Set<string>();

  return dataLines.map((line, idx) => {
    const cols = line.split(",").map((cell) => cell.trim());

    const evaluated = evaluateBulkAsprakRow(
      {
        rowNumber: idx + 1,
        identifier: cols[0] ?? "",
        targetKelasId: cols[1] ?? "",
      },
      usersByRoleAsisten,
      kelasById,
      seenKelasInBatch,
    );

    // Hanya masukkan pasangan yang valid ke daftar penugasan.
    // Baris yang tidak valid tidak menggunakan slot kelas.
    if (
      evaluated.status === "VALID" &&
      evaluated.resolvedUid &&
      evaluated.targetKelasId
    ) {
      seenKelasInBatch.add(
        getAsprakPairKey(evaluated.targetKelasId, evaluated.resolvedUid),
      );
    }

    return evaluated;
  });
}

export async function commitAcceptedAsprakRows(
  rows: BulkAsprakRow[],
): Promise<Result<BulkSummary>> {
  const accepted = rows.filter(
    (row) => row.status === "ACCEPTED" || row.status === "VALID",
  );

  const rejectedCount = rows.filter((row) => row.status === "REJECTED").length;

  const reasons: string[] = [];
  let saved = 0;
  let failed = 0;

  for (const row of accepted) {
    if (row.errors.length || !row.resolvedUid || !row.targetKelasId) {
      failed += 1;

      reasons.push(
        `Baris ${row.rowNumber}: ${
          row.errors.join("; ") || "Data baris belum valid."
        }`,
      );

      continue;
    }

    // Fungsi ini memvalidasi ulang jumlah Asisten
    // menggunakan transaksi sebelum menyimpan perubahan.
    const result = await assignAsprakToKelas(
      row.targetKelasId,
      row.resolvedUid,
    );

    if (result.ok) {
      saved += 1;
    } else {
      failed += 1;

      reasons.push(
        `Baris ${row.rowNumber} (${row.identifier}): ${result.message}`,
      );
    }
  }

  return {
    ok: true,
    data: {
      total: rows.length,
      accepted: saved,
      rejected: rejectedCount,
      failed,
      reasons,
    },
  };
}
