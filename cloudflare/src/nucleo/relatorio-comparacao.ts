import { CAMPOS, type CampoComparavel } from "../tipos.js";
import type { Comparacao, LinhaComparacao } from "./comparacao.js";
import type { AbaXlsx } from "./exportacao.js";

/** Mesmas cores da tela de comparação. */
export const COR_DIVERGENTE = "#fce4b6";

export interface OpcoesRelatorio {
  nomeA: string;
  nomeB: string;
  campos: readonly CampoComparavel[];
  /** Data e hora da geração, já formatadas. */
  geradoEm: string;
}

const COLUNAS_ITEM: readonly CampoComparavel[] = ["descricao", "localizacao", "unidade", "situacao"];

function linhaSoEm(linha: LinhaComparacao, lado: "a" | "b"): unknown[] {
  const item = lado === "a" ? linha.itemA : linha.itemB;
  return [linha.patrimonio, ...COLUNAS_ITEM.map((c) => item?.campos[c] ?? ""), item?.linha ?? ""];
}

/**
 * Relatório completo da comparação, nas mesmas abas da ferramenta Python
 * (`src/central_planilhas/comparar.py`): Resumo, Divergências, Só na A e Só na B.
 */
export function montarRelatorioComparacao(comp: Comparacao, opcoes: OpcoesRelatorio): AbaXlsx[] {
  const { nomeA, nomeB, campos } = opcoes;
  const { resumo, porCampo } = comp;
  const divergentes = comp.linhas.filter((l) => l.status === "divergente");
  const soA = comp.linhas.filter((l) => l.status === "so_a");
  const soB = comp.linhas.filter((l) => l.status === "so_b");

  const linhasResumo: unknown[][] = [
    ["Bens com número (contando repetições)", resumo.totalA, resumo.totalB],
    ["Números repetidos (só a 1ª ocorrência conta)", resumo.repetidosA, resumo.repetidosB],
    ["", "", ""],
    ["Bens nas duas planilhas", resumo.emAmbas, resumo.emAmbas],
    [`Só na ${nomeA} / só na ${nomeB}`, resumo.soA, resumo.soB],
    ["Bens com divergência", resumo.divergentes, ""],
    ...campos.map((c) => [`  divergem em ${CAMPOS[c]}`, porCampo[c]?.diferentes ?? 0, ""]),
    ["Bens iguais nos campos comparados", resumo.iguais, ""],
    ["", "", ""],
    ["Campos comparados", campos.map((c) => CAMPOS[c]).join(", "), ""],
    ["Valor vazio conta como divergência", "não", ""],
    [
      "Regra",
      "Cruzamento pelo número de patrimônio (zeros à esquerda e '.0' ignorados); comparação sem " +
        "diferenciar acentos, maiúsculas e pontuação.",
      "",
    ],
    ["Gerado em", opcoes.geradoEm, ""],
  ];
  const negritoResumo = new Set([0, 3, 4, 5]);

  const cabDiv = ["Patrimônio", "Diverge em", `Descrição (${nomeA})`];
  const largDiv = [16, 26, 50];
  for (const c of campos) {
    cabDiv.push(`${CAMPOS[c]} (${nomeA})`, `${CAMPOS[c]} (${nomeB})`);
    largDiv.push(32, 32);
  }
  cabDiv.push(`Linha ${nomeA}`, `Linha ${nomeB}`);
  largDiv.push(10, 10);
  const linhasDiv: unknown[][] = [];
  const coresDiv: Array<Array<string | undefined>> = [];
  for (const l of divergentes) {
    const linha: unknown[] = [
      l.patrimonio,
      l.camposDiferentes.map((c) => CAMPOS[c]).join(", "),
      l.itemA?.campos.descricao ?? "",
    ];
    const cores: Array<string | undefined> = [undefined, undefined, undefined];
    for (const c of campos) {
      const cel = l.celulas[c];
      linha.push(cel?.a ?? "", cel?.b ?? "");
      const cor = cel?.estado === "diferente" ? COR_DIVERGENTE : undefined;
      cores.push(cor, cor);
    }
    linha.push(l.itemA?.linha ?? "", l.itemB?.linha ?? "");
    cores.push(undefined, undefined);
    linhasDiv.push(linha);
    coresDiv.push(cores);
  }

  const cabSo = ["Patrimônio", "Descrição", "Localização", "Unidade", "Situação", "Linha"];
  const largSo = [16, 60, 32, 32, 22, 10];
  return [
    {
      nome: "Resumo",
      cabecalho: ["Item", nomeA, nomeB],
      linhas: linhasResumo,
      larguras: [42, 45, 45],
      negrito: negritoResumo,
    },
    { nome: "Divergências", cabecalho: cabDiv, linhas: linhasDiv, larguras: largDiv, coresFundo: coresDiv },
    { nome: `Só na ${nomeA}`, cabecalho: cabSo, linhas: soA.map((l) => linhaSoEm(l, "a")), larguras: largSo },
    { nome: `Só na ${nomeB}`, cabecalho: cabSo, linhas: soB.map((l) => linhaSoEm(l, "b")), larguras: largSo },
  ];
}
