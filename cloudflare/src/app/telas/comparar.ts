import {
  compararFontes,
  type CelulaComparacao,
  type Comparacao,
  type LinhaComparacao,
  type StatusLinha,
} from "../../nucleo/comparacao.js";
import { gerarXlsx } from "../../nucleo/exportacao.js";
import { semAcento } from "../../nucleo/normalizacao.js";
import { CAMPOS, type CampoComparavel } from "../../tipos.js";
import {
  caixaAviso,
  criarPaginacao,
  el,
  etiquetaSituacao,
  formatarNumero,
  limparElemento,
} from "../dom.js";
import { analisarHash, linkComparar, linkPatrimonio, type Rota } from "../rotas.js";
import type { ContextoApp } from "./comum.js";

const POR_PAGINA = 50;
const CAMPOS_PADRAO: readonly CampoComparavel[] = ["localizacao", "unidade", "situacao"];
const TODOS_CAMPOS: readonly CampoComparavel[] = [
  "localizacao",
  "unidade",
  "situacao",
  "descricao",
];

const COR_XLSX_DIVERGENTE = "#fde2e2";
const COR_XLSX_SO_EM = "#fef3c7";

const ROTULO_STATUS: Record<StatusLinha, { icone: string; texto: string; classe: string }> = {
  igual: { icone: "=", texto: "Igual", classe: "cmp-badge-igual" },
  divergente: { icone: "≠", texto: "Divergente", classe: "cmp-badge-divergente" },
  so_a: { icone: "A", texto: "Só em A", classe: "cmp-badge-so-a" },
  so_b: { icone: "B", texto: "Só em B", classe: "cmp-badge-so-b" },
};

const CLASSE_LINHA_STATUS: Record<StatusLinha, string> = {
  igual: "cmp-linha-igual",
  divergente: "cmp-linha-divergente",
  so_a: "cmp-linha-so-a",
  so_b: "cmp-linha-so-b",
};

function formatarPct(parte: number, total: number): string {
  if (total <= 0) return "0,0%";
  return `${((parte / total) * 100).toFixed(1).replace(".", ",")}%`;
}

function saoCamposPadrao(campos: readonly CampoComparavel[]): boolean {
  if (campos.length !== CAMPOS_PADRAO.length) return false;
  return CAMPOS_PADRAO.every((c, i) => campos[i] === c);
}

function indicesLcsPalavras(a: string[], b: string[]): Set<number> {
  const m = a.length;
  const n = b.length;
  const iguais = new Set<number>();

  if (m === 0 || n === 0) return iguais;
  if (m * n > 2500) {
    const conjuntoB = new Set(b);
    for (let i = 0; i < m; i++) {
      if (conjuntoB.has(a[i]!)) iguais.add(i);
    }
    return iguais;
  }

  const dp: Uint16Array[] = Array.from({ length: m + 1 }, () => new Uint16Array(n + 1));
  for (let i = m - 1; i >= 0; i--) {
    const linha = dp[i]!;
    const prox = dp[i + 1]!;
    for (let j = n - 1; j >= 0; j--) {
      if (a[i] === b[j]) {
        linha[j] = (prox[j + 1] ?? 0) + 1;
      } else {
        const baixo = prox[j] ?? 0;
        const dir = linha[j + 1] ?? 0;
        linha[j] = baixo >= dir ? baixo : dir;
      }
    }
  }

  let i = 0;
  let j = 0;
  while (i < m && j < n) {
    if (a[i] === b[j]) {
      iguais.add(i);
      i++;
      j++;
    } else if ((dp[i + 1]![j] ?? 0) >= (dp[i]![j + 1] ?? 0)) {
      i++;
    } else {
      j++;
    }
  }
  return iguais;
}

function renderizarTextoComDiff(texto: string, outroTexto: string): DocumentFragment {
  const frag = document.createDocumentFragment();
  const tokensA = texto.split(/(\s+)/);
  const palavrasA: { idxToken: number; norm: string }[] = [];
  for (let i = 0; i < tokensA.length; i++) {
    const t = tokensA[i]!;
    if (t && !/^\s+$/.test(t)) {
      palavrasA.push({ idxToken: i, norm: semAcento(t) });
    }
  }

  const palavrasB = outroTexto
    .split(/\s+/)
    .filter(Boolean)
    .map((p) => semAcento(p));

  const iguais = indicesLcsPalavras(
    palavrasA.map((p) => p.norm),
    palavrasB,
  );
  const tokensIguais = new Set<number>();
  palavrasA.forEach((p, idxPalavra) => {
    if (iguais.has(idxPalavra)) {
      tokensIguais.add(p.idxToken);
    }
  });

  for (let i = 0; i < tokensA.length; i++) {
    const token = tokensA[i]!;
    if (!token) continue;
    if (/^\s+$/.test(token) || tokensIguais.has(i)) {
      frag.appendChild(document.createTextNode(token));
    } else {
      frag.appendChild(el("mark", { texto: token }));
    }
  }
  return frag;
}

