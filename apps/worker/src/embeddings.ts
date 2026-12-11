import { GoogleGenerativeAI } from "@google/generative-ai";
import { config } from "./config.js";

const EMBEDDING_DIMENSIONS = 768;

function fnv1aHash(input: string): number {
  let hash = 0x811c9dc5;
  for (let i = 0; i < input.length; i++) {
    hash ^= input.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return hash >>> 0;
}

function createMockEmbedding(text: string): number[] {
  const vector = new Array<number>(EMBEDDING_DIMENSIONS).fill(0);
  const normalized = text
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase();

  const tokens = normalized
    .split(/[^a-z0-9]+/)
    .filter((token) => token.length >= 2);

  const features = tokens.length > 0 ? tokens : [normalized];

  for (const token of features) {
    const hash = fnv1aHash(token);
    const index = hash % EMBEDDING_DIMENSIONS;
    const sign = (hash & 1) === 0 ? 1 : -1;
    vector[index] += sign;
  }

  let norm = 0;
  for (let i = 0; i < vector.length; i++) {
    norm += vector[i] * vector[i];
  }
  norm = Math.sqrt(norm);

  if (norm === 0) {
    vector[0] = 1;
    return vector;
  }

  return vector.map((value) => value / norm);
}

export async function createEmbedding(text: string): Promise<number[]> {
  const normalizedText = text.trim();

  if (!normalizedText) {
    throw new Error("Não é possível gerar embedding para texto vazio.");
  }

  if (config.EMBEDDING_PROVIDER === "mock") {
    return createMockEmbedding(normalizedText);
  }

  if (!config.GEMINI_API_KEY) {
    throw new Error("GEMINI_API_KEY é obrigatória quando EMBEDDING_PROVIDER=gemini.");
  }

  const genAI = new GoogleGenerativeAI(config.GEMINI_API_KEY);
  const model = genAI.getGenerativeModel({
    model: config.GEMINI_EMBEDDING_MODEL,
  });
  const response = await model.embedContent(normalizedText);

  const embedding = response.embedding?.values;

  if (!embedding || embedding.length !== EMBEDDING_DIMENSIONS) {
    throw new Error(
      `Embedding inválido. Esperadas ${EMBEDDING_DIMENSIONS} dimensões; recebidas ${embedding?.length ?? 0}.`
    );
  }

  return embedding;
}
