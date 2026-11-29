import sentimentModel from '../../../ai/model-edom.json';
import { createSentimentClassifier } from '../../../ai/sentiment';

export type LocalSentimentResult = {
  label: 'positif' | 'netral' | 'negatif' | null;
  status: 'predicted' | 'empty_input' | 'unknown_vocabulary';
  scores: number[] | null;
  scoreType: 'none' | 'decision_margin' | 'log_score';
  experimental: boolean;
};

export type AiClassificationResult =
  | { ok: true; kategori: string | null; result: LocalSentimentResult }
  | { ok: false; code: 'EMPTY_INPUT' | 'UNKNOWN_VOCABULARY' | 'MODEL_ERROR'; message: string };

const classifier = createSentimentClassifier(sentimentModel);

export async function classifyReason(alasan: string): Promise<AiClassificationResult> {
  const trimmed = typeof alasan === 'string' ? alasan.trim() : '';
  try {
    if (!trimmed) {
      return { ok: false, code: 'EMPTY_INPUT', message: 'Alasan izin kosong sehingga tidak dapat diklasifikasi.' };
    }
    const result = classifier(trimmed) as LocalSentimentResult;
    if (result.status === 'unknown_vocabulary' || result.label === null) {
      return { ok: false, code: 'UNKNOWN_VOCABULARY',
        message: 'Alasan belum dapat dianalisis oleh model lokal. Gunakan penjelasan yang lebih jelas.' };
    }
    return { ok: true, kategori: result.label, result };
  } catch {
    return { ok: false, code: 'MODEL_ERROR',
      message: 'Model sentimen tidak dapat dijalankan. Keputusan tetap dapat dilakukan secara manual.' };
  }
}
