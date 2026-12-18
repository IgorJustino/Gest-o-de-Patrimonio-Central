CREATE EXTENSION IF NOT EXISTS pg_trgm;

CREATE INDEX IF NOT EXISTS idx_bem_texto_busca_trgm
  ON bem USING gin (texto_busca gin_trgm_ops);
