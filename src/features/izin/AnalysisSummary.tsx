import { useEffect, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';

import { space, type } from '@/constants/design';
import type { AnalisisIzin } from '@/types';
import { subscribeAnalysis } from './services/izinService';

/** Bahan pertimbangan untuk Asprak. Keputusan tetap dibuat manusia, juga saat analisis tidak ada. */
export function AnalysisSummary({ izinId, detailed = false }: { izinId: string; detailed?: boolean }) {
  const [analysis, setAnalysis] = useState<AnalisisIzin | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => subscribeAnalysis(izinId, next => { setAnalysis(next); setFailed(false); },
    () => setFailed(true)), [izinId]);

  if (failed) return <Text style={type.muted}>Analisis AI tidak dapat dimuat.</Text>;
  if (!analysis) return <Text style={type.muted}>Analisis AI belum tersedia.</Text>;
  if (analysis.status !== 'selesai') return <Text style={type.muted}>Analisis AI tidak tersedia. {analysis.keterangan}</Text>;
  const source = analysis.penyedia === 'gemini' ? 'Gemini' : 'model lokal';
  return (
    <View style={styles.block}>
      <Text style={type.muted}>
        Kategori AI · {analysis.kategori ?? 'Tidak tersedia'} · Sentimen · {analysis.sentimen ?? 'Tidak tersedia'} ({source})
      </Text>
      {detailed ? <Text style={type.muted}>{analysis.keterangan} Hasil AI hanya pendukung keputusan.</Text> : null}
    </View>
  );
}

const styles = StyleSheet.create({ block: { gap: space.xs } });
