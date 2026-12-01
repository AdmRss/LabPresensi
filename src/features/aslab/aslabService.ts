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
  identifier: string; // NIM, UID, or email per PM-13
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
  if (!latTrim && !lonTrim) return { ok: true };
  if (!latTrim || !lonTrim) {
    return {
      ok: false,
      error: "Latitude dan longitude harus diisi bersamaan.",
    };
  }
  const latitude = Number(latTrim);
  const longitude = Number(lonTrim);
  if (!Number.isFinite(latitude) || latitude < -90 || latitude > 90) {
    return { ok: false, error: "Latitude harus di antara -90 dan 90." };
  }
  if (!Number.isFinite(longitude) || longitude < -180 || longitude > 180) {
    return { ok: false, error: "Longitude harus di antara -180 dan 180." };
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
  if (!trimmed) return { ok: true };
  const parsed = Number(trimmed);
  if (!Number.isFinite(parsed) || parsed <= 0) {
    return {
      ok: false,
      error: `${label} harus berupa angka lebih besar dari 0.`,
    };
  }
  return { ok: true, value: parsed };
}

export function evaluateBulkLabRow(
  row: Omit<BulkLabRow, "status" | "errors">,
  existingNames: Set<string>,
  overrideStatus?: BulkRowStatus,
): BulkLabRow {
  const errors: string[] = [];
  const cleanName = row.nama.trim();
  if (!cleanName) errors.push("Nama laboratorium wajib diisi.");
  else if (existingNames.has(cleanName.toLowerCase())) {
    errors.push("Nama laboratorium sudah terdaftar.");
  }

  const coords = validateLabCoordinates(row.latitude, row.longitude);
  if (!coords.ok && coords.error) errors.push(coords.error);

  const radius = validatePositiveNumber(row.radiusMeters, "Radius");
  if (!radius.ok && radius.error) errors.push(radius.error);

  const grace = validatePositiveNumber(row.gracePeriodMinutes, "Grace period");
  if (!grace.ok && grace.error) errors.push(grace.error);

  const computedStatus: BulkRowStatus = errors.length ? "NEEDS_FIX" : "VALID";
  const status =
    overrideStatus === "REJECTED"
      ? "REJECTED"
      : overrideStatus === "ACCEPTED" && errors.length === 0
        ? "ACCEPTED"
        : computedStatus;

  return { ...row, status, errors };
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
  if (!lines.length) return [];

  const firstCells = lines[0].split(",").map((c) => c.trim().toLowerCase());
  const hasHeader = firstCells[0] === "nama" || firstCells[0] === "name";
  const dataLines = hasHeader ? lines.slice(1) : lines;

  return dataLines.map((line, idx) => {
    const cols = line.split(",").map((c) => c.trim());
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
    (r) => r.status === "ACCEPTED" || r.status === "VALID",
  );
  const rejectedCount = rows.filter((r) => r.status === "REJECTED").length;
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

export async function assignAsprakToKelas(
  kelasId: string,
  asprakUid: string,
): Promise<Result> {
  try {
    const userSnap = await getDocFromServer(doc(db, "users", asprakUid));
    if (!userSnap.exists()) {
      return {
        ok: false,
        code: "USER_NOT_FOUND",
        message: "Akun Asprak tidak ditemukan.",
      };
    }
    const role = userSnap.data()?.role;
    if (role !== "ASISTEN") {
      return {
        ok: false,
        code: "INVALID_ROLE",
        message: "Pengguna harus memiliki role ASISTEN.",
      };
    }
    await updateDoc(doc(db, "kelas", kelasId), {
      asistenId: asprakUid,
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
      tx.update(fromRef, { pesertaUids: arrayRemove(params.praktikanUid) });
      tx.update(toRef, { pesertaUids: arrayUnion(params.praktikanUid) });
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
      if (fromData.asistenId !== params.asprakUid) {
        throw new Error("Asprak bukan penanggung jawab kelas asal.");
      }
      const toData = toSnap.data() as Kelas;
      tx.update(toRef, { asistenId: params.asprakUid });
      tx.update(fromRef, { asistenId: toData.asistenId || "" });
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

export async function findUsersByRole(
  role: AppUser["role"],
): Promise<Result<AppUser[]>> {
  try {
    const snap = await getDocs(
      query(collection(db, "users"), where("role", "==", role)),
    );
    return {
      ok: true,
      data: snap.docs.map((d) => ({ ...(d.data() as AppUser), uid: d.id })),
    };
  } catch (error) {
    return {
      ok: false,
      code: "READ_USERS_FAILED",
      message: mapFirebaseError(error),
    };
  }
}

export type BulkPraktikanRow = {
  rowNumber: number;
  identifier: string; // NIM (14 digits), email, or UID
  targetKelasId: string;
  status: BulkRowStatus;
  errors: string[];
  resolvedUid?: string;
  resolvedName?: string;
  resolvedNim?: string;
};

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
    (u) =>
      u.uid === clean ||
      (u.nim && u.nim.trim() === clean) ||
      (u.email && u.email.trim().toLowerCase() === lower),
  );

  if (!matched) {
    return {
      ok: false,
      error: `Praktikan "${clean}" tidak ditemukan atau bukan role PRAKTIKAN.`,
    };
  }

  return { ok: true, user: matched };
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
        (u) =>
          u.uid === cleanId ||
          (u.nim && u.nim.trim() === cleanId) ||
          (u.email && u.email.trim().toLowerCase() === lower),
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
  if (!lines.length) return [];

  const firstCells = lines[0].split(",").map((c) => c.trim().toLowerCase());
  const hasHeader =
    firstCells[0] === "identifier" ||
    firstCells[0] === "nim" ||
    firstCells[0] === "email";
  const dataLines = hasHeader ? lines.slice(1) : lines;

  const kelasById = new Map<string, Kelas>(kelasList.map((k) => [k.id, k]));
  const seenPairs = new Set<string>();

  return dataLines.map((line, idx) => {
    const cols = line.split(",").map((c) => c.trim());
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
    (r) => r.status === "ACCEPTED" || r.status === "VALID",
  );
  const rejectedCount = rows.filter((r) => r.status === "REJECTED").length;
  const reasons: string[] = [];
  let saved = 0;
  let failed = 0;

  for (const row of accepted) {
    if (row.errors.length || !row.resolvedUid || !row.targetKelasId) {
      failed += 1;
      reasons.push(
        `Baris ${row.rowNumber}: ${row.errors.join("; ") || "Data baris belum valid."}`,
      );
      continue;
    }

    const res = await assignPraktikanToKelas(
      row.targetKelasId,
      row.resolvedUid,
    );
    if (res.ok) {
      saved += 1;
    } else {
      failed += 1;
      reasons.push(
        `Baris ${row.rowNumber} (${row.identifier}): ${res.message}`,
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

export type BulkAsprakRow = {
  rowNumber: number;
  identifier: string; // email, UID, or NIM
  targetKelasId: string;
  status: BulkRowStatus;
  errors: string[];
  resolvedUid?: string;
  resolvedName?: string;
  resolvedEmail?: string;
};

export function getAsprakCsvTemplate(): string {
  return [
    'identifier,targetKelasId',
    'asprak1@kampus.ac.id,53R5GQ9C4pTPq2Ae5DWJ',
  ].join('\n');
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
    return { ok: false, error: 'Identifier Asprak (email/UID/NIM) wajib diisi.' };
  }

  const lower = clean.toLowerCase();
  const matched = usersByRoleAsisten.find(
    u =>
      u.uid === clean ||
      (u.email && u.email.trim().toLowerCase() === lower) ||
      (u.nim && u.nim.trim() === clean),
  );

  if (!matched) {
    return { ok: false, error: `Asprak "${clean}" tidak ditemukan atau bukan role ASISTEN.` };
  }

  return { ok: true, user: matched };
}

export function evaluateBulkAsprakRow(
  row: Omit<BulkAsprakRow, 'status' | 'errors' | 'resolvedUid' | 'resolvedName' | 'resolvedEmail'>,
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
    errors.push('targetKelasId wajib diisi.');
  } else if (!targetKelas) {
    errors.push(`Kelas "${cleanKelasId}" tidak ditemukan.`);
  } else if (seenKelasInBatch.has(targetKelas.id)) {
    errors.push('Kelas ini sudah diatur penugasan Asprak pada baris sebelumnya dalam file.');
  }

  const resolved = cleanId ? resolveAsprakIdentifier(cleanId, usersByRoleAsisten) : { ok: false, error: 'Identifier Asprak wajib diisi.' };
  if (!resolved.ok || !resolved.user) {
    errors.push(resolved.error ?? 'Asprak tidak valid.');
  } else if (targetKelas && targetKelas.asistenId === resolved.user.uid) {
    errors.push('Asprak sudah menjadi penanggung jawab utama kelas ini.');
  }

  const computedStatus: BulkRowStatus = errors.length ? 'NEEDS_FIX' : 'VALID';
  const status =
    overrideStatus === 'REJECTED'
      ? 'REJECTED'
      : overrideStatus === 'ACCEPTED' && errors.length === 0
        ? 'ACCEPTED'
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
    .map(line => line.trim())
    .filter(Boolean);
  if (!lines.length) return [];

  const firstCells = lines[0].split(',').map(c => c.trim().toLowerCase());
  const hasHeader =
    firstCells[0] === 'identifier' ||
    firstCells[0] === 'email' ||
    firstCells[0] === 'uid' ||
    firstCells[0] === 'asprak';
  const dataLines = hasHeader ? lines.slice(1) : lines;

  const kelasById = new Map<string, Kelas>(kelasList.map(k => [k.id, k]));
  const seenKelasInBatch = new Set<string>();

  return dataLines.map((line, idx) => {
    const cols = line.split(',').map(c => c.trim());
    const evaluated = evaluateBulkAsprakRow(
      {
        rowNumber: idx + 1,
        identifier: cols[0] ?? '',
        targetKelasId: cols[1] ?? '',
      },
      usersByRoleAsisten,
      kelasById,
      seenKelasInBatch,
    );
    if (evaluated.targetKelasId) {
      seenKelasInBatch.add(evaluated.targetKelasId);
    }
    return evaluated;
  });
}

export async function commitAcceptedAsprakRows(rows: BulkAsprakRow[]): Promise<Result<BulkSummary>> {
  const accepted = rows.filter(r => r.status === 'ACCEPTED' || r.status === 'VALID');
  const rejectedCount = rows.filter(r => r.status === 'REJECTED').length;
  const reasons: string[] = [];
  let saved = 0;
  let failed = 0;

  for (const row of accepted) {
    if (row.errors.length || !row.resolvedUid || !row.targetKelasId) {
      failed += 1;
      reasons.push(`Baris ${row.rowNumber}: ${row.errors.join('; ') || 'Data baris belum valid.'}`);
      continue;
    }

    const res = await assignAsprakToKelas(row.targetKelasId, row.resolvedUid);
    if (res.ok) {
      saved += 1;
    } else {
      failed += 1;
      reasons.push(`Baris ${row.rowNumber} (${row.identifier}): ${res.message}`);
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
