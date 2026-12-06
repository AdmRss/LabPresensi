// Susunan awal praktikum dan pembacaan CSV seeder tim (Email,Password,Nama,Role,NIM,Kelas).
const fs = require('node:fs');

const CLASSES = ['A', 'B', 'C', 'D', 'E'];
const CSV_ROLES = { 'ASISTEN LAB': 'aslab', ASISTEN: 'asprak', PRAKTIKAN: 'praktikan' };
// Dua mata kuliah agar dua Aslab memiliki lingkup berbeda. Aslab ketiga sengaja tanpa tanggung jawab.
const courses = {
  PBP: { lab: 'lab-demo', aslab: 0, kelas: ['A', 'B', 'C'] },
  'Basis Data': { lab: 'lab-basis-data', aslab: 1, kelas: ['D', 'E'] },
};
const csvStaff = {
  aslab: ['aslab1@gmail.com', 'aslab2@gmail.com'],
  asprak: { A: 'ikrar@gmail.com', B: 'nawaal@gmail.com', C: 'adam@gmail.com', D: 'alrivaldi@gmail.com', E: 'asisten5@gmail.com' },
};

function readCsv(file) {
  const [header, ...lines] = fs.readFileSync(file, 'utf8').replace(/^﻿/, '').trim().split(/\r?\n/);
  if (header !== 'Email,Password,Nama,Role,NIM,Kelas') throw new Error('Header CSV tidak dikenal.');
  return lines.map((line, index) => {
    const [email, password, nama, role, nim, kelas] = line.split(',');
    if (!CSV_ROLES[role]) throw new Error(`Baris ${index + 2}: peran "${role}" tidak dikenal.`);
    // Firebase mewajibkan minimal 6 karakter. Password yang lebih pendek ditambah angka 1.
    return { email, password: password.padEnd(6, '1'), padded: password.length < 6, short: password.length < 8, nama,
      role: CSV_ROLES[role], nim: nim || null, kelas: CLASSES.includes(kelas) ? kelas : null };
  });
}

module.exports = { CLASSES, CSV_ROLES, courses, csvStaff, readCsv };
