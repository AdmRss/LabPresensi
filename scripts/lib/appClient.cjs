// Perlengkapan bersama pengujian emulator. Memuat service aplikasi tanpa Metro.
/* global __dirname */
const assert = require('node:assert/strict');
const { readFileSync, existsSync } = require('node:fs');
const path = require('node:path');
const Module = require('node:module');
const { randomUUID } = require('node:crypto');
const ts = require('typescript');
const { initializeApp, deleteApp } = require('firebase/app');
const { getAuth, connectAuthEmulator, createUserWithEmailAndPassword } = require('firebase/auth');
const fs = require('firebase/firestore');
const { connectFunctionsEmulator, getFunctions, httpsCallable } = require('firebase/functions');
const lab = { latitude: -7, longitude: 110, radiusMeters: 120 };
const gpsSample = () => ({ latitude: lab.latitude, longitude: lab.longitude, accuracyMeters: 5, timestamp: Date.now() });
const excusedLabel = 'Tidak hadir dengan izin';

const root = path.resolve(__dirname, '../..');
const projectId = 'demo-labpresensi';
const firestoreHost = process.env.FIRESTORE_EMULATOR_HOST ?? '127.0.0.1:18319';
const portMatch = /^127\.0\.0\.1:([0-9]{1,5})$/.exec(firestoreHost);
assert.ok(portMatch && Number(portMatch[1]) > 0 && Number(portMatch[1]) <= 65535,
  'FIRESTORE_EMULATOR_HOST harus berupa 127.0.0.1:<port emulator>.');
const firestorePort = Number(portMatch[1]);
const loopbackPort = (value, fallback) => Number((value ?? '').split(':')[1] ?? fallback);
const authPort = loopbackPort(process.env.FIREBASE_AUTH_EMULATOR_HOST, 19319);
const functionsPort = Number(process.env.FUNCTIONS_EMULATOR_PORT ?? 15319);
const apps = [];
const run = randomUUID().slice(0, 8);
const password = randomUUID();
let checks = 0;
function pass(name) { console.log('PASS', ++checks, name); }
function ok(result) { assert.equal(result.ok, true, JSON.stringify(result)); return result.data; }
const clients = [];

// Muat service aplikasi tanpa Metro. Hanya modul inisialisasi Firebase yang diganti,
// sehingga setiap klien menggunakan SDK sebenarnya dengan Auth dan database lokal sendiri.
function client() {
  const app = initializeApp({ projectId, apiKey: 'demo-local-test' }, randomUUID());
  apps.push(app);
  const auth = getAuth(app);
  connectAuthEmulator(auth, 'http://127.0.0.1:' + authPort, { disableWarnings: true });
  const db = fs.getFirestore(app);
  fs.connectFirestoreEmulator(db, '127.0.0.1', firestorePort);
  const functions = getFunctions(app, 'us-central1');
  connectFunctionsEmulator(functions, '127.0.0.1', functionsPort);
  const device = {
    Accuracy: { High: 5 }, permission: 'granted', enabled: true,
    async requestForegroundPermissionsAsync() { return { status: device.permission }; },
    async hasServicesEnabledAsync() { return device.enabled; },
    async getCurrentPositionAsync() { return { coords: { ...lab, accuracy: 5 }, timestamp: Date.now() }; },
  };
  const cache = new Map();
  const viewAuth = { user: null, loading: false, notice: null, incompleteEmail: null };
  function load(file) {
    const base = path.resolve(root, file);
    const filename = /\.tsx?$/.test(base) ? base : existsSync(base + '.web.tsx') ? base + '.web.tsx' :
      existsSync(base + '.ts') ? base + '.ts' : base + '.tsx';
    if (cache.has(filename)) return cache.get(filename);
    const mod = new Module(filename, module);
    const normal = Module.createRequire(filename);
    mod.require = name => {
      if (name === 'react-native') return normal('react-native-web');
      if (name === 'react-native-safe-area-context') return { SafeAreaView: normal('react-native-web').View };
      if (name === '@/features/auth/AuthContext') return { useAuth: () => viewAuth };
      if (name === '@/lib/firebase') return { app, db, auth };
      if (name === 'expo-location') return device;
      if (name === 'expo') return { reloadAppAsync: async () => {} };
      if (name === 'expo-secure-store') return { getItem: () => null, setItem: () => {} };
      if (name === 'expo-file-system') return {};
      if (name === '@/features/notifications/NotificationRuntime') return { useNotificationFeedback: () => null };
      if (name === 'expo-router') return { router: {} };
      if (name === 'expo-symbols') return { SymbolView: () => null };
      if (name === 'expo-web-browser' || name === '@maplibre/maplibre-react-native') return {};
      if (name.endsWith('.json') || (name.startsWith('.') && existsSync(path.resolve(path.dirname(filename), name + '.js')))) return normal(name);
      if (name.startsWith('@/')) return load('src/' + name.slice(2));
      if (name.startsWith('.')) return load(path.resolve(path.dirname(filename), name));
      try { return normal(name); }
      catch (error) { throw new Error('Gagal memuat ' + name + ' dari ' + filename, { cause: error }); }
    };
    // fileName membuat berkas .ts tidak dibaca sebagai TSX.
    mod._compile(ts.transpileModule(readFileSync(filename, 'utf8'), { fileName: filename, compilerOptions: {
      module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX, esModuleInterop: true
    } }).outputText, filename);
    cache.set(filename, mod.exports);
    return mod.exports;
  }
  const c = { db, auth, load, viewAuth, device, functions, account: load('src/features/auth/authService'),
    classes: load('src/features/kelola/kelolaService'), manage: load('src/features/aslab/aslabService'), sessions: load('src/features/kelola/sesiService'),
    attendance: load('src/features/jadwal/services/jadwalService'), leave: load('src/features/izin/services/izinService'),
    recap: load('src/features/rekap/rekapService') };
  clients.push(c);
  return c;
}

