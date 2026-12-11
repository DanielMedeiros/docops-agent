import { GoogleGenerativeAI } from "@google/generative-ai";
import { config } from "../../config.js";
import { db } from "../../db.js";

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

async function createQueryEmbedding(query: string): Promise<number[]> {
  if (config.EMBEDDING_PROVIDER === "mock") {
    return createMockEmbedding(query.trim());
  }

  if (!config.GEMINI_API_KEY) {
    throw new Error("GEMINI_API_KEY é obrigatória quando EMBEDDING_PROVIDER=gemini.");
  }

  const genAI = new GoogleGenerativeAI(config.GEMINI_API_KEY);
  const model = genAI.getGenerativeModel({
    model: config.GEMINI_EMBEDDING_MODEL,
  });
  const embeddingResponse = await model.embedContent(query);

  const embedding = embeddingResponse.embedding?.values;

  if (!embedding || embedding.length !== EMBEDDING_DIMENSIONS) {
    throw new Error("O provedor retornou um embedding inválido.");
  }

  return embedding;
}

export interface SearchResult {
  chunkId: string;
  documentId: string;
  documentName: string;
  content: string;
  chunkIndex: number;
  score: number;
}

export async function searchDocuments(
  organizationId: string,
  query: string,
  limit: number
): Promise<SearchResult[]> {
  const embedding = await createQueryEmbedding(query);

  const vectorLiteral = `[${embedding.join(",")}]`;

  const result = await db.query<SearchResult>(
    `
      WITH vector_results AS (
        SELECT
          c.id AS chunk_id,
          c.document_id,
          d.original_name AS document_name,
          c.content,
          c.chunk_index,
          ROW_NUMBER() OVER (
            ORDER BY c.embedding <=> $1::vector
          ) AS rank
        FROM document_chunks c
        INNER JOIN documents d
          ON d.id = c.document_id
        WHERE c.organization_id = $2
          AND c.embedding IS NOT NULL
        ORDER BY c.embedding <=> $1::vector
        LIMIT $3
      ),
      text_results AS (
        SELECT
          c.id AS chunk_id,
          c.document_id,
          d.original_name AS document_name,
          c.content,
          c.chunk_index,
          ROW_NUMBER() OVER (
            ORDER BY ts_rank_cd(
              to_tsvector('simple', c.content),
              websearch_to_tsquery('simple', $4)
            ) DESC
          ) AS rank
        FROM document_chunks c
        INNER JOIN documents d
          ON d.id = c.document_id
        WHERE c.organization_id = $2
          AND to_tsvector('simple', c.content)
              @@ websearch_to_tsquery('simple', $4)
        ORDER BY ts_rank_cd(
          to_tsvector('simple', c.content),
          websearch_to_tsquery('simple', $4)
        ) DESC
        LIMIT $3
      ),
      combined AS (
        SELECT
          chunk_id,
          document_id,
          document_name,
          content,
          chunk_index,
          SUM(1.0 / (60 + rank)) AS fusion_score
        FROM (
          SELECT * FROM vector_results
          UNION ALL
          SELECT * FROM text_results
        ) matches
        GROUP BY
          chunk_id,
          document_id,
          document_name,
          content,
          chunk_index
      )
      SELECT
        chunk_id AS "chunkId",
        document_id AS "documentId",
        document_name AS "documentName",
        content,
        chunk_index AS "chunkIndex",
        fusion_score AS score
      FROM combined
      ORDER BY fusion_score DESC
      LIMIT $3
    `,
    [vectorLiteral, organizationId, limit, query]
  );

  return result.rows;
}
