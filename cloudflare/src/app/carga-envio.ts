import type { Carga, ResultadoCarga } from "../tipos.js";
import {
  concluirCarga,
  criarCarga,
  descartarCarga,
  enviarItensCarga,
  enviarOcorrenciasCarga,
  type DadosCriarCarga,
  type FetchFn,
} from "./api.js";
import { formatarNumero } from "./dom.js";

const TAMANHO_LOTE = 1000;

export interface ProgressoCarga {
  etapa: string;
  concluidas: number;
  total: number;
}

export async function publicarCarga(
  fontes: Pick<DadosCriarCarga, "fontePrincipal" | "coletaPrincipal" | "complementares">,
  { bens, vagos, ocorrencias }: ResultadoCarga,
  deps: { fetchFn?: FetchFn; aoProgresso?: (progresso: ProgressoCarga) => void } = {},
): Promise<Carga> {
  const { fetchFn, aoProgresso } = deps;
  const itens = bens.length + vagos.length;
  const lotesItens = Math.ceil(itens / TAMANHO_LOTE);
  const lotesOcorrencias = Math.ceil(ocorrencias.length / TAMANHO_LOTE);
  const total = 2 + lotesItens + lotesOcorrencias;
  let concluidas = 0;
  function informar(etapa: string): void {
    aoProgresso?.({ etapa, concluidas, total });
  }

  informar("Criando carga…");
  const { id } = await criarCarga({ ...fontes, bens: bens.length, vagos: vagos.length, ocorrencias: ocorrencias.length }, fetchFn);
  let carga: Carga;
  try {
    concluidas++;
    for (let lote = 0; lote < lotesItens; lote++) {
      const inicio = lote * TAMANHO_LOTE;
      const fim = inicio + TAMANHO_LOTE;
      informar(`Enviando itens (${formatarNumero(lote + 1)} de ${formatarNumero(lotesItens)})…`);
      await enviarItensCarga(id, {
        bens: bens.slice(inicio, fim),
        vagos: vagos.slice(Math.max(0, inicio - bens.length), Math.max(0, fim - bens.length)),
      }, fetchFn);
      concluidas++;
    }

    for (let lote = 0; lote < lotesOcorrencias; lote++) {
      const inicio = lote * TAMANHO_LOTE;
      informar(`Enviando ocorrências (${formatarNumero(lote + 1)} de ${formatarNumero(lotesOcorrencias)})…`);
      await enviarOcorrenciasCarga(id, ocorrencias.slice(inicio, inicio + TAMANHO_LOTE), fetchFn);
      concluidas++;
    }

    informar("Concluindo carga…");
    carga = await concluirCarga(id, fetchFn);
  } catch (erro) {
    try {
      await descartarCarga(id, fetchFn);
    } catch {
      // Preserva a falha original mesmo se o descarte falhar.
    }
    throw erro;
  }

  concluidas++;
  informar("Carga concluída.");
  return carga;
}
