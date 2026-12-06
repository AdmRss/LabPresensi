// Pemilihan dan penyimpanan file teks pada Android/iOS. Versi web ada di textFiles.web.ts.
import { Directory, File } from 'expo-file-system';

const MAX_BYTES = 1_000_000;

export type PickedText = { name: string; text: string };

/** `null` bila pengguna membatalkan. */
export async function pickTextFile(): Promise<PickedText | null> {
  // Tipe MIME CSV berbeda antar penyedia file Android, jadi isi file yang divalidasi.
  const picked = await File.pickFileAsync({ mimeTypes: '*/*' });
  if (picked.canceled) return null;
  const file = picked.result;
  if ((file.size ?? 0) > MAX_BYTES) throw new Error('File terlalu besar. Maksimal 1 MB.');
  // Sebagian penyedia Android hanya memberi ID dokumen (misalnya "msf:37"), bukan nama file.
  const name = /\.[A-Za-z0-9]{1,8}$/.test(file.name) ? file.name : 'File terpilih';
  return { name, text: await file.text() };
}

/** Menyimpan ke folder pilihan pengguna. `null` bila dibatalkan. */
export async function saveTextFile(name: string, content: string): Promise<string | null> {
  let folder: Directory;
  try {
    folder = await Directory.pickDirectoryAsync();
  } catch (error) {
    if (/cancel/i.test(String((error as Error)?.message ?? error))) return null;
    throw error;
  }
  const file = folder.createFile(name, 'text/csv');
  await file.write(content);
  return `Template tersimpan sebagai ${file.name}.`;
}
