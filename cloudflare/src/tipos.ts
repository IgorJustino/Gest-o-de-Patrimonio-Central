/**
 * Contratos compartilhados entre o núcleo (navegador), a aplicação web e o Worker.
 * Alterar este arquivo exige atualizar ESPECIFICACAO.md.
 */

export const CAMPOS = {
  patrimonio: "Patrimônio",
  descricao: "Descrição",
  localizacao: "Localização",
  unidade: "Unidade",
  situacao: "Situação",
} as const;
export type Campo = keyof typeof CAMPOS;
export type CampoComparavel = Exclude<Campo, "patrimonio">;

/** Configuração de uma planilha (fonte). Guardada no D1, tabela `fonte`. */
export interface Fonte {
  id: string; // [a-z0-9_-]+, não reservado no Windows
  nome: string;
  /** Abas candidatas em ordem de preferência; vazio = primeira aba que contém o cabeçalho. */
  abas: string[];
  /** Linha do cabeçalho (1 = primeira); null = detecção automática. */
  linhaCabecalho: number | null;
  /**
   * Mapeamento campo -> nomes aceitos da coluna na planilha (sinônimos, em ordem de preferência).
   * Ex.: { patrimonio: ["Número"], unidade: ["Unidade Responsável", "Unidade Respósavel"] }
   */
  colunas: Partial<Record<Campo, string[]>>;
}

/** Um item lido de uma planilha. */
export interface Item {
  chave: string; // patrimônio como na planilha; repetições: "<patrimonio>#2", "#3"... (únicas)
  patrimonio: string;
  busca: string; // chave de cruzamento (chaveBusca)
  campos: Partial<Record<CampoComparavel, string>>;
  dados: Record<string, string>; // todas as colunas preenchidas, nome original -> valor (texto)
  linha: number; // linha real na planilha (1 = primeira)
}

/** Resultado da leitura de um arquivo, antes da comparação. */
export interface Leitura {
  aba: string | null; // null para CSV
  linhaCabecalho: number;
  colunas: string[]; // nomes finais e únicos das colunas
  mapa: Partial<Record<Campo, string>>; // campo -> coluna efetivamente usada
  itens: Item[];
  avisos: string[];
  semNumero: number; // linhas sem patrimônio, ignoradas
  repetidos: number; // ocorrências além da primeira de um mesmo patrimônio
  vagos: number; // linhas com número reservado (VAGO), ignoradas
}

/** Retrato completo de uma fonte numa coleta. Guardado no R2 como JSON compactado (gzip). */
export interface Retrato {
  versao: 1;
  fonte: string;
  coleta: number;
  geradoEm: string; // ISO 8601
  arquivo: { nome: string; tamanho: number; sha256: string };
  impressao: string; // sha256 do arquivo + ":" + sha256(configuração da fonte)[0..16]
  aba: string | null;
  linhaCabecalho: number;
  colunas: string[];
  itens: Item[];
}

export type TipoAlteracao = "incluido" | "removido" | "alterado";

export interface Alteracao {
  chave: string;
  busca: string;
  tipo: TipoAlteracao;
  campo: string | null; // coluna original (apenas "alterado")
  antes: string | null;
  depois: string | null;
}

/** Resultado da comparação de uma leitura nova com o retrato anterior. */
export interface Diferenca {
  inicial: boolean; // não havia retrato anterior
  alteracoes: Alteracao[];
  incluidos: number;
  removidos: number;
  alterados: number; // itens distintos com ao menos uma coluna alterada
  colunasNovas: string[];
  colunasRetiradas: string[];
  avisos: string[];
  /** Preenchido quando a trava de segurança impede a publicação sem confirmação explícita. */
  bloqueio: string | null;
}

/** Registro de coleta no D1. */
export interface Coleta {
  id: number;
  fonte: string;
  criadaEm: string;
  concluidaEm: string | null;
  situacao: "pendente" | "ok" | "descartada";
  base: number | null; // coleta anterior sobre a qual a diferença foi calculada
  arquivoNome: string;
  impressao: string;
  linhas: number;
  incluidos: number;
  removidos: number;
  alterados: number;
  avisos: string; // texto, uma linha por aviso
}

/** Resposta de GET /api/estado. */
export interface Estado {
  fontes: Array<Fonte & { atual: Coleta | null }>;
}

/**
 * Leitor de XLSX injetado no núcleo: no navegador usa `read-excel-file` (ou `read-excel-file/web-worker`),
 * nos testes usa `read-excel-file/node`. As células vêm com o tipo nativo (string, number, boolean, Date, null).
 */
export interface LeitorXlsx {
  nomesAbas(bytes: Uint8Array): Promise<string[]>;
  linhas(bytes: Uint8Array, aba: string): Promise<unknown[][]>;
}
