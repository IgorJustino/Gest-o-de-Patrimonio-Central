CREATE TABLE carga (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  criada_em TIMESTAMPTZ NOT NULL DEFAULT now(),
  concluida_em TIMESTAMPTZ,
  situacao TEXT NOT NULL DEFAULT 'pendente' CHECK (situacao IN ('pendente', 'ok', 'descartada')),
  fonte_principal TEXT NOT NULL,
  coleta_principal BIGINT NOT NULL,
  complementares JSONB NOT NULL,
  bens BIGINT NOT NULL CHECK (bens >= 0),
  vagos BIGINT NOT NULL CHECK (vagos >= 0),
  ocorrencias BIGINT NOT NULL CHECK (ocorrencias >= 0),
  incluidos BIGINT NOT NULL DEFAULT 0,
  alterados BIGINT NOT NULL DEFAULT 0,
  ausentes BIGINT NOT NULL DEFAULT 0,
  reaparecidos BIGINT NOT NULL DEFAULT 0
);

CREATE INDEX idx_carga_pendente ON carga(criada_em) WHERE situacao = 'pendente';
CREATE INDEX idx_carga_concluida ON carga(concluida_em DESC, id DESC) WHERE situacao = 'ok';

CREATE TABLE numero (
  numero TEXT PRIMARY KEY,
  patrimonio TEXT NOT NULL,
  vago BOOLEAN NOT NULL,
  criado_em TIMESTAMPTZ NOT NULL,
  atualizado_em TIMESTAMPTZ NOT NULL
);

CREATE TABLE bem (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  numero TEXT NOT NULL UNIQUE REFERENCES numero(numero),
  patrimonio TEXT NOT NULL,
  descricao TEXT,
  localizacao TEXT,
  unidade TEXT,
  situacao TEXT,
  conta TEXT,
  acervo BOOLEAN NOT NULL,
  presente BOOLEAN NOT NULL,
  dados JSONB NOT NULL,
  complementos JSONB NOT NULL,
  texto_busca TEXT NOT NULL,
  linha BIGINT NOT NULL CHECK (linha > 0),
  carga_inclusao BIGINT NOT NULL REFERENCES carga(id),
  carga_atualizacao BIGINT NOT NULL REFERENCES carga(id),
  criado_em TIMESTAMPTZ NOT NULL,
  atualizado_em TIMESTAMPTZ NOT NULL
);

CREATE TABLE carga_item (
  carga BIGINT NOT NULL REFERENCES carga(id),
  tipo TEXT NOT NULL CHECK (tipo IN ('bem', 'vago')),
  numero TEXT NOT NULL,
  payload JSONB NOT NULL,
  PRIMARY KEY (carga, numero)
);

CREATE TABLE ocorrencia (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  carga BIGINT NOT NULL REFERENCES carga(id),
  tipo TEXT NOT NULL CHECK (tipo IN ('repetido', 'ausente_principal', 'rejeitado_principal', 'sem_numero')),
  fonte TEXT NOT NULL,
  numero TEXT,
  patrimonio TEXT NOT NULL,
  linha BIGINT NOT NULL CHECK (linha > 0),
  descricao TEXT NOT NULL,
  dados JSONB NOT NULL
);

CREATE INDEX idx_ocorrencia_carga_id ON ocorrencia(carga, id);
CREATE INDEX idx_ocorrencia_numero_id ON ocorrencia(numero, id);

CREATE TABLE evento_bem (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  bem BIGINT NOT NULL REFERENCES bem(id),
  carga BIGINT NOT NULL REFERENCES carga(id),
  tipo TEXT NOT NULL CHECK (tipo IN ('incluido', 'alterado', 'ausente', 'reaparecido')),
  campo TEXT,
  antes TEXT,
  depois TEXT,
  momento TIMESTAMPTZ NOT NULL
);

CREATE INDEX idx_evento_bem_momento_id ON evento_bem(bem, momento DESC, id DESC);