function renderizarCelulaCampo(
  campo: CampoComparavel,
  cel: CelulaComparacao | undefined,
): HTMLTableCellElement {
  if (!cel || cel.estado === "vazio") {
    return el("td", {}, el("span", { classe: "suave", texto: "—" }));
  }

  if (cel.estado === "igual") {
    if (campo === "situacao") {
      return el("td", {}, etiquetaSituacao(cel.a));
    }
    return el("td", { texto: cel.a });
  }

  if (cel.estado === "vazio_a") {
    return el(
      "td",
      {},
      campo === "situacao" ? etiquetaSituacao(cel.b) : document.createTextNode(cel.b),
      document.createTextNode(" "),
      el("span", { classe: "cmp-vazio-lado", texto: "(vazio em A)" }),
    );
  }

  if (cel.estado === "vazio_b") {
    return el(
      "td",
      {},
      campo === "situacao" ? etiquetaSituacao(cel.a) : document.createTextNode(cel.a),
      document.createTextNode(" "),
      el("span", { classe: "cmp-vazio-lado", texto: "(vazio em B)" }),
    );
  }

  // estado === "diferente"
  const linhaA = el(
    "div",
    { classe: "cmp-valor-lado" },
    el("span", { classe: "cmp-rotulo-lado", texto: "A" }),
    campo === "situacao"
      ? etiquetaSituacao(cel.a)
      : el("span", {}, renderizarTextoComDiff(cel.a, cel.b)),
  );
  const linhaB = el(
    "div",
    { classe: "cmp-valor-lado" },
    el("span", { classe: "cmp-rotulo-lado", texto: "B" }),
    campo === "situacao"
      ? etiquetaSituacao(cel.b)
      : el("span", {}, renderizarTextoComDiff(cel.b, cel.a)),
  );
  return el("td", { classe: "cmp-cel-divergente" }, el("div", { classe: "cmp-par-valores" }, linhaA, linhaB));
}

function criarSegmentoBarra(opcoes: {
  classe: string;
  nome: string;
  quantidade: number;
  total: number;
  clicavel: boolean;
  aoClicar?: () => void;
}): HTMLElement {
  const { classe, nome, quantidade, total, clicavel, aoClicar } = opcoes;
  const pct = total > 0 ? (quantidade / total) * 100 : 0;
  const pctTexto = formatarPct(quantidade, total);
  const dica = `${nome}: ${formatarNumero(quantidade)} (${pctTexto})`;

  const seg = el(
    clicavel ? "button" : "div",
    {
      classe: `cmp-seg ${classe}`,
      attrs: clicavel
        ? { type: "button", "aria-label": dica }
        : { tabindex: "0", role: "img", "aria-label": dica },
    },
    pct >= 10 ? formatarNumero(quantidade) : null,
    el("span", { classe: "cmp-tooltip", attrs: { role: "tooltip" }, texto: dica }),
  );
  seg.style.width = `${pct.toFixed(4)}%`;
  if (clicavel && aoClicar) {
    seg.addEventListener("click", aoClicar);
  }
  return seg;
}

async function baixarXlsx(
  nomeArquivo: string,
  cabecalho: string[],
  linhas: unknown[][],
  coresFundo: Array<Array<string | undefined>>,
): Promise<void> {
  const blob = await gerarXlsx(cabecalho, linhas, { coresFundo });
  const url = URL.createObjectURL(blob);
  try {
    const link = document.createElement("a");
    link.href = url;
    link.download = nomeArquivo;
    document.body.appendChild(link);
    link.click();
    link.remove();
  } finally {
    window.setTimeout(() => URL.revokeObjectURL(url), 60_000);
  }
}

