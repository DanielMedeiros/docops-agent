-- Atualiza dimensão do vetor para 768 (padrão do Google Gemini text-embedding-004)
DROP INDEX IF EXISTS document_chunks_embedding_hnsw_idx;

-- Limpa embeddings antigos se houverem incompatíveis
UPDATE document_chunks
SET embedding = NULL
WHERE embedding IS NOT NULL;

ALTER TABLE document_chunks
  ALTER COLUMN embedding TYPE vector(768);

CREATE INDEX IF NOT EXISTS document_chunks_embedding_hnsw_idx
  ON document_chunks
  USING hnsw (embedding vector_cosine_ops)
  WHERE embedding IS NOT NULL;
