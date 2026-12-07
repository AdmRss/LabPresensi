// Memindahkan kredensial dari functions/.secret.local ke Secret Manager proyek labpresensi.
// Nilai dikirim lewat stdin sehingga tidak muncul di terminal maupun daftar proses. Perlu paket Blaze.
//   node scripts/set-cloud-secrets.cjs
/* global __dirname */
const { spawnSync } = require('node:child_process');
const { readFileSync } = require('node:fs');
const { resolve } = require('node:path');

const NAMES = ['GEMINI_API_KEY', 'DUITKU_MERCHANT_CODE', 'DUITKU_API_KEY'];
const values = Object.fromEntries(readFileSync(resolve(__dirname, '../functions/.secret.local'), 'utf8')
  .split(/\r?\n/).map(line => /^\s*([A-Z_]+)\s*=\s*(.*?)\s*$/.exec(line)).filter(Boolean)
  .map(match => [match[1], match[2].replace(/^(["'])(.*)\1$/, '$2')]));
const missing = NAMES.filter(name => !values[name]);
if (missing.length) {
  console.error('Belum terisi di functions/.secret.local: ' + missing.join(', '));
  process.exit(1);
}
for (const name of NAMES) {
  const result = spawnSync(`firebase functions:secrets:set ${name} --project labpresensi --data-file - --force`,
    { input: values[name], shell: true, stdio: ['pipe', 'inherit', 'inherit'] });
  if (result.status !== 0) {
    console.error('Gagal menyimpan ' + name + '.');
    process.exit(1);
  }
}
console.log('Tersimpan: ' + NAMES.join(', '));