export function renderizarComparar(container: HTMLElement, ctx: ContextoApp): void {
  container.appendChild(el("h1", { texto: "Comparar planilhas" }));

  if (ctx.estado.fontes.length < 2) {
    container.appendChild(
      caixaAviso("Configure ao menos duas planilhas para comparar."),
    );
    return;
  }

  const rotaInicial = analisarHash(window.location.hash);
  const inicial: Extract<Rota, { tela: "comparar" }> =
    rotaInicial.tela === "comparar" ? rotaInicial : { tela: "comparar" };

  const idsFontes = new Set(ctx.estado.fontes.map((f) => f.id));
  const fonteDefaultA =
    inicial.a && idsFontes.has(inicial.a) ? inicial.a : ctx.estado.fontes[0]!.id;
  const fonteDefaultB =
    inicial.b && idsFontes.has(inicial.b)
      ? inicial.b
      : (ctx.estado.fontes.find((f) => f.id !== fonteDefaultA)?.id ?? ctx.estado.fontes[1]!.id);

  const selA = el("select") as HTMLSelectElement;
  const selB = el("select") as HTMLSelectElement;
  for (const f of ctx.estado.fontes) {
    selA.appendChild(el("option", { texto: f.nome, attrs: { value: f.id } }));
    selB.appendChild(el("option", { texto: f.nome, attrs: { value: f.id } }));
  }
  selA.value = fonteDefaultA;
  selB.value = fonteDefaultB;

  const btnTrocar = el("button", {
    classe: "secundario",
    texto: "Trocar A↔B",
    attrs: { type: "button" },
  });

  const camposIniciais = new Set<CampoComparavel>(
    inicial.campos && inicial.campos.length > 0
      ? inicial.campos.filter((c): c is CampoComparavel =>
          (TODOS_CAMPOS as readonly string[]).includes(c),
        )
      : CAMPOS_PADRAO,
  );
  if (camposIniciais.size === 0) {
    for (const c of CAMPOS_PADRAO) camposIniciais.add(c);
  }

  const checkboxesCampos = new Map<CampoComparavel, HTMLInputElement>();
  const areaCampos = el("div", { classe: "cmp-campos" });
  for (const campo of TODOS_CAMPOS) {
    const chk = el("input", { attrs: { type: "checkbox" } }) as HTMLInputElement;
    chk.checked = camposIniciais.has(campo);
    checkboxesCampos.set(campo, chk);
    const label = el("label", { classe: "marcar" }, chk, CAMPOS[campo]);
    if (campo === "descricao") {
      label.appendChild(
        el("span", {
          classe: "cmp-dica-campo",
          texto: "(descrições costumam ser escritas de forma diferente em cada planilha)",
        }),
      );
    }
    areaCampos.appendChild(label);
  }

  const controles = el(
    "div",
    { classe: "cmp-controles" },
    el(
      "div",
      { classe: "linha" },
      el("label", {}, "Planilha A", selA),
      btnTrocar,
      el("label", {}, "Planilha B", selB),
    ),
    areaCampos,
    el("p", {
      classe: "suave",
      texto:
        'Cruzamento pelo número de patrimônio (sem zeros à esquerda nem ".0"). ' +
        "Valores comparados sem distinção de acentos, maiúsculas e pontuação.",
    }),
  );
  container.appendChild(controles);

  const areaResultado = el("div");
  container.appendChild(areaResultado);

  // "" = itens da planilha A (padrão: esconde os "só em B", que costumam ser a maioria da CPAT);
  // "todos" = inclui os "só em B".
  let statusFiltro: StatusLinha | "" | "todos" =
    inicial.status === "todos" ||
    inicial.status === "igual" ||
    inicial.status === "divergente" ||
    inicial.status === "so_a" ||
    inicial.status === "so_b"
      ? inicial.status
      : "";
  let campoFiltro: CampoComparavel | "" =
    inicial.campo && (TODOS_CAMPOS as readonly string[]).includes(inicial.campo)
      ? (inicial.campo as CampoComparavel)
      : "";
  let textoBusca = inicial.q ?? "";
  let paginaAtual = inicial.pagina ?? 1;

  let comparacaoAtual: Comparacao | null = null;
  let camposAtuais: CampoComparavel[] = [];

  function obterCamposSelecionados(): CampoComparavel[] {
    const lista: CampoComparavel[] = [];
    for (const c of TODOS_CAMPOS) {
      if (checkboxesCampos.get(c)?.checked) {
        lista.push(c);
      }
    }
    return lista;
  }

  function sincronizarUrl(): void {
    const camposSel = obterCamposSelecionados();
    const novoHash = linkComparar({
      a: selA.value,
      b: selB.value,
      status: statusFiltro || undefined,
      campo: campoFiltro || undefined,
      campos: saoCamposPadrao(camposSel) ? undefined : camposSel,
      q: textoBusca.trim() || undefined,
      pagina: paginaAtual > 1 ? paginaAtual : undefined,
    });
    if (window.location.hash !== novoHash) {
      window.history.replaceState(null, "", novoHash);
    }
  }

  function alternarStatus(novo: StatusLinha): void {
    statusFiltro = statusFiltro === novo ? "" : novo;
    if (statusFiltro !== "" && statusFiltro !== "divergente") {
      campoFiltro = "";
    }
    paginaAtual = 1;
    renderizarResultado();
  }

  function alternarCampoDivergente(campo: CampoComparavel): void {
    if (campoFiltro === campo) {
      campoFiltro = "";
    } else {
      campoFiltro = campo;
      statusFiltro = "divergente";
    }
    paginaAtual = 1;
    renderizarResultado();
  }

  function recalcular(): void {
    const a = selA.value;
    const b = selB.value;
    camposAtuais = obterCamposSelecionados();

    if (!ctx.retratos.indice.fontesPresentes.has(a)) {
      comparacaoAtual = null;
      limparElemento(areaResultado);
      areaResultado.appendChild(caixaAviso(`Fonte '${ctx.nomesFontes.get(a) ?? a}' sem coleta.`));
      sincronizarUrl();
      return;
    }
    if (!ctx.retratos.indice.fontesPresentes.has(b)) {
      comparacaoAtual = null;
      limparElemento(areaResultado);
      areaResultado.appendChild(caixaAviso(`Fonte '${ctx.nomesFontes.get(b) ?? b}' sem coleta.`));
      sincronizarUrl();
      return;
    }

    if (campoFiltro && !camposAtuais.includes(campoFiltro)) {
      campoFiltro = "";
    }

    comparacaoAtual = compararFontes(ctx.retratos.indice, a, b, { campos: camposAtuais });
    renderizarResultado();
  }

  function filtrarLinhas(comp: Comparacao): LinhaComparacao[] {
    const termos = semAcento(textoBusca).split(/\s+/).filter(Boolean);
    return comp.linhas.filter((linha) => {
      if (statusFiltro === "" && linha.status === "so_b") return false;
      if (statusFiltro && statusFiltro !== "todos" && linha.status !== statusFiltro) return false;
      if (campoFiltro && !linha.camposDiferentes.includes(campoFiltro)) return false;
      if (termos.length === 0) return true;

      const partes = [
        linha.patrimonio,
        linha.itemA?.campos.descricao ?? "",
        linha.itemB?.campos.descricao ?? "",
      ];
      for (const c of camposAtuais) {
        const cel = linha.celulas[c];
        if (cel) {
          if (cel.a) partes.push(cel.a);
          if (cel.b) partes.push(cel.b);
        }
      }
      const alvo = semAcento(partes.join(" "));
      return termos.every((t) => alvo.includes(t));
    });
  }

  function renderizarResultado(): void {
    sincronizarUrl();
    limparElemento(areaResultado);
    const comp = comparacaoAtual;
    if (!comp) return;

    const a = selA.value;
    const b = selB.value;
    const nomeA = ctx.nomesFontes.get(a) ?? a;
    const nomeB = ctx.nomesFontes.get(b) ?? b;
    const { resumo, porCampo } = comp;

    // 1. Cartões de resumo clicáveis
    const cartoes = el("div", { classe: "cmp-cartoes" });
    const defsCartoes: Array<{
      status: StatusLinha;
      titulo: string;
      classe: string;
      valor: number;
      base: number;
      baseDesc: string;
    }> = [
      {
        status: "igual",
        titulo: "= Iguais",
        classe: "cmp-cartao-igual",
        valor: resumo.iguais,
        base: resumo.emAmbas,
        baseDesc: "das em ambas",
      },
      {
        status: "divergente",
        titulo: "≠ Divergentes",
        classe: "cmp-cartao-divergente",
        valor: resumo.divergentes,
        base: resumo.emAmbas,
        baseDesc: "das em ambas",
      },
      {
        status: "so_a",
        titulo: `A Só em A (${nomeA})`,
        classe: "cmp-cartao-so-a",
        valor: resumo.soA,
        base: resumo.totalA,
        baseDesc: "de A",
      },
      {
        status: "so_b",
        titulo: `B Só em B (${nomeB})`,
        classe: "cmp-cartao-so-b",
        valor: resumo.soB,
        base: resumo.totalB,
        baseDesc: "de B",
      },
    ];

    for (const def of defsCartoes) {
      const ativo = statusFiltro === def.status;
      const btn = el(
        "button",
        {
          classe: `cmp-cartao ${def.classe}${ativo ? " ativo" : ""}`,
          attrs: { type: "button", "aria-pressed": ativo ? "true" : "false" },
        },
        el("div", { classe: "cmp-cartao-titulo", texto: def.titulo }),
        el("div", { classe: "cmp-cartao-valor", texto: formatarNumero(def.valor) }),
        el("div", {
          classe: "cmp-cartao-sub",
          texto: `${formatarPct(def.valor, def.base)} ${def.baseDesc}`,
        }),
      );
      btn.addEventListener("click", () => alternarStatus(def.status));
      cartoes.appendChild(btn);
    }
    areaResultado.appendChild(cartoes);

    if (resumo.repetidosA > 0 || resumo.repetidosB > 0) {
      areaResultado.appendChild(
        el("p", {
          classe: "suave",
          texto:
            `Repetições de patrimônio ignoradas após a 1ª ocorrência: ` +
            `${formatarNumero(resumo.repetidosA)} em A, ${formatarNumero(resumo.repetidosB)} em B.`,
        }),
      );
    }

    if (resumo.emAmbas === 0 && resumo.totalA > 0 && resumo.totalB > 0) {
      areaResultado.appendChild(
        caixaAviso("Nenhum patrimônio em comum: as planilhas usam identificadores diferentes?"),
      );
    }

    // 2. Barra empilhada horizontal (Visão de A + Visão geral A + B)
    const quadroBarras = el("div", { classe: "cmp-quadro" }, el("h2", { texto: "Distribuição" }));
    const totalVisaoA = resumo.iguais + resumo.divergentes + resumo.soA;
    const barraA = el("div", { classe: "cmp-barra" });
    if (resumo.iguais > 0) {
      barraA.appendChild(
        criarSegmentoBarra({
          classe: "cmp-seg-igual",
          nome: "Iguais",
          quantidade: resumo.iguais,
          total: totalVisaoA,
          clicavel: true,
          aoClicar: () => alternarStatus("igual"),
        }),
      );
    }
    if (resumo.divergentes > 0) {
      barraA.appendChild(
        criarSegmentoBarra({
          classe: "cmp-seg-divergente",
          nome: "Divergentes",
          quantidade: resumo.divergentes,
          total: totalVisaoA,
          clicavel: true,
          aoClicar: () => alternarStatus("divergente"),
        }),
      );
    }
    if (resumo.soA > 0) {
      barraA.appendChild(
        criarSegmentoBarra({
          classe: "cmp-seg-so-a",
          nome: `Só em A (${nomeA})`,
          quantidade: resumo.soA,
          total: totalVisaoA,
          clicavel: true,
          aoClicar: () => alternarStatus("so_a"),
        }),
      );
    }

    const textoSoB = el("span", {
      classe: "suave",
      texto: `${nomeB} tem ${formatarNumero(resumo.soB)} itens que não estão em ${nomeA}`,
    });

    quadroBarras.appendChild(
      el(
        "div",
        { classe: "cmp-barra-bloco" },
        el(
          "div",
          { classe: "cmp-barra-titulo" },
          el("strong", { texto: `Visão de A (${formatarNumero(totalVisaoA)} únicos)` }),
          textoSoB,
        ),
        barraA,
      ),
    );

    const totalGeral = totalVisaoA + resumo.soB;
    const barraGeral = el("div", { classe: "cmp-barra" });
    if (resumo.iguais > 0) {
      barraGeral.appendChild(
        criarSegmentoBarra({
          classe: "cmp-seg-igual",
          nome: "Iguais",
          quantidade: resumo.iguais,
          total: totalGeral,
          clicavel: true,
          aoClicar: () => alternarStatus("igual"),
        }),
      );
    }
    if (resumo.divergentes > 0) {
      barraGeral.appendChild(
        criarSegmentoBarra({
          classe: "cmp-seg-divergente",
          nome: "Divergentes",
          quantidade: resumo.divergentes,
          total: totalGeral,
          clicavel: true,
          aoClicar: () => alternarStatus("divergente"),
        }),
      );
    }
    if (resumo.soA > 0) {
      barraGeral.appendChild(
        criarSegmentoBarra({
          classe: "cmp-seg-so-a",
          nome: `Só em A (${nomeA})`,
          quantidade: resumo.soA,
          total: totalGeral,
          clicavel: true,
          aoClicar: () => alternarStatus("so_a"),
        }),
      );
    }
    if (resumo.soB > 0) {
      barraGeral.appendChild(
        criarSegmentoBarra({
          classe: "cmp-seg-so-b",
          nome: `Só em B (${nomeB})`,
          quantidade: resumo.soB,
          total: totalGeral,
          clicavel: true,
          aoClicar: () => alternarStatus("so_b"),
        }),
      );
    }

    const legenda = el(
      "div",
      { classe: "cmp-legenda" },
      el(
        "span",
        { classe: "cmp-legenda-item" },
        el("span", { classe: "cmp-quadrado cmp-quadrado-igual" }),
        `Iguais: ${formatarNumero(resumo.iguais)}`,
      ),
      el(
        "span",
        { classe: "cmp-legenda-item" },
        el("span", { classe: "cmp-quadrado cmp-quadrado-divergente" }),
        `Divergentes: ${formatarNumero(resumo.divergentes)}`,
      ),
      el(
        "span",
        { classe: "cmp-legenda-item" },
        el("span", { classe: "cmp-quadrado cmp-quadrado-so-a" }),
        `Só em A: ${formatarNumero(resumo.soA)}`,
      ),
      el(
        "span",
        { classe: "cmp-legenda-item" },
        el("span", { classe: "cmp-quadrado cmp-quadrado-so-b" }),
        `Só em B: ${formatarNumero(resumo.soB)}`,
      ),
    );

    quadroBarras.appendChild(
      el(
        "div",
        { classe: "cmp-barra-bloco" },
        el(
          "div",
          { classe: "cmp-barra-titulo" },
          el("strong", { texto: `Visão completa A + B (${formatarNumero(totalGeral)} únicos)` }),
        ),
        barraGeral,
        legenda,
      ),
    );
    areaResultado.appendChild(quadroBarras);

    // 3. Quadro "Concordância por campo"
    if (camposAtuais.length > 0 && resumo.emAmbas > 0) {
      const quadroCampos = el(
        "div",
        { classe: "cmp-quadro" },
        el("h2", { texto: "Concordância por campo (itens em ambas)" }),
      );
      const lista = el("div", { classe: "cmp-concordancia-lista" });

      for (const campo of camposAtuais) {
        const cont = porCampo[campo];
        if (!cont) continue;
        const vazioUmLado = cont.vazioA + cont.vazioB + cont.vazios;
        const total = cont.iguais + cont.diferentes + vazioUmLado;

        const barraCampo = el("div", { classe: "cmp-barra" });
        if (cont.iguais > 0) {
          barraCampo.appendChild(
            criarSegmentoBarra({
              classe: "cmp-seg-igual",
              nome: `${CAMPOS[campo]} — Iguais`,
              quantidade: cont.iguais,
              total,
              clicavel: false,
            }),
          );
        }
        if (cont.diferentes > 0) {
          barraCampo.appendChild(
            criarSegmentoBarra({
              classe: "cmp-seg-divergente",
              nome: `${CAMPOS[campo]} — Diferentes`,
              quantidade: cont.diferentes,
              total,
              clicavel: true,
              aoClicar: () => alternarCampoDivergente(campo),
            }),
          );
        }
        if (vazioUmLado > 0) {
          barraCampo.appendChild(
            criarSegmentoBarra({
              classe: "cmp-seg-vazio",
              nome: `${CAMPOS[campo]} — Vazio em um ou ambos`,
              quantidade: vazioUmLado,
              total,
              clicavel: false,
            }),
          );
        }

        const btnDiv = el("button", {
          classe: `cmp-btn-div-campo${campoFiltro === campo ? " ativo" : ""}`,
          texto: `≠ ${formatarNumero(cont.diferentes)} diferentes`,
          attrs: {
            type: "button",
            "aria-pressed": campoFiltro === campo ? "true" : "false",
          },
        });
        btnDiv.addEventListener("click", () => alternarCampoDivergente(campo));

        const nums = el(
          "div",
          { classe: "cmp-concordancia-nums" },
          el("span", { texto: `= ${formatarNumero(cont.iguais)}` }),
          btnDiv,
          el("span", { texto: `vazios: ${formatarNumero(vazioUmLado)}` }),
        );

        lista.appendChild(
          el(
            "div",
            { classe: "cmp-concordancia-linha" },
            el("div", { classe: "cmp-concordancia-nome", texto: CAMPOS[campo] }),
            barraCampo,
            nums,
          ),
        );
      }
      quadroCampos.appendChild(lista);
      areaResultado.appendChild(quadroCampos);
    }

    // 4. Filtros da tabela (busca textual, status, campo divergente)
    const inputBusca = el("input", {
      attrs: {
        type: "search",
        placeholder: "Filtrar por número, descrição ou valor…",
        value: textoBusca,
      },
    }) as HTMLInputElement;

    const selStatus = el(
      "select",
      {},
      el("option", { texto: `Itens de A (${nomeA})`, attrs: { value: "" } }),
      el("option", { texto: "Todos, inclusive só em B", attrs: { value: "todos" } }),
      el("option", { texto: "Divergentes", attrs: { value: "divergente" } }),
      el("option", { texto: `Só em A (${nomeA})`, attrs: { value: "so_a" } }),
      el("option", { texto: "Iguais", attrs: { value: "igual" } }),
      el("option", { texto: `Só em B (${nomeB})`, attrs: { value: "so_b" } }),
    ) as HTMLSelectElement;
    selStatus.value = statusFiltro;

    const selCampoFiltro = el(
      "select",
      {},
      el("option", { texto: "Qualquer campo divergente", attrs: { value: "" } }),
    ) as HTMLSelectElement;
    for (const c of camposAtuais) {
      selCampoFiltro.appendChild(el("option", { texto: CAMPOS[c], attrs: { value: c } }));
    }
    selCampoFiltro.value = campoFiltro;

    const btnFiltrar = el("button", { texto: "Filtrar", attrs: { type: "submit" } });
    const formFiltros = el(
      "form",
      { classe: "cmp-filtros-tabela" },
      el("label", {}, "Buscar na comparação", inputBusca),
      el("label", {}, "Status", selStatus),
      el("label", {}, "Campo divergente", selCampoFiltro),
      btnFiltrar,
    );

    if (statusFiltro || campoFiltro || textoBusca) {
      const btnLimpar = el("button", {
        classe: "secundario",
        texto: "Limpar filtros",
        attrs: { type: "button" },
      });
      btnLimpar.addEventListener("click", () => {
        statusFiltro = "";
        campoFiltro = "";
        textoBusca = "";
        paginaAtual = 1;
        renderizarResultado();
      });
      formFiltros.appendChild(btnLimpar);
    }

    formFiltros.addEventListener("submit", (e) => {
      e.preventDefault();
      textoBusca = inputBusca.value;
      statusFiltro = selStatus.value as StatusLinha | "" | "todos";
      campoFiltro = selCampoFiltro.value as CampoComparavel | "";
      paginaAtual = 1;
      renderizarResultado();
    });

    selStatus.addEventListener("change", () => {
      statusFiltro = selStatus.value as StatusLinha | "" | "todos";
      if (statusFiltro !== "" && statusFiltro !== "todos" && statusFiltro !== "divergente") {
        campoFiltro = "";
      }
      paginaAtual = 1;
      renderizarResultado();
    });

    selCampoFiltro.addEventListener("change", () => {
      campoFiltro = selCampoFiltro.value as CampoComparavel | "";
      if (campoFiltro && statusFiltro !== "divergente") {
        statusFiltro = "divergente";
      }
      paginaAtual = 1;
      renderizarResultado();
    });

    areaResultado.appendChild(formFiltros);

    // 5. Tabela paginada + Exportar Excel
    const filtradas = filtrarLinhas(comp);
    const total = filtradas.length;
    const totalPaginas = Math.max(1, Math.ceil(total / POR_PAGINA));
    paginaAtual = Math.min(Math.max(1, paginaAtual), totalPaginas);
    const fatia = filtradas.slice((paginaAtual - 1) * POR_PAGINA, paginaAtual * POR_PAGINA);

    const exportarFiltrado = async () => {
      const cabecalho: string[] = ["Patrimônio", "Status", "Descrição"];
      for (const c of camposAtuais) {
        cabecalho.push(`${CAMPOS[c]} (${nomeA})`, `${CAMPOS[c]} (${nomeB})`);
      }
      cabecalho.push("Campos divergentes");

      const linhasXlsx: unknown[][] = [];
      const coresFundo: Array<Array<string | undefined>> = [];

      for (const lin of filtradas) {
        const soEm = lin.status === "so_a" || lin.status === "so_b";
        const corPadrao = soEm ? COR_XLSX_SO_EM : undefined;
        const desc = lin.itemA?.campos.descricao ?? lin.itemB?.campos.descricao ?? "";
        const row: unknown[] = [lin.patrimonio, ROTULO_STATUS[lin.status].texto, desc];
        const coresRow: Array<string | undefined> = [corPadrao, corPadrao, corPadrao];

        for (const c of camposAtuais) {
          const cel = lin.celulas[c];
          row.push(cel?.a ?? "", cel?.b ?? "");
          const corCel = cel?.estado === "diferente" ? COR_XLSX_DIVERGENTE : corPadrao;
          coresRow.push(corCel, corCel);
        }

        row.push(lin.camposDiferentes.map((c) => CAMPOS[c]).join(", "));
        coresRow.push(corPadrao);

        linhasXlsx.push(row);
        coresFundo.push(coresRow);
      }

      await baixarXlsx(`comparacao-${a}-${b}.xlsx`, cabecalho, linhasXlsx, coresFundo);
    };

    areaResultado.appendChild(
      criarPaginacao({
        pagina: paginaAtual,
        totalPaginas,
        total,
        aoMudarPagina: (p) => {
          paginaAtual = p;
          renderizarResultado();
        },
        aoExportar: exportarFiltrado,
      }),
    );

    const trCab = el(
      "tr",
      {},
      el("th", { texto: "Patrimônio" }),
      el("th", { texto: "Status" }),
      el("th", { texto: "Descrição" }),
    );
    for (const c of camposAtuais) {
      trCab.appendChild(el("th", { texto: CAMPOS[c] }));
    }
    const tabela = el("table", {}, trCab);

    if (fatia.length === 0) {
      tabela.appendChild(
        el(
          "tr",
          {},
          el("td", {
            classe: "suave",
            texto: "Nenhum item corresponde aos filtros atuais.",
            attrs: { colspan: String(3 + camposAtuais.length) },
          }),
        ),
      );
    } else {
      for (const lin of fatia) {
        const st = ROTULO_STATUS[lin.status];
        const badge = el("span", {
          classe: `cmp-badge-status ${st.classe}`,
          texto: `${st.icone} ${st.texto}`,
        });
        const desc = lin.itemA?.campos.descricao ?? lin.itemB?.campos.descricao ?? "";
        const tr = el(
          "tr",
          { classe: CLASSE_LINHA_STATUS[lin.status] },
          el(
            "td",
            {},
            el("a", { texto: lin.patrimonio, attrs: { href: linkPatrimonio(lin.busca) } }),
          ),
          el("td", {}, badge),
          el("td", { texto: desc }),
        );
        for (const c of camposAtuais) {
          tr.appendChild(renderizarCelulaCampo(c, lin.celulas[c]));
        }
        tabela.appendChild(tr);
      }
    }

    areaResultado.appendChild(tabela);

    if (totalPaginas > 1) {
      areaResultado.appendChild(
        criarPaginacao({
          pagina: paginaAtual,
          totalPaginas,
          total,
          aoMudarPagina: (p) => {
            paginaAtual = p;
            renderizarResultado();
          },
          aoExportar: exportarFiltrado,
        }),
      );
    }
  }

  selA.addEventListener("change", () => {
    paginaAtual = 1;
    recalcular();
  });
  selB.addEventListener("change", () => {
    paginaAtual = 1;
    recalcular();
  });
  btnTrocar.addEventListener("click", () => {
    const tmp = selA.value;
    selA.value = selB.value;
    selB.value = tmp;
    paginaAtual = 1;
    recalcular();
  });
  for (const chk of checkboxesCampos.values()) {
    chk.addEventListener("change", () => {
      paginaAtual = 1;
      recalcular();
    });
  }

  recalcular();
}
