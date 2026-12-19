/**
 * Relatório de conciliação em Excel. A mesma estrutura de abas, colunas e fórmulas é gerada
 * por `src/central_planilhas/comparar.py` (`gerar_excel`); o contrato `contrato/conciliacao.json`
 * confere os nomes das abas e a quantidade de linhas de cada uma nas duas implementações.
 */
import { CAMPOS, type CampoComparavel } from "../tipos.js";
import {
  CLASSES,
  ESTRATOS,
  STATUS,
  type ClasseCelula,
  type Estrato,
  type LinhaConciliacao,
  type ResultadoConciliacao,
  type StatusConciliacao,
} from "./conciliacao.js";
import { letraColuna, type AbaXlsx, type CelulaEspecial } from "./exportacao.js";

export const CORES: Partial<Record<ClasseCelula, string>> = {
  diverge: "#f8cbad",
  sugestao: "#ffe699",
  equivalente: "#c6e0b4",
  falta_a: "#d9d9d9",
  falta_b: "#d9d9d9",
};

/** Dados de origem de cada planilha, para a aba Metodologia. */
export interface OrigemPlanilha {
  arquivo: string;
  tamanho: number | null;
  sha256: string;
  aba: string;
  linhaCabecalho: number;
  colunas: string;
}

export interface OpcoesRelatorio {
  origemA: OrigemPlanilha;
  origemB: OrigemPlanilha;
  /** SHA-256 do texto canônico (impressaoResultado). */
  impressao: string;
  /** Data e hora da geração, já formatadas. */
  geradoEm: string;
}

export function rotuloStatus(s: StatusConciliacao, a: string, b: string): string {
  return {
    divergente: "Divergente",
    sugestao: "Sugestão de equivalência",
    ambiguo: "Ambíguo (repetido com dados conflitantes)",
    incompleto: "Incompleto (falta informação)",
    equivalente: "Equivalente por regra aprovada",
    igual: "Igual",
    so_a: `Só em ${a}`,
    so_b: `Só em ${b}`,
  }[s];
}

export function rotuloClasse(c: ClasseCelula, a: string, b: string): string {
  return {
    igual_exato: "Igual (exato)",
    igual_normalizado: "Igual após normalização",
    equivalente: "Equivalente (regra aprovada)",
    sugestao: "Sugestão heurística",
    diverge: "Diverge",
    falta_a: `Falta em ${a}`,
    falta_b: `Falta em ${b}`,
    vazio: "Vazio nas duas",
  }[c];
}

/** Revocação: só entram os estratos com bens, para um estrato vazio não anular a conta. */
export function formulaRevocacao(
  contagem: Record<StatusConciliacao, number>,
  acerto: (e: Estrato) => string,
): string {
  const nDiv = contagem.divergente;
  const encontrados = nDiv > 0 ? `(${nDiv}*${acerto("divergente")})` : "0";
  const perdidos = (["sugestao", "incompleto", "equivalente", "igual"] as const)
    .filter((e) => contagem[e] > 0)
    .map((e) => `(${contagem[e]}*(1-${acerto(e)}))`);
  return `IFERROR(${encontrados}/(${[encontrados, ...perdidos].join("+")}),"")`;
}

function rotuloEstrato(e: Estrato, a: string, b: string): string {
  return {
    divergente: "Divergente",
    sugestao: "Sugestão",
    incompleto: "Incompleto",
    equivalente: "Equivalente",
    igual: "Igual",
    so_a: `Só em ${a}`,
    so_b: `Só em ${b}`,
  }[e];
}

