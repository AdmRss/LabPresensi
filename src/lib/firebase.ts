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
import { connectFirestoreEmulator, getFirestore } from "firebase/firestore";
import { connectFunctionsEmulator, getFunctions } from "firebase/functions";

const localEmulators = process.env.EXPO_PUBLIC_USE_LOCAL_EMULATORS === '1';
if (localEmulators && (!__DEV__ || process.env.EXPO_PUBLIC_FIREBASE_PROJECT_ID !== 'demo-labpresensi')) {
  throw new Error('Emulator LabPresensi memerlukan development build dan project demo-labpresensi.');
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
const db = getFirestore(app);

// ADB reverse maps device loopback to the same host ports used by the web client.
if (localEmulators && !auth.emulatorConfig) {
  connectAuthEmulator(auth, 'http://127.0.0.1:19319', { disableWarnings: true });
  connectFirestoreEmulator(db, '127.0.0.1', 18319);
  connectFunctionsEmulator(getFunctions(app, 'us-central1'), '127.0.0.1', 15319);
}

export { app, auth, db, localEmulators };
