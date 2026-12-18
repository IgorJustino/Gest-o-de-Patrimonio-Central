-- Reenvio de uma planilha atualizada: a coleta nova substitui a mais recente da fonte,
-- que é apagada ao concluir a nova.
ALTER TABLE coleta ADD COLUMN IF NOT EXISTS substitui BIGINT;
