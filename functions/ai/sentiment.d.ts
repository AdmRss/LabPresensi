export type SentimentModel = {
  schema_version: number;
  status: string;
  algorithm: string;
  labels: string[];
  preprocessing: string;
  aliases: Record<string, string>;
  vocabulary: Record<string, number>;
  idf: number[];
  weights: number[][];
  bias: number[];
};

export type SentimentResult = {
  label: 'positif' | 'netral' | 'negatif' | null;
  status: 'predicted' | 'empty_input' | 'unknown_vocabulary';
  scores: number[] | null;
  scoreType: 'none' | 'decision_margin' | 'log_score';
  experimental: boolean;
};

export function createSentimentClassifier(model: SentimentModel): (text: string) => SentimentResult;
