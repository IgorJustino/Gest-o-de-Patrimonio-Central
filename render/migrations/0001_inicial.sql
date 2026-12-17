CREATE TABLE IF NOT EXISTS fonte (
  id TEXT PRIMARY KEY,
  nome TEXT NOT NULL,
  abas TEXT NOT NULL DEFAULT '[]',
  linha_cabecalho INTEGER,
  colunas TEXT NOT NULL DEFAULT '{}',
  criada_em TEXT NOT NULL,
  atualizada_em TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS coleta (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  fonte TEXT NOT NULL REFERENCES fonte(id),
  criada_em TEXT NOT NULL,
  concluida_em TEXT,
  situacao TEXT NOT NULL,
  base BIGINT,
  arquivo_nome TEXT NOT NULL,
  impressao TEXT NOT NULL,
  linhas INTEGER NOT NULL DEFAULT 0,
  incluidos INTEGER NOT NULL DEFAULT 0,
  removidos INTEGER NOT NULL DEFAULT 0,
  alterados INTEGER NOT NULL DEFAULT 0,
  avisos TEXT NOT NULL DEFAULT ''
);

CREATE INDEX IF NOT EXISTS idx_coleta_fonte_situacao_id ON coleta(fonte, situacao, id);

CREATE TABLE IF NOT EXISTS alteracao (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  coleta BIGINT NOT NULL REFERENCES coleta(id),
  fonte TEXT NOT NULL,
  chave TEXT NOT NULL,
  busca TEXT NOT NULL,
  tipo TEXT NOT NULL,
  campo TEXT,
  antes TEXT,
  depois TEXT
);

CREATE INDEX IF NOT EXISTS idx_alteracao_coleta ON alteracao(coleta);
CREATE INDEX IF NOT EXISTS idx_alteracao_busca ON alteracao(busca);
CREATE INDEX IF NOT EXISTS idx_alteracao_coleta_id ON alteracao(coleta, id);

CREATE TABLE IF NOT EXISTS tentativa_login (
  ip TEXT NOT NULL,
  em BIGINT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_tentativa_login_ip_em ON tentativa_login(ip, em);

CREATE TABLE IF NOT EXISTS retrato (
  coleta BIGINT PRIMARY KEY REFERENCES coleta(id) ON DELETE CASCADE,
  fonte TEXT NOT NULL,
  dados BYTEA NOT NULL,
  criado_em TIMESTAMPTZ NOT NULL DEFAULT now()
);