function observe(subscribe, accepts) {
  const timeout = new Error('Listener tidak menerima data yang diharapkan dalam 30 detik.');
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => { stop(); reject(timeout); }, 30000);
    const stop = subscribe(rows => {
      if (accepts(rows)) { clearTimeout(timer); stop(); resolve(rows); }
    }, error => { clearTimeout(timer); stop(); reject(error); });
  });
}

// Tunggu beberapa perubahan pada listener yang sama, termasuk event yang tiba selama write.
function follow(subscribe, label) {
  let rows, failure, notify;
  let events = 0;
  const stop = subscribe(value => {
    rows = value;
    events++;
    notify?.();
  }, error => { failure = error; notify?.(); });
  return {
    stop,
    get events() { return events; },
    until(accepts) {
      return new Promise((resolve, reject) => {
        const timer = setTimeout(() => {
          notify = undefined;
          reject(new Error(label + ' belum menerima snapshot yang ditunggu dalam 30 detik.'));
        }, 30000);
        notify = () => {
          if (!failure && (rows === undefined || !accepts(rows))) return;
          clearTimeout(timer);
          notify = undefined;
          if (failure) reject(failure);
          else resolve(rows);
        };
        notify();
      });
    },
  };
}

// Fixture administratif hanya menulis ke emulator loopback proyek demo.
async function seedEmulator(collectionName, id, data) {
  function encode(value) {
    if (value === null) return { nullValue: null };
    if (typeof value === 'number') return { doubleValue: value };
    if (typeof value === 'boolean') return { booleanValue: value };
    if (value instanceof Date) return { timestampValue: value.toISOString() };
    if (Array.isArray(value)) return { arrayValue: { values: value.map(encode) } };
    if (typeof value === 'object') {
      return { mapValue: { fields: Object.fromEntries(Object.entries(value).map(([key, item]) => [key, encode(item)])) } };
    }
    return { stringValue: value };
  }
  const fields = Object.fromEntries(Object.entries(data).map(([key, value]) => [key, encode(value)]));
  const url = 'http://' + firestoreHost + '/v1/projects/' + projectId + '/databases/(default)/documents/' + collectionName + '/' + id;
  const result = await fetch(url, { method: 'PATCH', headers: { Authorization: 'Bearer owner',
    'Content-Type': 'application/json' }, body: JSON.stringify({ fields }) });
  assert.equal(result.ok, true, await result.text());
}


async function register(c, name, nim) {
  return ok(await c.account.registerAccount({ nama: name, nim, email: name.replace(/\s+/g, '') + run + '@example.test',
    password, konfirmasi: password }));
}

/** Akun staf hanya dapat dibuat oleh provisioning tepercaya; di sini ditiru dengan akses emulator. */
async function provision(c, nama, role) {
  const email = nama + run + '@example.test';
  const { user } = await createUserWithEmailAndPassword(c.auth, email, password);
  const profile = { uid: user.uid, nama, email, role, nim: null, createdAt: new Date().toISOString() };
  await seedEmulator('users', user.uid, profile);
  return profile;
}

async function close() {
  await Promise.all(clients.map(c => fs.terminate(c.db)));
  await Promise.all(apps.map(app => deleteApp(app)));
}

module.exports = { assert, fs, httpsCallable, createUserWithEmailAndPassword, lab, gpsSample, excusedLabel, root, projectId,
  firestoreHost, functionsPort, run, password, pass, ok, client, observe, follow, seedEmulator, register, provision, close };