/** Texto literal num critério de COUNTIF: escapa curingas (~ * ?) e aspas. */
function criterioLiteral(texto: string): string {
  return texto.replace(/[~*?]/g, "~$&").replace(/"/g, '""');
}

const DEFINICAO_STATUS: Record<StatusConciliacao, string> = {
  divergente: "Ao menos um campo diverge depois de todas as camadas.",
  sugestao: "Sem divergência firme, mas com diferença que parece a mesma informação. Precisa de validação.",
  ambiguo: "Número repetido com dados conflitantes numa das planilhas: não comparado.",
  incompleto: "Sem divergência, mas com campo vazio em um dos lados ou nos dois.",
  equivalente: "Todas as diferenças cobertas por regras de equivalência aprovadas.",
  igual: "Todos os campos iguais, exatamente ou após a normalização.",
  so_a: "Número que não aparece na outra planilha.",
  so_b: "Número que não aparece na outra planilha.",
};

const DEFINICAO_CLASSE: Record<ClasseCelula, string> = {
  igual_exato: "Correspondência determinística: valores idênticos.",
  igual_normalizado: "Correspondência determinística: iguais ignorando acentos, maiúsculas, pontuação e espaços repetidos.",
  equivalente: "Par de valores numa regra de equivalência aprovada (arquivo versionado).",
  sugestao: "Heurística: difere só por espaços, tem as mesmas partes em outra ordem, um valor está contido no outro ou parece sigla do outro. Não é equivalência.",
  diverge: "Diferença que nenhuma camada explica.",
  falta_a: "Vazio na primeira planilha.",
  falta_b: "Vazio na segunda planilha.",
  vazio: "Vazio nas duas planilhas.",
};

function pct(numerador: number, denominador: number): CelulaEspecial | string {
  return denominador > 0 ? { numero: numerador / denominador, formato: "0.0%" } : "";
}

function n(valor: number): CelulaEspecial {
  return { numero: valor };
}

function descricao(l: LinhaConciliacao): string {
  return l.itemA?.campos.descricao ?? l.itemB?.campos.descricao ?? "";
}

function semVirgula(texto: string): string {
  return texto.replace(/[",]/g, " ");
}

/** Colunas de detalhe comuns às abas por bem. */
function detalhe(r: ResultadoConciliacao) {
  const { nomeA: a, nomeB: b, campos } = r;
  const cabecalho = [`Patrimônio (${a})`, `Patrimônio (${b})`, "Número atípico", "Descrição"];
  const larguras = [16, 16, 10, 50];
  for (const c of campos) {
    cabecalho.push(`${CAMPOS[c]} (${a})`, `${CAMPOS[c]} (${b})`, `Classe — ${CAMPOS[c]}`);
    larguras.push(28, 28, 20);
  }
  cabecalho.push(`Linha ${a}`, `Linha ${b}`);
  larguras.push(9, 9);
  const linha = (l: LinhaConciliacao) => {
    const valores: unknown[] = [l.itemA?.patrimonio ?? "", l.itemB?.patrimonio ?? "", l.atipico ? "sim" : "", descricao(l)];
    const cores: Array<string | undefined> = [undefined, undefined, undefined, undefined];
    for (const c of campos) {
      const cel = l.celulas[c];
      const cor = cel ? CORES[cel.classe] : undefined;
      valores.push(cel?.a ?? l.itemA?.campos[c] ?? "", cel?.b ?? l.itemB?.campos[c] ?? "", cel ? rotuloClasse(cel.classe, a, b) : "");
      cores.push(cor, cor, cor);
    }
    valores.push(l.itemA ? n(l.itemA.linha) : "", l.itemB ? n(l.itemB.linha) : "");
    cores.push(undefined, undefined);
    return { valores, cores };
  };
  return { cabecalho, larguras, linha };
}

function abaPorBem(
  r: ResultadoConciliacao,
  nome: string,
  linhas: LinhaConciliacao[],
  extras: { cabecalho: string[]; larguras: number[]; valores: (l: LinhaConciliacao) => unknown[] },
  decisoes: string[] | null,
): AbaXlsx {
  const d = detalhe(r);
  const decisao = decisoes ? ["Decisão", "Responsável", "Data", "Observação"] : [];
  const cabecalho = [...d.cabecalho, ...extras.cabecalho, ...decisao];
  const larguras = [...d.larguras, ...extras.larguras, ...(decisoes ? [24, 18, 12, 40] : [])];
  const valores: unknown[][] = [];
  const cores: Array<Array<string | undefined>> = [];
  for (const l of linhas) {
    const base = d.linha(l);
    valores.push([...base.valores, ...extras.valores(l), ...decisao.map(() => "")]);
    cores.push(base.cores);
  }
  return {
    nome,
    cabecalho,
    linhas: valores,
    larguras,
    coresFundo: cores,
    filtro: true,
    listas: decisoes ? [{ coluna: d.cabecalho.length + extras.cabecalho.length, opcoes: decisoes.map(semVirgula) }] : [],
  };
}

export function montarRelatorioConciliacao(r: ResultadoConciliacao, opcoes: OpcoesRelatorio): AbaXlsx[] {
  const { nomeA: a, nomeB: b, campos } = r;
  const por = (s: StatusConciliacao[]) => r.linhas.filter((l) => s.includes(l.status));
  const semExtras = { cabecalho: [], larguras: [], valores: () => [] };

  // --- Abas por bem -----------------------------------------------------------------------
  const divergencias = abaPorBem(r, "Divergências", por(["divergente"]), semExtras, [
    `Corrigir em ${a}`,
    `Corrigir em ${b}`,
    "Corrigir nas duas",
    "Equivalente (propor regra)",
    "Analisar",
  ]);
  const sugestoes = abaPorBem(
    r,
    "Sugestões",
    por(["sugestao"]),
    {
      cabecalho: ["Motivo da sugestão"],
      larguras: [40],
      valores: (l) => [
        campos
          .filter((c) => l.celulas[c]?.classe === "sugestao")
          .map((c) => `${CAMPOS[c]}: ${l.celulas[c]!.motivo}`)
          .join("; "),
      ],
    },
    ["Aprovar equivalência", "Divergência real", "Analisar"],
  );
  const incompletos = abaPorBem(r, "Incompletos", por(["incompleto"]), semExtras, [
    `Completar em ${a}`,
    `Completar em ${b}`,
    "Analisar",
  ]);
  const iguais = abaPorBem(
    r,
    "Iguais",
    por(["igual", "equivalente"]),
    {
      cabecalho: ["Regra aplicada"],
      larguras: [16],
      valores: (l) => [
        campos
          .map((c) => l.celulas[c]?.regra)
          .filter(Boolean)
          .join(", "),
      ],
    },
    null,
  );

  // --- Ambíguos e repetições --------------------------------------------------------------
  // A descrição já tem coluna própria: não repetir quando ela também é comparada.
  const camposSemDescricao = campos.filter((c) => c !== "descricao");
  const repeticoesPorChave = new Map(r.repeticoes.map((x) => [`${x.lado}|${x.busca}`, x]));
  const ambiguos: unknown[][] = [];
  for (const l of por(["ambiguo"])) {
    for (const [lado, nome, item] of [
      ["a", a, l.itemA],
      ["b", b, l.itemB],
    ] as const) {
      const rep = repeticoesPorChave.get(`${lado}|${l.busca}`);
      const ocorrencias = rep ? rep.ocorrencias : item ? [item] : [];
      for (const o of ocorrencias) {
        ambiguos.push([
          o.patrimonio,
          nome,
          n(o.linha),
          o.campos.descricao ?? "",
          ...camposSemDescricao.map((c) => o.campos[c] ?? ""),
          rep ? (rep.tipo === "identica" ? "Repetição idêntica" : "Repetição conflitante") : "Sem repetição",
        ]);
      }
    }
  }
  const emAmbas = new Set(r.linhas.filter((l) => l.itemA && l.itemB).map((l) => l.busca));
  const repeticoes = r.repeticoes.map((x) => [
    x.lado === "a" ? a : b,
    x.patrimonio,
    x.tipo === "identica" ? "Idêntica" : "Conflitante",
    n(x.ocorrencias.length),
    x.ocorrencias.map((o) => o.linha).join(", "),
    emAmbas.has(x.busca) ? "sim" : "não",
  ]);

  // --- Só em uma planilha -----------------------------------------------------------------
  const camposSo: CampoComparavel[] = ["descricao", "localizacao", "unidade", "situacao"];
  const abaSo = (status: "so_a" | "so_b", nome: string): AbaXlsx => ({
    nome: `Só em ${nome}`,
    cabecalho: ["Patrimônio", "Número atípico", ...camposSo.map((c) => CAMPOS[c]), "Linha", "Repetição"],
    larguras: [16, 10, 60, 28, 28, 20, 9, 14],
    filtro: true,
    linhas: por([status]).map((l) => {
      const item = (status === "so_a" ? l.itemA : l.itemB)!;
      const rep = status === "so_a" ? l.repeticaoA : l.repeticaoB;
      return [
        l.patrimonio,
        l.atipico ? "sim" : "",
        ...camposSo.map((c) => item.campos[c] ?? ""),
        n(item.linha),
        rep === null ? "" : rep === "identica" ? "Idêntica" : "Conflitante",
      ];
    }),
  });

  // --- Amostra ----------------------------------------------------------------------------
  const cabAmostra = ["Estrato", "População do estrato", "Patrimônio", "Situação atribuída"];
  for (const c of campos) cabAmostra.push(`${CAMPOS[c]} (${a})`, `${CAMPOS[c]} (${b})`);
  cabAmostra.push(`Linha ${a}`, `Linha ${b}`, "Conferência", "Observação");
  const colConferencia = letraColuna(cabAmostra.length - 2);
  const amostra: AbaXlsx = {
    nome: "Amostra",
    cabecalho: cabAmostra,
    larguras: [20, 12, 16, 26, ...campos.flatMap(() => [28, 28]), 9, 9, 14, 40],
    filtro: true,
    listas: [{ coluna: cabAmostra.length - 2, opcoes: ["Correto", "Incorreto"] }],
    linhas: r.amostra.map(({ estrato, populacao, linha: l }) => [
      rotuloEstrato(estrato, a, b),
      n(populacao),
      l.patrimonio,
      rotuloStatus(l.status, a, b),
      ...campos.flatMap((c) => [l.itemA?.campos[c] ?? "", l.itemB?.campos[c] ?? ""]),
      l.itemA ? n(l.itemA.linha) : "",
      l.itemB ? n(l.itemB.linha) : "",
      "",
      "",
    ]),
  };

  // --- Painel -----------------------------------------------------------------------------
  const painel: unknown[][] = [];
  const negrito = new Set<number>();
  const secao = (titulo: string) => {
    negrito.add(painel.length);
    painel.push([titulo, "", "", "", ""]);
  };
  const linhaExcel = () => painel.length + 2; // linha da próxima entrada (cabeçalho é a 1)
  const colDecisao = letraColuna(divergencias.cabecalho.length - 4);
  const ultimaDiv = divergencias.linhas.length + 1;

  secao("INDICADORES DE QUALIDADE");
  for (const m of r.metricas) {
    if (m.id === "divergencia_confirmada") {
      const linha = linhaExcel();
      const faixa = `'Divergências'!${colDecisao}2:${colDecisao}${Math.max(ultimaDiv, 2)}`;
      painel.push([
        m.nome,
        { formula: `IF(D${linha}=0,"",C${linha}/D${linha})`, formato: "0.0%" },
        // Só "Corrigir ..." confirma a divergência; "Analisar" está pendente e
        // "Equivalente (propor regra)" a nega.
        { formula: `COUNTIF(${faixa},"Corrigir*")` },
        n(m.denominador),
        m.definicao,
      ]);
    } else if (m.numerador === null) {
      // O conhecido é o numerador (linhas com número); o total lido é que falta.
      painel.push([m.nome, "não registrado", n(m.denominador), "não registrado", `${m.definicao} A origem não registrou as linhas sem número e VAGO.`]);
    } else {
      painel.push([m.nome, pct(m.numerador, m.denominador), n(m.numerador), n(m.denominador), m.definicao]);
    }
  }
  const linhaAcerto = new Map<Estrato, number>();
  for (const e of ESTRATOS) {
    const rotulo = rotuloEstrato(e, a, b);
    const linha = linhaExcel();
    linhaAcerto.set(e, linha);
    const criterio = `Amostra!$A:$A,"${criterioLiteral(rotulo)}"`;
    const conf = `Amostra!$${colConferencia}:$${colConferencia}`;
    const conferidos = `COUNTIFS(${criterio},${conf},"Correto")+COUNTIFS(${criterio},${conf},"Incorreto")`;
    painel.push([
      `Acerto na amostra — ${rotulo}`,
      { formula: `IF(D${linha}=0,"",C${linha}/D${linha})`, formato: "0.0%" },
      { formula: `COUNTIFS(${criterio},${conf},"Correto")` },
      { formula: conferidos },
      "Proporção marcada Correto entre os itens conferidos do estrato (aba Amostra). Correto = a situação atribuída está certa. Para divergentes, é a precisão estimada.",
    ]);
  }
  painel.push([
    "Revocação estimada das divergências",
    { formula: formulaRevocacao(r.contagem, (e) => `B${linhaAcerto.get(e)}`), formato: "0.0%" },
    "",
    "",
    "Divergências reais encontradas sobre as reais estimadas: (divergentes × precisão) ÷ (divergentes × precisão + Σ estrato × taxa de erro), somando sugestões, incompletos, equivalentes e iguais. Um item desses estratos marcado Incorreto é divergência real não detectada. Estratos vazios ficam fora da conta.",
  ]);
  painel.push([
    "Impressão do resultado (SHA-256)",
    opcoes.impressao,
    "",
    "",
    "Reprodutibilidade: as mesmas planilhas com as mesmas regras geram a mesma impressão.",
  ]);
  painel.push(["", "", "", "", ""]);
  secao("SITUAÇÃO DOS BENS");
  for (const s of STATUS) {
    painel.push([rotuloStatus(s, a, b), n(r.contagem[s]), "", "", DEFINICAO_STATUS[s]]);
  }
  painel.push(["", "", "", "", ""]);
  secao("CLASSES POR CAMPO (bens nas duas planilhas, exceto ambíguos)");
  negrito.add(painel.length);
  painel.push(["Classe", ...campos.map((c) => CAMPOS[c])]);
  for (const k of CLASSES) {
    painel.push([rotuloClasse(k, a, b), ...campos.map((c) => n(r.porCampo[c]![k]))]);
  }
  painel.push(["", "", "", "", ""]);
  secao("VERIFICAÇÕES DE RECONCILIAÇÃO DOS TOTAIS");
  for (const vf of r.verificacoes) {
    painel.push([vf.descricao, vf.ok ? "OK" : "FALHA", n(vf.esperado), n(vf.obtido), ""]);
  }

  // --- Metodologia ------------------------------------------------------------------------
  const met: string[][] = [];
  const item = (k: string, valor: unknown) => met.push([k, valor === null || valor === undefined ? "" : String(valor)]);
  item("Ferramenta", "Central de Planilhas CGPH — conciliação de planilhas");
  item("Versão das regras", r.versaoRegras);
  item("Regras de equivalência", `versão ${r.versaoEquivalencias} (${r.regrasEquivalencia} regras aprovadas)`);
  item("Campos comparados", campos.map((c) => CAMPOS[c]).join(", "));
  item("Semente da amostra", r.semente);
  item("Amostra por estrato", r.amostraPorEstrato);
  item("Gerado em", opcoes.geradoEm);
  item("Impressão do resultado (SHA-256)", opcoes.impressao);
  met.push(["", ""]);
  for (const [nome, o, lado] of [
    [a, opcoes.origemA, r.totais.itensA],
    [b, opcoes.origemB, r.totais.itensB],
  ] as const) {
    item(`${nome} — arquivo`, o.arquivo);
    item(`${nome} — tamanho (bytes)`, o.tamanho ?? "");
    item(`${nome} — SHA-256 do arquivo`, o.sha256);
    item(`${nome} — aba`, o.aba);
    item(`${nome} — linha do cabeçalho`, o.linhaCabecalho);
    item(`${nome} — colunas`, o.colunas);
    item(`${nome} — linhas com número`, lado);
  }
  met.push(["", ""]);
  item("Cruzamento", "Pelo número de patrimônio: sem zeros à esquerda e sem o sufixo \".0\"; demais números sem diferenciar acentos e maiúsculas.");
  item("Repetições", "Repetição idêntica (mesmos dados nos campos comparados) usa a primeira linha; repetição conflitante torna o bem ambíguo e ele não é comparado.");
  item("Número atípico", "Número que não é formado só por dígitos (possível código interno, não um bem faltando).");
  for (const k of CLASSES) item(`Classe: ${rotuloClasse(k, a, b)}`, DEFINICAO_CLASSE[k]);
  for (const s of STATUS) item(`Situação: ${rotuloStatus(s, a, b)}`, DEFINICAO_STATUS[s]);
  item("Ordem das camadas", "Determinística, equivalência aprovada, sugestão heurística, divergência. Nenhuma sugestão é promovida automaticamente.");
  met.push(["", ""]);
  item("Ressalva", "Sugestões são indícios: só viram equivalência depois de aprovadas e registradas no arquivo de regras.");
  item("Ressalva", "Uma divergência só é confirmada quando a decisão é registrada na aba Divergências.");
  item("Ressalva", "A unidade responsável, sozinha, não determina se um bem pertence ao acervo histórico (RN72 pendente).");
  item("Ressalva", "Os valores mostrados são os originais das planilhas; a normalização é usada só para comparar.");
  item("Ressalva", "A amostra estima a precisão por estrato; a revocação é aproximada e depende de conferir os divergentes e os estratos sem divergência (sugestões, incompletos, equivalentes e iguais). Os não correspondidos (Só em …) medem a qualidade do cruzamento pelo número, não entram na revocação.");
  item("Conferência", "Na aba Amostra, Correto = a situação atribuída está certa (para sugestão: é mesmo a mesma informação); Incorreto = está errada (para sugestão, igual ou equivalente: é divergência real).");

  return [
    {
      nome: "Painel",
      cabecalho: ["Indicador", "Valor", "Numerador", "Denominador", "Definição"],
      linhas: painel,
      larguras: [46, 22, 14, 14, 90],
      negrito,
    },
    divergencias,
    sugestoes,
    incompletos,
    {
      nome: "Ambíguos",
      cabecalho: ["Patrimônio", "Planilha", "Linha", "Descrição", ...camposSemDescricao.map((c) => CAMPOS[c]), "Tipo"],
      larguras: [16, 10, 9, 50, ...camposSemDescricao.map(() => 28), 22],
      linhas: ambiguos,
      filtro: true,
    },
    {
      nome: "Repetições",
      cabecalho: ["Planilha", "Patrimônio", "Tipo", "Ocorrências", "Linhas", "Nas duas planilhas"],
      larguras: [10, 16, 14, 12, 30, 16],
      linhas: repeticoes,
      filtro: true,
    },
    iguais,
    abaSo("so_a", a),
    abaSo("so_b", b),
    amostra,
    { nome: "Metodologia", cabecalho: ["Item", "Valor"], larguras: [40, 110], linhas: met },
  ];
}
