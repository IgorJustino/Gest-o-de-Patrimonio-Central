/**
 * Contratos compartilhados entre o núcleo (navegador), a aplicação web e o servidor (render/app).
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

/** Configuração de uma planilha (fonte). Guardada na tabela `fonte`. */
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
  /** Linhas preenchidas que não viraram item (sem número ou VAGO na coluna de patrimônio). */
  ignoradas: LinhaIgnorada[];
}

/** Linha da planilha descartada na leitura, preservada para virar ocorrência no cadastro. */
export interface LinhaIgnorada {
  linha: number; // linha real na planilha (1 = primeira)
  motivo: "sem_numero" | "vago";
  patrimonio: string; // valor da coluna de patrimônio após limpar ("" se vazio)
  dados: Record<string, string>; // colunas preenchidas da linha, como em Item.dados
}

/** Retrato completo de uma fonte numa coleta. Guardado no servidor como JSON compactado (gzip). */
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
  /** Ausente em retratos gerados antes do cadastro (Fase 1); tratar como []. */
  ignoradas?: LinhaIgnorada[];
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

/** Registro de coleta (tabela `coleta`). */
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
  /** false quando a consulta é aberta e não há sessão (só a versão Render envia o campo). */
  autenticado?: boolean;
}

/** A consulta é aberta; alterar dados exige ter entrado com a senha. */
export function podeAlterar(estado: Estado | null): boolean {
  return estado !== null && estado.autenticado !== false;
}

/**
 * Leitor de XLSX injetado no núcleo: no navegador usa `read-excel-file` (ou `read-excel-file/web-worker`),
 * nos testes usa `read-excel-file/node`. As células vêm com o tipo nativo (string, number, boolean, Date, null).
 */
export interface LeitorXlsx {
  nomesAbas(bytes: Uint8Array): Promise<string[]>;
  linhas(bytes: Uint8Array, aba: string): Promise<unknown[][]>;
}

/* ------------------------------------------------------------------------------------------------
 * Cadastro do acervo (Fase 1). Regras RN75–RN79 em docs/RegrasDeNegocio/3.RegrasDeNegocio.md.
 * API em docs/Arquitetura/8.4.Cadastro.md. Implementado apenas no servidor Render (render/).
 * ---------------------------------------------------------------------------------------------- */

/** Parâmetros da classificação de uma carga (núcleo: classificarCarga). */
export interface OpcoesCarga {
  /** Coluna da fonte principal com a conta contábil. Padrão: "Conta SIAFI". */
  colunaConta: string;
  /** Conta que identifica bem de acervo (RN72). Padrão: "123110406". Comparada por chaveBusca. */
  contaAcervo: string;
}

/** Fonte usada numa carga, já com o retrato da coleta atual carregado. */
export interface FonteDaCarga {
  fonte: string; // id da fonte
  coleta: number;
  retrato: Retrato;
}

/** Bem aceito na carga (um por número, RN75). */
export interface BemCarga {
  numero: string; // chaveBusca do patrimônio: identidade do bem (corrige AF01)
  patrimonio: string; // como na planilha principal
  campos: Partial<Record<CampoComparavel, string>>; // da fonte principal
  conta: string | null; // valor de colunaConta, se houver
  acervo: boolean; // conta === contaAcervo (por chaveBusca) OU presente em alguma fonte complementar (RN72)
  dados: Record<string, string>; // todas as colunas da linha na fonte principal
  complementos: Record<string, Record<string, string>>; // fonte complementar -> colunas da linha
  linha: number; // linha na fonte principal
  textoBusca: string; // semAcento de todos os valores (principal e complementos), separados por espaço
}

/** Número reservado sem bem (RN78): item da fonte principal cuja descrição é VAGO (ehVago). */
export interface NumeroVago {
  numero: string;
  patrimonio: string;
  linha: number;
}

export type TipoOcorrencia =
  | "repetido" // número repetido na mesma fonte: todas as linhas rejeitadas (RN77)
  | "ausente_principal" // número de fonte complementar ausente na fonte principal (RN79)
  | "rejeitado_principal" // número de fonte complementar cujo número foi rejeitado na principal
  | "sem_numero" // linha sem número ou com VAGO na coluna de patrimônio
  | "vago_cadastrado" // bem do cadastro cujo número passou a VAGO (RN80; gerada na conclusão)
  | "repetido_cadastrado"; // bem do cadastro cujo número veio repetido (RN82; gerada na conclusão)

/** Tipos que a simulação no navegador produz; os demais vêm do servidor. */
export type TipoOcorrenciaSimulada = Exclude<TipoOcorrencia, "vago_cadastrado" | "repetido_cadastrado">;

export interface OcorrenciaCarga {
  tipo: TipoOcorrencia;
  fonte: string;
  numero: string | null; // chaveBusca, null para sem_numero
  patrimonio: string;
  linha: number;
  descricao: string; // explicação legível, em português
  dados: Record<string, string>;
}

export interface ResumoCarga {
  bens: number;
  acervo: number;
  vagos: number;
  ocorrencias: number;
  porTipo: Record<TipoOcorrenciaSimulada, number>;
}

/** Resultado da simulação: nada é gravado até a confirmação. */
export interface ResultadoCarga {
  bens: BemCarga[];
  vagos: NumeroVago[];
  ocorrencias: OcorrenciaCarga[];
  resumo: ResumoCarga;
}

/** Registro de carga no servidor. */
export interface Carga {
  id: number;
  criadaEm: string;
  concluidaEm: string | null;
  situacao: "pendente" | "ok" | "descartada";
  fontePrincipal: string;
  coletaPrincipal: number;
  complementares: Array<{ fonte: string; coleta: number }>;
  bens: number;
  vagos: number;
  ocorrencias: number;
  incluidos: number; // preenchidos na conclusão
  alterados: number;
  ausentes: number;
  reaparecidos: number;
}

/** Bem no cadastro (GET /api/cadastro e ficha). */
export interface BemCadastro {
  numero: string;
  patrimonio: string;
  campos: Partial<Record<CampoComparavel, string>>;
  conta: string | null;
  acervo: boolean;
  presente: boolean; // false = ausente na última carga (não é apagado)
  dados: Record<string, string>;
  complementos: Record<string, Record<string, string>>;
  criadoEm: string;
  atualizadoEm: string;
}

export type TipoEventoBem = "incluido" | "alterado" | "ausente" | "reaparecido";

export interface EventoBem {
  id: number;
  carga: number;
  tipo: TipoEventoBem;
  campo: string | null; // "descricao", "conta", "acervo", "dados:<coluna>", "<fonte>:<coluna>"
  antes: string | null;
  depois: string | null;
  momento: string;
}

export interface Ocorrencia extends OcorrenciaCarga {
  id: number;
  carga: number;
}
