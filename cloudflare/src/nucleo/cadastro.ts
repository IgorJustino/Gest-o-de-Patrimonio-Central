import type {
  BemCarga,
  FonteDaCarga,
  Item,
  NumeroVago,
  OcorrenciaCarga,
  OpcoesCarga,
  ResumoCarga,
  ResultadoCarga,
  TipoOcorrenciaSimulada,
} from "../tipos.js";
import { chaveBusca, ehVago, semAcento } from "./normalizacao.js";

export const OPCOES_CARGA_PADRAO: OpcoesCarga = {
  colunaConta: "Conta SIAFI",
  contaAcervo: "123110406",
};

function compararTexto(a: string, b: string): number {
  if (a < b) return -1;
  if (a > b) return 1;
  return 0;
}

function agruparPorBusca(itens: Item[]): Map<string, Item | Item[]> {
  const grupos = new Map<string, Item | Item[]>();
  for (const item of itens) {
    const grupo = grupos.get(item.busca);
    if (grupo === undefined) {
      grupos.set(item.busca, item);
    } else if (Array.isArray(grupo)) {
      grupo.push(item);
    } else {
      grupos.set(item.busca, [grupo, item]);
    }
  }
  return grupos;
}

function registrarRepetidos(
  ocorrencias: OcorrenciaCarga[],
  fonte: FonteDaCarga,
  numero: string,
  grupo: Item[],
): void {
  const linhas = grupo.map((item) => item.linha).sort((a, b) => a - b).join(", ");
  const { arquivo, aba } = fonte.retrato;
  const origem = aba === null ? `arquivo “${arquivo.nome}”` : `arquivo “${arquivo.nome}”, aba “${aba}”`;
  const descricao =
    `Número ${numero} repetido em ${grupo.length} linhas da fonte ${fonte.fonte} (linhas ${linhas}). ` +
    `Nenhuma foi aceita. Consulte o ${origem}.`;

  for (const { patrimonio, linha, dados } of grupo) {
    ocorrencias.push({ tipo: "repetido", fonte: fonte.fonte, numero, patrimonio, linha, descricao, dados });
  }
}

function registrarIgnoradas(ocorrencias: OcorrenciaCarga[], fonte: FonteDaCarga): void {
  for (const { linha, motivo, patrimonio, dados } of fonte.retrato.ignoradas ?? []) {
    const descricao = motivo === "vago"
      ? "Linha com VAGO na coluna de patrimônio."
      : "Linha preenchida sem número de patrimônio.";
    ocorrencias.push({ tipo: "sem_numero", fonte: fonte.fonte, numero: null, patrimonio, linha, descricao, dados });
  }
}

/** Classifica os retratos para simular a carga do cadastro. */
export function classificarCarga(
  principal: FonteDaCarga,
  complementares: FonteDaCarga[],
  opcoes: OpcoesCarga,
): ResultadoCarga {
  const gruposPrincipais = agruparPorBusca(principal.retrato.itens);
  const bensPorNumero = new Map<string, BemCarga>();
  const vagos: NumeroVago[] = [];
  const ocorrencias: OcorrenciaCarga[] = [];

  for (const [numero, grupo] of gruposPrincipais) {
    if (Array.isArray(grupo)) {
      registrarRepetidos(ocorrencias, principal, numero, grupo);
      continue;
    }
    const { patrimonio, campos, dados, linha } = grupo;
    if (ehVago(campos.descricao)) {
      vagos.push({ numero, patrimonio, linha });
      continue;
    }
    bensPorNumero.set(numero, {
      numero,
      patrimonio,
      campos,
      conta: Object.hasOwn(dados, opcoes.colunaConta) ? dados[opcoes.colunaConta]! : null,
      acervo: false,
      dados,
      complementos: Object.create(null),
      linha,
      textoBusca: "",
    });
  }
  registrarIgnoradas(ocorrencias, principal);

  const fontesOrdenadas = [...complementares].sort((a, b) => compararTexto(a.fonte, b.fonte));
  for (const fonte of fontesOrdenadas) {
    for (const [numero, grupo] of agruparPorBusca(fonte.retrato.itens)) {
      const bem = bensPorNumero.get(numero);
      if (bem !== undefined) {
        // A presença na fonte indica acervo mesmo quando as linhas repetidas são rejeitadas.
        bem.acervo = true;
      }
      if (Array.isArray(grupo)) {
        registrarRepetidos(ocorrencias, fonte, numero, grupo);
        continue;
      }

      const { patrimonio, linha, dados } = grupo;
      if (bem !== undefined) {
        bem.complementos[fonte.fonte] = dados;
      } else {
        const presente = gruposPrincipais.has(numero);
        ocorrencias.push({
          tipo: presente ? "rejeitado_principal" : "ausente_principal",
          fonte: fonte.fonte,
          numero,
          patrimonio,
          linha,
          descricao: presente
            ? `O número ${numero} está vago ou foi rejeitado na fonte principal ${principal.fonte}.`
            : `O número ${numero} não consta na fonte principal ${principal.fonte}.`,
          dados,
        });
      }
    }
    registrarIgnoradas(ocorrencias, fonte);
  }

  const bens = Array.from(bensPorNumero.values());
  const contaAcervo = chaveBusca(opcoes.contaAcervo);
  let acervo = 0;
  for (const bem of bens) {
    // Conta do acervo vazia não identifica acervo (evita marcar todo bem sem conta).
    bem.acervo ||=
      contaAcervo !== "" && (bem.conta === null ? "" : chaveBusca(bem.conta)) === contaAcervo;
    if (bem.acervo) acervo++;

    const valores = Object.values(bem.dados);
    for (const complemento of Object.values(bem.complementos)) {
      valores.push(Object.values(complemento).join(" "));
    }
    bem.textoBusca = semAcento(valores.join(" "));
  }

  bens.sort((a, b) => compararTexto(a.numero, b.numero));
  vagos.sort((a, b) => compararTexto(a.numero, b.numero));
  ocorrencias.sort((a, b) => {
    if (a.fonte === b.fonte) return a.linha - b.linha;
    if (a.fonte === principal.fonte) return -1;
    if (b.fonte === principal.fonte) return 1;
    return compararTexto(a.fonte, b.fonte);
  });

  const porTipo: ResumoCarga["porTipo"] = {
    repetido: 0,
    ausente_principal: 0,
    rejeitado_principal: 0,
    sem_numero: 0,
  };
  for (const ocorrencia of ocorrencias) {
    porTipo[ocorrencia.tipo as TipoOcorrenciaSimulada]++; // a simulação só produz estes tipos
  }
  return {
    bens,
    vagos,
    ocorrencias,
    resumo: { bens: bens.length, acervo, vagos: vagos.length, ocorrencias: ocorrencias.length, porTipo },
  };
}
