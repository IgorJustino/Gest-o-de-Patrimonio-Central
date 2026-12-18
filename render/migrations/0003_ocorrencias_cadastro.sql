-- RN80 e RN82: ocorrências geradas pelo servidor ao concluir a carga, comparando com o cadastro.
ALTER TABLE ocorrencia DROP CONSTRAINT ocorrencia_tipo_check;
ALTER TABLE ocorrencia ADD CONSTRAINT ocorrencia_tipo_check CHECK (tipo IN (
  'repetido', 'ausente_principal', 'rejeitado_principal', 'sem_numero',
  'vago_cadastrado', 'repetido_cadastrado'
));
