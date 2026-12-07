// Impor relatif tanpa ekstensi pada berkas tes TypeScript.
import { registerHooks } from 'node:module';

registerHooks({ resolve(specifier, context, next) {
  try {
    return next(specifier, context);
  } catch (error) {
    if (specifier.startsWith('.')) return next(specifier + '.ts', context);
    throw error;
  }
} });
