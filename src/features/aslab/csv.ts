// Parser CSV tanpa dependensi: tanda kutip, BOM, dan pemisah koma atau titik koma (ekspor Excel lokal).
export const MAX_ROWS = 500;

export function parseCsv(input: string): { line: number; cells: string[] }[] {
  const text = input.replace(/^﻿/, '');
  const header = text.slice(0, text.search(/\r|\n|$/));
  const count = (mark: string) => header.split(mark).length - 1;
  const delimiter = count(';') > count(',') ? ';' : ',';
  const rows: { line: number; cells: string[] }[] = [];
  let cells: string[] = [];
  let cell = '';
  let quoted = false;
  let line = 1;
  let start = 1;
  function endRow() {
    cells.push(cell.trim());
    if (cells.some(Boolean)) rows.push({ line: start, cells });
    cells = [];
    cell = '';
  }
  for (let index = 0; index < text.length; index += 1) {
    const char = text[index];
    if (quoted) {
      if (char !== '"') {
        if (char === '\n') line += 1;
        cell += char;
      } else if (text[index + 1] === '"') {
        cell += '"';
        index += 1;
      } else quoted = false;
    } else if (char === '"' && !cell.trim()) {
      quoted = true;
      cell = '';
    } else if (char === delimiter) {
      cells.push(cell.trim());
      cell = '';
    } else if (char === '\n' || char === '\r') {
      if (char === '\r' && text[index + 1] === '\n') index += 1;
      endRow();
      line += 1;
      start = line;
    } else cell += char;
  }
  endRow();
  return rows;
}

export function toCsv(rows: string[][]) {
  return rows.map(row => row.map(value => /[",;\r\n]/.test(value) ? '"' + value.replace(/"/g, '""') + '"' : value)
    .join(',')).join('\n') + '\n';
}

export type Column = { key: string; label: string; required?: boolean; aliases?: string[] };

export type Table = { ok: true; rows: { line: number; values: Record<string, string> }[] } | { ok: false; message: string };

const normalize = (value: string) => value.toLowerCase().replace(/[^a-z0-9]/g, '');

/** Baris pertama wajib header. Urutan kolom bebas dan kolom lain diabaikan. */
export function readTable(text: string, columns: Column[]): Table {
  const rows = parseCsv(text);
  if (!rows.length) return { ok: false, message: 'File CSV kosong.' };
  const header = rows[0].cells.map(normalize);
  const positions = columns.map(column => header.findIndex(name =>
    [column.key, ...(column.aliases ?? [])].map(normalize).includes(name)));
  const missing = columns.filter((column, index) => column.required && positions[index] < 0).map(column => column.key);
  if (missing.length) {
    return { ok: false, message: `Header CSV tidak sesuai. Kolom wajib yang tidak ditemukan: ${missing.join(', ')}.` };
  }
  const data = rows.slice(1);
  if (!data.length) return { ok: false, message: 'File CSV hanya berisi header.' };
  if (data.length > MAX_ROWS) return { ok: false, message: `Satu impor maksimal ${MAX_ROWS} baris.` };
  return { ok: true, rows: data.map(row => ({ line: row.line, values: Object.fromEntries(columns.map(
    (column, index) => [column.key, positions[index] < 0 ? '' : row.cells[positions[index]] ?? ''])) })) };
}
