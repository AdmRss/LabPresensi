// Padanan web: pemilih file dan unduhan bawaan browser.
const MAX_BYTES = 1_000_000;

export type PickedText = { name: string; text: string };

export function pickTextFile(): Promise<PickedText | null> {
  return new Promise((resolve, reject) => {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = '.csv,text/csv,text/plain';
    input.oncancel = () => resolve(null);
    input.onchange = () => {
      const file = input.files?.[0];
      if (!file) resolve(null);
      else if (file.size > MAX_BYTES) reject(new Error('File terlalu besar. Maksimal 1 MB.'));
      else file.text().then(text => resolve({ name: file.name, text }), reject);
    };
    input.click();
  });
}

export async function saveTextFile(name: string, content: string): Promise<string | null> {
  const url = URL.createObjectURL(new Blob(['﻿' + content], { type: 'text/csv;charset=utf-8' }));
  const link = document.createElement('a');
  link.href = url;
  link.download = name;
  link.click();
  URL.revokeObjectURL(url);
  return `Template diunduh sebagai ${name}.`;
}
