import { getApp, getApps, initializeApp } from "firebase/app";

import {
  connectAuthEmulator,
  getAuth,
  // @ts-expect-error Firebase React Native export is missing from generic TypeScript declarations.
  getReactNativePersistence,
  initializeAuth,
  type Auth,
} from "firebase/auth";

import AsyncStorage from "@react-native-async-storage/async-storage";
import { connectFirestoreEmulator, getFirestore, initializeFirestore, type Firestore } from "firebase/firestore";
import { connectFunctionsEmulator, getFunctions } from "firebase/functions";

import { emulatorHost, lanBuildHost } from "./emulatorHost";

const localEmulators = process.env.EXPO_PUBLIC_USE_LOCAL_EMULATORS === '1';
// Build rilis hanya boleh memakai emulator bila sengaja dibuat sebagai APK demo jaringan lokal.
if (localEmulators && ((!__DEV__ && !lanBuildHost) || process.env.EXPO_PUBLIC_FIREBASE_PROJECT_ID !== 'demo-labpresensi')) {
  throw new Error('Emulator LabPresensi memerlukan development build atau APK demo LAN dengan project demo-labpresensi.');
}
const firebaseConfig = localEmulators ? {
  apiKey: 'demo-local-test',
  authDomain: 'demo-labpresensi.firebaseapp.com',
  projectId: 'demo-labpresensi',
  appId: 'demo-labpresensi-android',
} : {
  apiKey: process.env.EXPO_PUBLIC_FIREBASE_API_KEY,
  authDomain: process.env.EXPO_PUBLIC_FIREBASE_AUTH_DOMAIN,
  projectId: process.env.EXPO_PUBLIC_FIREBASE_PROJECT_ID,
  storageBucket: process.env.EXPO_PUBLIC_FIREBASE_STORAGE_BUCKET,
  messagingSenderId: process.env.EXPO_PUBLIC_FIREBASE_MESSAGING_SENDER_ID,
  appId: process.env.EXPO_PUBLIC_FIREBASE_APP_ID,
};

// Initialize Firebase only once.
const app = getApps().length === 0 ? initializeApp(firebaseConfig) : getApp();
if (localEmulators && app.options.projectId !== 'demo-labpresensi') {
  throw new Error('Muat ulang aplikasi untuk beralih ke project emulator demo-labpresensi.');
}

// Initialize Authentication with persistent AsyncStorage.
let auth: Auth;

try {
  auth = initializeAuth(app, {
    persistence: getReactNativePersistence(AsyncStorage),
  });
} catch {
  // Authentication was already initialized.
  auth = getAuth(app);
}

// Initialize Cloud Firestore.
// Long polling menghindari respons streaming terpotong pada jaringan React Native
// ("JSON Parse error: Unexpected end of input" dari webchannel).
let db: Firestore;
try {
  db = initializeFirestore(app, { experimentalForceLongPolling: true });
} catch {
  // Firestore was already initialized.
  db = getFirestore(app);
}

// ADB reverse maps device loopback to the same host ports used by the web client.
// APK demo LAN memakai alamat komputer yang menjalankan emulator.
if (localEmulators && !auth.emulatorConfig) {
  const host = emulatorHost();
  connectAuthEmulator(auth, `http://${host}:19319`, { disableWarnings: true });
  connectFirestoreEmulator(db, host, 18319);
  connectFunctionsEmulator(getFunctions(app, 'us-central1'), host, 15319);
}

export { app, auth, db, localEmulators };
