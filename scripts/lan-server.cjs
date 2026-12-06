// Meneruskan Firebase Emulator (hanya mendengar di 127.0.0.1) ke jaringan lokal untuk APK demo.
//   node scripts/lan-server.cjs [alamat-ip]
// Gunakan hanya di jaringan tepercaya, misalnya hotspot sendiri: emulator tidak memverifikasi token,
// sehingga penyaringan di sini hanya menutup akses admin yang paling mudah, bukan pengamanan produksi.
const http = require('node:http');
const { networkInterfaces } = require('node:os');

const routes = {
  19319: path => (path.startsWith('/identitytoolkit.googleapis.com/') || path.startsWith('/securetoken.googleapis.com/'))
    && !/\/v[12]\/projects\//.test(path),
  18319: path => path.startsWith('/google.firestore.v1.Firestore/') || path.startsWith('/v1/projects/demo-labpresensi/'),
  15319: path => path.startsWith('/demo-labpresensi/us-central1/'),
};
const ADMIN = /bearer[\s+:]+owner\b/i;
const decoded = text => { try { return decodeURIComponent(text.replace(/\+/g, ' ')); } catch { return text; } };

function address() {
  const rows = Object.entries(networkInterfaces()).flatMap(([name, list]) => list
    .filter(row => row.family === 'IPv4' && !row.internal && !row.address.startsWith('169.254.'))
    .map(row => ({ name, address: row.address })));
  return (rows.find(row => /wi-?fi|wlan|ethernet/i.test(row.name) && !/virtual|vEthernet|wsl/i.test(row.name)) ?? rows[0])?.address;
}

function serve(host, port, allowed) {
  const server = http.createServer((request, response) => {
    const chunks = [];
    let size = 0;
    request.on('data', chunk => {
      size += chunk.length;
      if (size > 1_000_000) request.destroy();
      else chunks.push(chunk);
    });
    request.on('end', () => {
      const body = Buffer.concat(chunks);
      const path = new URL(request.url, 'http://local').pathname;
      const text = [decoded(request.url), String(request.headers.authorization ?? ''), decoded(body.toString('utf8'))];
      if (!allowed(path) || text.some(value => ADMIN.test(value))) {
        console.log(new Date().toLocaleTimeString(), 'DITOLAK', port, request.method, path);
        response.writeHead(403).end();
        return;
      }
      const upstream = http.request({ host: '127.0.0.1', port, method: request.method, path: request.url,
        headers: { ...request.headers, host: '127.0.0.1:' + port } }, reply => {
        response.writeHead(reply.statusCode, reply.headers);
        reply.pipe(response);
      });
      upstream.on('error', () => {
        if (!response.headersSent) response.writeHead(502);
        response.end();
      });
      response.on('close', () => upstream.destroy());
      upstream.end(body);
    });
  });
  server.requestTimeout = 0;
  server.on('error', error => { console.error(`Port ${port}: ${error.message}`); process.exit(1); });
  server.listen(port, host, () => console.log(`Meneruskan http://${host}:${port} -> emulator 127.0.0.1:${port}`));
}

const host = process.argv[2] ?? address();
if (!host) throw new Error('Alamat jaringan lokal tidak ditemukan. Sambungkan Wi-Fi atau hotspot.');
for (const [port, allowed] of Object.entries(routes)) serve(host, Number(port), allowed);
console.log(`\nIsi "${host}" pada pengaturan server di aplikasi bila berbeda dari alamat bawaan. Hentikan dengan Ctrl+C.`);
