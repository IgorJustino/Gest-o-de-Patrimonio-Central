import { compactar } from "../nucleo/impressao.js";
import type { Alteracao, Diferenca, Leitura, Retrato } from "../tipos.js";
import {
  concluirColeta,
  criarColeta,
  descartarColeta,
  enviarAlteracoesLote,
  enviarRetratoBytes,
  ErroApi,
  type FetchFn,
} from "./api.js";

export const TAMANHO_LOTE_ALTERACOES = 500;
export const MAX_CAMPO_ALTERACAO = 120;
export const MAX_VALOR_ALTERACAO = 4000;
export const MENSAGEM_CONFLITO_409 = "Outra publicação ocorreu; reenvie o arquivo";

export function truncarComReticencias(texto: string | null, limite: number): string | null {
  if (texto === null || texto.length <= limite) {
    return texto;
  }
  return `${texto.slice(0, limite - 1)}…`;
}

export function truncarAlteracao(alt: Alteracao): Alteracao {
  return {
    ...alt,
    campo: truncarComReticencias(alt.campo, MAX_CAMPO_ALTERACAO),
    antes: truncarComReticencias(alt.antes, MAX_VALOR_ALTERACAO),
    depois: truncarComReticencias(alt.depois, MAX_VALOR_ALTERACAO),
  };
}

export interface ParametrosRetrato {
  fonte: string;
  coleta: number;
  arquivoNome: string;
  tamanho: number;
  sha256: string;
  impressao: string;
  leitura: Leitura;
  geradoEm?: string;
}

export interface ParametrosPublicacao {
  fonte: string;
  base: number | null;
  substitui?: number | null;
  arquivoNome: string;
  tamanho: number;
  sha256: string;
  impressao: string;
  leitura: Leitura;
  diferenca: Diferenca;
}

export interface DependenciasPublicacao {
  fetchFn?: FetchFn;
  aoProgresso?: (etapa: string) => void;
}

export function fatiarAlteracoes(
  alteracoes: readonly Alteracao[],
  tamanho = TAMANHO_LOTE_ALTERACOES,
): Alteracao[][] {
  if (tamanho < 1 || !Number.isInteger(tamanho)) {
    throw new Error("Tamanho do lote deve ser um inteiro positivo.");
  }
  const lotes: Alteracao[][] = [];
  for (let i = 0; i < alteracoes.length; i += tamanho) {
    lotes.push(alteracoes.slice(i, i + tamanho));
  }
  return lotes;
}

export function montarRetratoParaPublicacao(params: ParametrosRetrato): Retrato {
  return {
    versao: 1,
    fonte: params.fonte,
    coleta: params.coleta,
    geradoEm: params.geradoEm ?? new Date().toISOString(),
    arquivo: {
      nome: params.arquivoNome,
      tamanho: params.tamanho,
      sha256: params.sha256,
    },
    impressao: params.impressao,
    aba: params.leitura.aba,
    linhaCabecalho: params.leitura.linhaCabecalho,
    colunas: params.leitura.colunas,
    itens: params.leitura.itens,
    ignoradas: params.leitura.ignoradas,
  };
}

export async function publicarColeta(
  params: ParametrosPublicacao,
  deps: DependenciasPublicacao = {},
): Promise<{ id: number; concluidaEm: string }> {
  const fetchFn = deps.fetchFn ?? globalThis.fetch;
  const aoProgresso = deps.aoProgresso ?? (() => {});

  aoProgresso("Criando coleta…");
  let id: number;
  try {
    const criada = await criarColeta(
      {
        fonte: params.fonte,
        base: params.base,
        substitui: params.substitui ?? null,
        arquivoNome: params.arquivoNome,
        impressao: params.impressao,
        linhas: params.leitura.itens.length,
        incluidos: params.diferenca.incluidos,
        removidos: params.diferenca.removidos,
        alterados: params.diferenca.alterados,
        avisos: params.diferenca.avisos.join("\n"),
      },
      fetchFn,
    );
    id = criada.id;
  } catch (erro) {
    if (erro instanceof ErroApi && erro.status === 409) {
      throw new ErroApi(MENSAGEM_CONFLITO_409, 409);
    }
    throw erro;
  }

  try {
    aoProgresso("Compactando retrato…");
    const retrato = montarRetratoParaPublicacao({
      fonte: params.fonte,
      coleta: id,
      arquivoNome: params.arquivoNome,
      tamanho: params.tamanho,
      sha256: params.sha256,
      impressao: params.impressao,
      leitura: params.leitura,
    });
    const bytesGzip = await compactar(JSON.stringify(retrato));

    aoProgresso("Enviando retrato…");
    await enviarRetratoBytes(id, bytesGzip, fetchFn);

    const lotes = fatiarAlteracoes(
      params.diferenca.alteracoes.map(truncarAlteracao),
      TAMANHO_LOTE_ALTERACOES,
    );
    for (let i = 0; i < lotes.length; i++) {
      aoProgresso(`Enviando alterações (${i + 1}/${lotes.length})…`);
      await enviarAlteracoesLote(id, lotes[i]!, fetchFn);
    }

    aoProgresso("Concluindo coleta…");
    const concluida = await concluirColeta(id, fetchFn);
    return { id, concluidaEm: concluida.concluidaEm };
  } catch (erro) {
    try {
      await descartarColeta(id, fetchFn);
    } catch {
      // Preserva o erro original caso o descarte também falhe.
    }
    if (erro instanceof ErroApi && erro.status === 409) {
      throw new ErroApi(MENSAGEM_CONFLITO_409, 409);
    }
    throw erro;
  }
}
