// Penyesuaian di atas app.json yang bergantung pada lingkungan build.
const { withAndroidManifest, withGradleProperties } = require('expo/config-plugins');

const emulator = process.env.EXPO_PUBLIC_USE_LOCAL_EMULATORS === '1';
const lanHost = process.env.EXPO_PUBLIC_EMULATOR_HOST;
const REQUIRED = ['EXPO_PUBLIC_FIREBASE_API_KEY', 'EXPO_PUBLIC_FIREBASE_AUTH_DOMAIN', 'EXPO_PUBLIC_FIREBASE_PROJECT_ID',
  'EXPO_PUBLIC_FIREBASE_STORAGE_BUCKET', 'EXPO_PUBLIC_FIREBASE_MESSAGING_SENDER_ID', 'EXPO_PUBLIC_FIREBASE_APP_ID'];

// R8 pada build rilis membuang kelas database WorkManager sehingga aplikasi berhenti saat dibuka.
const withoutShrinking = config => withGradleProperties(config, mod => {
  const keys = ['android.enableMinifyInReleaseBuilds', 'android.enableShrinkResourcesInReleaseBuilds'];
  mod.modResults = [...mod.modResults.filter(item => !keys.includes(item.key)),
    ...keys.map(key => ({ type: 'property', key, value: 'false' }))];
  return mod;
});

module.exports = ({ config }) => {
  // Di EAS Build, APK tanpa konfigurasi cloud lengkap tidak berguna; hentikan sebelum build berjalan lama.
  if (process.env.EAS_BUILD === 'true' && !emulator && process.env.EAS_BUILD_PROFILE !== 'development') {
    const missing = REQUIRED.filter(name => !process.env[name]);
    if (missing.length) throw new Error('Variabel EAS belum diatur: ' + missing.join(', '));
    if (process.env.EXPO_PUBLIC_FIREBASE_PROJECT_ID !== 'labpresensi') {
      throw new Error('Build cloud harus memakai project labpresensi.');
    }
  }
  const result = {
    ...config,
    android: { ...config.android, googleServicesFile: process.env.GOOGLE_SERVICES_JSON ?? config.android.googleServicesFile },
  };
  // Android menolak HTTP biasa pada build rilis. Hanya APK demo jaringan lokal yang mengizinkannya.
  return withAndroidManifest(withoutShrinking(result), mod => {
    const application = mod.modResults.manifest.application[0].$;
    if (emulator && lanHost) application['android:usesCleartextTraffic'] = 'true';
    else delete application['android:usesCleartextTraffic'];
    return mod;
  });
};
