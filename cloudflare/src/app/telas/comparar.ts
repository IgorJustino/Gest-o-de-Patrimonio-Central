import {
  compararFontes,
  type CelulaComparacao,
  type Comparacao,
  type LinhaComparacao,
  type StatusLinha,
} from "../../nucleo/comparacao.js";
import { gerarXlsx, gerarXlsxAbas } from "../../nucleo/exportacao.js";
import equivalencias from "../../../../contrato/equivalencias.json";
import {
  conciliar,
  impressaoResultado,
  type ConjuntoEquivalencias,
  type LadoConciliacao,
} from "../../nucleo/conciliacao.js";
import { montarRelatorioConciliacao, type OrigemPlanilha } from "../../nucleo/relatorio-comparacao.js";
import type { Retrato } from "../../tipos.js";
import { semAcento } from "../../nucleo/normalizacao.js";
import { CAMPOS, type CampoComparavel } from "../../tipos.js";
import {
  caixaAviso,
  el,
  etiquetaSituacao,
  formatarNumero,
  limparElemento,
  tornarLinhaClicavel,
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

const COR_XLSX_DIVERGENTE = "#fff4e0";
const COR_XLSX_SO_EM = "#fef3c7";

const ROTULO_STATUS_XLSX: Record<StatusLinha, string> = {
  igual: "Igual",
  divergente: "Com diferença",
  so_a: "Só em A",
  so_b: "Só em B",
};

function nomeCurtoFonte(nome: string): string {
  const idx = nome.indexOf(" - ");
  if (idx >= 0) {
    const resto = nome.slice(idx + 3).trim();
    if (resto) return resto;
  }
  return nome.trim();
}

/**
 * Sigla curta para rótulos ("AHAR", "CPAT"): o id da fonte quando é curto; senão a palavra em
 * maiúsculas do nome; senão o prefixo antes de " - " ("CGPH - Biblioteca" -> "CGPH").
 */
function siglaFonte(id: string, nome: string, padrao: "A" | "B"): string {
  if (/^[a-z0-9]{2,6}$/.test(id)) return id.toUpperCase();
  const prefixo = nome.includes(" - ") ? nome.slice(0, nome.indexOf(" - ")).trim() : "";
  const curto = nomeCurtoFonte(nome);
  const palavras = curto.split(/[\s()[\]/.,:;]+/).filter(Boolean);
  let melhor = "";
  for (const palavra of palavras) {
    if (
      palavra.length >= 2 &&
      /^\p{Lu}[\p{Lu}\p{Nd}-]*$/u.test(palavra) &&
      palavra.length > melhor.length
    ) {
      melhor = palavra;
    }
  }
  if (melhor) return melhor;
  if (/^[\p{Lu}\p{Nd}-]{2,8}$/u.test(prefixo)) return prefixo;
  return padrao;
}

function formatarPctInteiro(parte: number, total: number): string {
  if (total <= 0) return "0%";
  return `${Math.round((parte / total) * 100)}%`;
}

function saoCamposPadrao(campos: readonly CampoComparavel[]): boolean {
  if (campos.length !== CAMPOS_PADRAO.length) return false;
  return CAMPOS_PADRAO.every((c, i) => campos[i] === c);
}

function cortarEmPalavra(texto: string, limite: number): string {
  if (texto.length <= limite) return texto;
  const corte = texto.lastIndexOf(" ", limite - 1);
  return `${texto.slice(0, corte > limite / 2 ? corte : limite - 1).trimEnd()}…`;
}

/**
 * Primeira linha = frases iniciais inteiras até ~90 caracteres (ex.: "Armário. Escriba
 * (Fabricante)."); segunda linha = o resto, encurtado. Nunca quebra no meio de uma frase,
 * exceto quando a primeira frase sozinha já é longa demais.
 */
function dividirDescricao(descricao: string): { principal: string; secundaria: string } {
  const limpa = descricao.replace(/\s+/g, " ").trim();
  if (!limpa) return { principal: "", secundaria: "" };

  const frases = limpa.split(/(?<=[.;])\s+/);
  let principal = "";
  let usadas = 0;
  for (const frase of frases) {
    const candidata = principal ? `${principal} ${frase}` : frase;
    if (principal && candidata.length > 90) break;
    principal = candidata;
    usadas++;
  }
  if (principal.length > 90) {
    const resto = limpa.slice(0, 200);
    return { principal: cortarEmPalavra(resto, 90), secundaria: "" };
  }
  const secundaria = frases.slice(usadas).join(" ");
  return { principal, secundaria: cortarEmPalavra(secundaria, 110) };
}

function criarIconeTroca(): SVGSVGElement {
  const ns = "http://www.w3.org/2000/svg";
  const svg = document.createElementNS(ns, "svg");
  svg.setAttribute("width", "18");
  svg.setAttribute("height", "18");
  svg.setAttribute("viewBox", "0 0 24 24");
  svg.setAttribute("fill", "none");
  svg.setAttribute("stroke", "currentColor");
  svg.setAttribute("stroke-width", "2");
  svg.setAttribute("stroke-linecap", "round");
  svg.setAttribute("stroke-linejoin", "round");
  svg.setAttribute("aria-hidden", "true");
  const path = document.createElementNS(ns, "path");
  path.setAttribute("d", "M7 7h13l-3-3M17 17H4l3 3");
  svg.appendChild(path);
  return svg;
}

function renderizarCelulaCampo(
  campo: CampoComparavel,
  cel: CelulaComparacao | undefined,
  siglaA: string,
  siglaB: string,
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
      el("span", { classe: "cmp-vazio-lado", texto: `· vazio em ${siglaA}` }),
    );
  }

  if (cel.estado === "vazio_b") {
    return el(
      "td",
      {},
      campo === "situacao" ? etiquetaSituacao(cel.a) : document.createTextNode(cel.a),
      document.createTextNode(" "),
      el("span", { classe: "cmp-vazio-lado", texto: `· vazio em ${siglaB}` }),
    );
  }

  const linhaA = el(
    "div",
    { classe: "cmp-valor-a" },
    el("span", { classe: "cmp-sigla", texto: siglaA }),
    campo === "situacao" ? etiquetaSituacao(cel.a) : el("span", { texto: cel.a }),
  );
  const linhaB = el(
    "div",
    { classe: "cmp-valor-b" },
    el("span", { classe: "cmp-sigla cmp-sigla-dif", texto: siglaB }),
    campo === "situacao"
      ? etiquetaSituacao(cel.b)
      : el("span", { classe: "cmp-realce-dif", texto: cel.b }),
  );
  const classePar = campo === "situacao" ? "cmp-par-valores cmp-par-situacao" : "cmp-par-valores";
  return el("td", {}, el("div", { classe: classePar }, linhaA, linhaB));
}

function renderizarColunaDiferencas(
  lin: LinhaComparacao,
  siglaA: string,
  siglaB: string,
): HTMLElement {
  if (lin.status === "divergente") {
    const n = lin.camposDiferentes.length;
    return el("span", {
      classe: "cmp-dif-contagem",
      texto: n === 1 ? "1 campo" : `${n} campos`,
    });
  }
  if (lin.status === "igual") {
    return el("span", { classe: "cmp-dif-igual", texto: "Igual" });
  }
  const pontoClasse = lin.status === "so_a" ? "cmp-ponto-so-a" : "cmp-ponto-so-b";
  const sigla = lin.status === "so_a" ? siglaA : siglaB;
  return el(
    "span",
    { classe: "cmp-dif-so" },
    el("span", { classe: `cmp-ponto ${pontoClasse}` }),
    `Só em ${sigla}`,
  );
}

function retratoAtual(ctx: ContextoApp, fonte: string): Retrato | null {
  const atual = ctx.estado.fontes.find((f) => f.id === fonte)?.atual;
  return atual ? ctx.retratos.obterRetrato(fonte, atual.id) : null;
}

function ladoDoRetrato(retrato: Retrato, nome: string): LadoConciliacao {
  const ignoradas = retrato.ignoradas ?? [];
  return {
    nome,
    itens: retrato.itens.map((i) => ({ patrimonio: i.patrimonio, busca: i.busca, campos: i.campos, linha: i.linha })),
    semNumero: ignoradas.filter((x) => x.motivo === "sem_numero").length,
    vagos: ignoradas.filter((x) => x.motivo === "vago").length,
    // Retratos anteriores ao cadastro não registram as linhas ignoradas.
    ignoradasConhecidas: retrato.ignoradas !== undefined,
  };
}

function origemDoRetrato(ctx: ContextoApp, retrato: Retrato): OrigemPlanilha {
  const fonte = ctx.estado.fontes.find((f) => f.id === retrato.fonte);
  const colunas = Object.entries(fonte?.colunas ?? {})
    .map(([campo, nomes]) => `${campo}: ${(nomes ?? []).join(" | ")}`)
    .join("; ");
  return {
    arquivo: retrato.arquivo.nome,
    tamanho: retrato.arquivo.tamanho,
    sha256: retrato.arquivo.sha256,
    aba: retrato.aba ?? "(CSV)",
    linhaCabecalho: retrato.linhaCabecalho,
    colunas: colunas || "detecção automática por sinônimos",
  };
}

async function baixarXlsx(
  nomeArquivo: string,
  cabecalho: string[],
  linhas: unknown[][],
  coresFundo: Array<Array<string | undefined>>,
): Promise<void> {
  baixarBlob(nomeArquivo, await gerarXlsx(cabecalho, linhas, { coresFundo }));
}

function baixarBlob(nomeArquivo: string, blob: Blob): void {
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
  const raiz = el("div", { classe: "cmp-raiz" });
  raiz.appendChild(
    el(
      "div",
      { classe: "cmp-cabecalho" },
      el("h1", { texto: "Comparar planilhas" }),
      el("p", {
        texto:
          "Cruzamento pelo número de patrimônio. Acentos, maiúsculas e pontuação não contam como diferença.",
      }),
    ),
  );
  container.appendChild(raiz);

  if (ctx.estado.fontes.length < 2) {
    raiz.appendChild(caixaAviso("Configure ao menos duas planilhas para comparar."));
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

  const btnTrocar = el(
    "button",
    {
      classe: "secundario cmp-btn-trocar",
      attrs: { type: "button", "aria-label": "Trocar A e B" },
    },
    criarIconeTroca(),
  );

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
  const fieldsetCampos = el(
    "fieldset",
    { classe: "cmp-campos" },
    el("legend", { texto: "Campos comparados" }),
  );
  for (const campo of TODOS_CAMPOS) {
    const chk = el("input", { attrs: { type: "checkbox" } }) as HTMLInputElement;
    chk.checked = camposIniciais.has(campo);
    checkboxesCampos.set(campo, chk);
    fieldsetCampos.appendChild(el("label", { classe: "marcar" }, chk, CAMPOS[campo]));
  }

  const controles = el(
    "section",
    { classe: "cmp-controles" },
    el("label", { classe: "cmp-select-fonte" }, "Planilha A", selA),
    btnTrocar,
    el("label", { classe: "cmp-select-fonte" }, "Planilha B", selB),
    fieldsetCampos,
  );
  raiz.appendChild(controles);

  const areaResultado = el("div", { classe: "cmp-resultado" });
  raiz.appendChild(areaResultado);

  // "" = itens da planilha A (padrão: esconde os "só em B");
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
  let timerBusca: number | null = null;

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

  function definirStatus(novo: StatusLinha | ""): void {
    statusFiltro = novo !== "" && statusFiltro === novo ? "" : novo;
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
    const siglaA = siglaFonte(a, nomeA, "A");
    const siglaB = siglaFonte(b, nomeB, "B");
    // Rótulos usam a sigla (curta e inequívoca); o nome completo fica nos seletores.
    const nomeCurtoA = siglaA;
    const nomeCurtoB = siglaB;
    const { resumo, porCampo } = comp;

    // 1. Faixa única de resumo + barra de proporção
    const blocosResumo: Array<{
      chave: StatusLinha | "";
      rotulo: string;
      pontoClasse?: string;
      valor: number;
      sub: string;
    }> = [
      {
        chave: "",
        rotulo: "Em ambas",
        valor: resumo.emAmbas,
        sub: `${formatarPctInteiro(resumo.emAmbas, resumo.totalA)} dos ${formatarNumero(resumo.totalA)} itens de ${nomeCurtoA}`,
      },
      {
        chave: "igual",
        rotulo: "Iguais",
        pontoClasse: "cmp-ponto-igual",
        valor: resumo.iguais,
        sub: `${formatarPctInteiro(resumo.iguais, resumo.emAmbas)} das em ambas`,
      },
      {
        chave: "divergente",
        rotulo: "Com diferença",
        pontoClasse: "cmp-ponto-diferente",
        valor: resumo.divergentes,
        sub: `${formatarPctInteiro(resumo.divergentes, resumo.emAmbas)} das em ambas`,
      },
      {
        chave: "so_a",
        rotulo: `Só em ${nomeCurtoA}`,
        pontoClasse: "cmp-ponto-so-a",
        valor: resumo.soA,
        sub: `sem par em ${nomeCurtoB}`,
      },
    ];

    const faixaResumo = el("div", { classe: "cmp-resumo-faixa" });
    for (const def of blocosResumo) {
      const ativo = statusFiltro === def.chave;
      const rotuloEl = def.pontoClasse
        ? el(
            "span",
            { classe: "cmp-resumo-rotulo" },
            el("span", { classe: `cmp-ponto ${def.pontoClasse}` }),
            def.rotulo,
          )
        : el("span", { classe: "cmp-resumo-rotulo", texto: def.rotulo });

      const subTexto = ativo && def.chave !== "" ? `${def.sub} · filtro ativo` : def.sub;
      const btn = el(
        "button",
        {
          classe: `cmp-resumo-bloco${ativo ? " ativo" : ""}`,
          attrs: { type: "button", "aria-pressed": ativo ? "true" : "false" },
        },
        rotuloEl,
        el("span", { classe: "cmp-resumo-valor", texto: formatarNumero(def.valor) }),
        el("span", { classe: "cmp-resumo-sub", texto: subTexto }),
      );
      btn.addEventListener("click", () => definirStatus(def.chave));
      faixaResumo.appendChild(btn);
    }

    const barra = el("div", {
      classe: "cmp-barra",
      attrs: {
        role: "img",
        "aria-label": `Itens de ${nomeCurtoA}: ${formatarNumero(resumo.iguais)} iguais, ${formatarNumero(resumo.divergentes)} com diferença, ${formatarNumero(resumo.soA)} só em ${nomeCurtoA}`,
      },
    });
    const segs: Array<{ classe: string; qtd: number }> = [
      { classe: "cmp-seg-igual", qtd: resumo.iguais },
      { classe: "cmp-seg-diferente", qtd: resumo.divergentes },
      { classe: "cmp-seg-so-a", qtd: resumo.soA },
    ];
    for (const s of segs) {
      if (s.qtd <= 0) continue;
      const seg = el("div", { classe: `cmp-seg ${s.classe}` });
      seg.style.flex = `${s.qtd} 1 0`;
      barra.appendChild(seg);
    }

    const btnVerSoB = el("button", {
      classe: "cmp-link-btn",
      texto: `Ver só em ${nomeCurtoB}`,
      attrs: { type: "button" },
    });
    btnVerSoB.addEventListener("click", () => definirStatus("so_b"));

    const fraseSoB = el(
      "p",
      { classe: "cmp-so-b-frase" },
      `${nomeCurtoB} tem ainda `,
      el("strong", { texto: formatarNumero(resumo.soB) }),
      ` itens que não estão em ${nomeCurtoA}. `,
      btnVerSoB,
    );

    const btnRelatorio = el("button", {
      classe: "compacto",
      texto: "Baixar relatório de conciliação (Excel)",
      attrs: {
        type: "button",
        title: "Painel de indicadores, divergências, sugestões, repetições, amostra para validação e metodologia",
      },
    });
    btnRelatorio.addEventListener("click", async () => {
      btnRelatorio.disabled = true;
      btnRelatorio.textContent = "Gerando relatório...";
      try {
        const retratoA = retratoAtual(ctx, a);
        const retratoB = retratoAtual(ctx, b);
        if (!retratoA || !retratoB) throw new Error("Planilha ainda não carregada. Recarregue a página.");
        // Nomes iguais misturariam as abas e os estratos "Só em ...".
        const [nomeA, nomeB] = siglaA === siglaB ? [`${siglaA} (A)`, `${siglaB} (B)`] : [siglaA, siglaB];
        const resultado = conciliar(ladoDoRetrato(retratoA, nomeA), ladoDoRetrato(retratoB, nomeB), {
          campos: camposAtuais,
          equivalencias: equivalencias as ConjuntoEquivalencias,
        });
        const abas = montarRelatorioConciliacao(resultado, {
          origemA: origemDoRetrato(ctx, retratoA),
          origemB: origemDoRetrato(ctx, retratoB),
          impressao: await impressaoResultado(resultado),
          geradoEm: new Date().toLocaleString("pt-BR"),
        });
        baixarBlob(`conciliacao-${a}-${b}.xlsx`, await gerarXlsxAbas(abas));
      } catch (erro) {
        ctx.tratarErro(erro, areaResultado);
      } finally {
        btnRelatorio.disabled = false;
        btnRelatorio.textContent = "Baixar relatório de conciliação (Excel)";
      }
    });

    const secaoResumo = el(
      "section",
      { classe: "cmp-resumo", attrs: { "aria-label": "Resumo" } },
      faixaResumo,
      el("div", { classe: "cmp-barra-bloco" }, barra, fraseSoB),
      el("div", { classe: "cmp-relatorio" }, btnRelatorio),
    );
    areaResultado.appendChild(secaoResumo);

    if (resumo.repetidosA > 0 || resumo.repetidosB > 0) {
      areaResultado.appendChild(
        el("p", {
          classe: "suave",
          texto:
            `Repetições de patrimônio ignoradas após a 1ª ocorrência: ` +
            `${formatarNumero(resumo.repetidosA)} em ${siglaA}, ${formatarNumero(resumo.repetidosB)} em ${siglaB}.`,
        }),
      );
    }

    if (resumo.emAmbas === 0 && resumo.totalA > 0 && resumo.totalB > 0) {
      areaResultado.appendChild(
        caixaAviso("Nenhum patrimônio em comum: as planilhas usam identificadores diferentes?"),
      );
    }

    // 2. Quadro "Diferenças por campo"
    if (camposAtuais.length > 0 && resumo.emAmbas > 0) {
      const tbodyCampos = el("tbody");
      for (const campo of camposAtuais) {
        const cont = porCampo[campo];
        if (!cont) continue;
        const vazioUmLado = cont.vazioA + cont.vazioB + cont.vazios;
        const baseCampo = cont.iguais + cont.diferentes + vazioUmLado;
        const pct = baseCampo > 0 ? Math.round((cont.diferentes / baseCampo) * 100) : 0;

        const preenchimento = el("div", { classe: "cmp-trilho-preenchimento" });
        preenchimento.style.width = `${pct}%`;

        const btnFiltrarCampo = el("button", {
          classe: "cmp-link-btn",
          texto: campoFiltro === campo ? "Limpar" : "Filtrar",
          attrs: {
            type: "button",
            "aria-pressed": campoFiltro === campo ? "true" : "false",
          },
        });
        btnFiltrarCampo.addEventListener("click", () => alternarCampoDivergente(campo));

        tbodyCampos.appendChild(
          el(
            "tr",
            {},
            el("th", { texto: CAMPOS[campo], attrs: { scope: "row" } }),
            el("td", { classe: "cmp-cel-num", texto: formatarNumero(cont.iguais) }),
            el("td", { classe: "cmp-cel-num", texto: formatarNumero(cont.diferentes) }),
            el("td", { classe: "cmp-cel-num suave", texto: formatarNumero(vazioUmLado) }),
            el(
              "td",
              {},
              el(
                "div",
                { classe: "cmp-prop" },
                el("div", { classe: "cmp-trilho" }, preenchimento),
                el("span", { classe: "cmp-prop-pct", texto: `${pct}%` }),
              ),
            ),
            el("td", { classe: "cmp-cel-acao" }, btnFiltrarCampo),
          ),
        );
      }

      const tabelaCampos = el(
        "table",
        { classe: "f" },
        el(
          "thead",
          {},
          el(
            "tr",
            {},
            el("th", { classe: "cmp-col-campo", texto: "Campo", attrs: { scope: "col" } }),
            el("th", { classe: "cmp-col-num cmp-cel-num", texto: "Iguais", attrs: { scope: "col" } }),
            el("th", {
              classe: "cmp-col-num-larga cmp-cel-num",
              texto: "Com diferença",
              attrs: { scope: "col" },
            }),
            el("th", { classe: "cmp-col-vazios cmp-cel-num", texto: "Vazios", attrs: { scope: "col" } }),
            el("th", {
              classe: "cmp-col-prop",
              texto: "Proporção com diferença",
              attrs: { scope: "col" },
            }),
            el("th", { classe: "cmp-col-acao", attrs: { scope: "col" } }, el("br")),
          ),
        ),
        tbodyCampos,
      );

      areaResultado.appendChild(
        el(
          "section",
          { classe: "cmp-quadro-campos", attrs: { "aria-labelledby": "pc" } },
          el("h2", { texto: "Diferenças por campo", attrs: { id: "pc" } }),
          tabelaCampos,
        ),
      );
    }

    // 3. Barra de filtros + lista/tabela
    const inputBusca = el("input", {
      attrs: {
        type: "search",
        placeholder: "Buscar por número, descrição ou valor",
        value: textoBusca,
      },
    }) as HTMLInputElement;

    const grupoSegmentado = el("div", {
      classe: "cmp-segmentado",
      attrs: { role: "group", "aria-label": "Status" },
    });
    const opcoesStatus: Array<{ valor: StatusLinha | ""; rotulo: string }> = [
      { valor: "", rotulo: `Itens de ${nomeCurtoA}` },
      { valor: "divergente", rotulo: "Com diferença" },
      { valor: "igual", rotulo: "Iguais" },
      { valor: "so_a", rotulo: `Só em ${nomeCurtoA}` },
      { valor: "so_b", rotulo: `Só em ${nomeCurtoB}` },
    ];
    for (const op of opcoesStatus) {
      const ativo = statusFiltro === op.valor;
      const btn = el("button", {
        classe: `cmp-seg-btn${ativo ? " ativo" : ""}`,
        texto: op.rotulo,
        attrs: { type: "button", "aria-pressed": ativo ? "true" : "false" },
      });
      btn.addEventListener("click", () => {
        statusFiltro = op.valor;
        if (statusFiltro !== "" && statusFiltro !== "divergente") {
          campoFiltro = "";
        }
        paginaAtual = 1;
        renderizarResultado();
      });
      grupoSegmentado.appendChild(btn);
    }

    const selCampoFiltro = el(
      "select",
      { classe: "cmp-select-campo", attrs: { "aria-label": "Campo com diferença" } },
      el("option", { texto: "Qualquer campo", attrs: { value: "" } }),
    ) as HTMLSelectElement;
    for (const c of camposAtuais) {
      selCampoFiltro.appendChild(el("option", { texto: CAMPOS[c], attrs: { value: c } }));
    }
    selCampoFiltro.value = campoFiltro;

    const barraFiltros = el(
      "form",
      { classe: "cmp-barra-filtros" },
      el(
        "label",
        { classe: "cmp-busca-label" },
        el("span", { classe: "cmp-sr-only", texto: "Buscar na comparação" }),
        inputBusca,
      ),
      grupoSegmentado,
      selCampoFiltro,
    );

    const areaLista = el("div", { classe: "cmp-lista" });
    const secaoLista = el("section", { classe: "cmp-lista" }, barraFiltros, areaLista);
    areaResultado.appendChild(secaoLista);

    function renderizarLista(): void {
      sincronizarUrl();
      limparElemento(areaLista);

      const filtradas = filtrarLinhas(comp!);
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
          const row: unknown[] = [lin.patrimonio, ROTULO_STATUS_XLSX[lin.status], desc];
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

      const criarBotoesPaginacao = (incluirExportar: boolean): HTMLElement => {
        const grupo = el("div", { classe: "cmp-botoes-acoes" });
        if (incluirExportar && total > 0) {
          const btnExp = el("button", {
            classe: "secundario compacto",
            texto: "Exportar Excel",
            attrs: { type: "button" },
          });
          btnExp.addEventListener("click", exportarFiltrado);
          grupo.appendChild(btnExp);
        }
        if (paginaAtual > 1) {
          const btnAnt = el("button", {
            classe: "secundario compacto",
            texto: "← Anterior",
            attrs: { type: "button" },
          });
          btnAnt.addEventListener("click", () => {
            paginaAtual--;
            renderizarLista();
          });
          grupo.appendChild(btnAnt);
        }
        if (paginaAtual < totalPaginas) {
          const btnProx = el("button", {
            classe: "secundario compacto",
            texto: "Próxima →",
            attrs: { type: "button" },
          });
          btnProx.addEventListener("click", () => {
            paginaAtual++;
            renderizarLista();
          });
          grupo.appendChild(btnProx);
        }
        return grupo;
      };

      const contagemEl = el(
        "span",
        { classe: "cmp-contagem" },
        el("strong", { texto: formatarNumero(total) }),
        ` ${total === 1 ? "item" : "itens"} · página ${paginaAtual} de ${totalPaginas}`,
      );

      areaLista.appendChild(
        el("div", { classe: "cmp-barra-acoes" }, contagemEl, criarBotoesPaginacao(true)),
      );

      const trCab = el(
        "tr",
        {},
        el("th", { classe: "cmp-th-patrimonio", texto: "Patrimônio", attrs: { scope: "col" } }),
        el("th", { classe: "cmp-th-item", texto: "Item", attrs: { scope: "col" } }),
      );
      for (const c of camposAtuais) {
        trCab.appendChild(el("th", { texto: CAMPOS[c], attrs: { scope: "col" } }));
      }
      trCab.appendChild(
        el("th", { classe: "cmp-th-diferencas", texto: "Diferenças", attrs: { scope: "col" } }),
      );

      const tbody = el("tbody");
      if (fatia.length === 0) {
        tbody.appendChild(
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
          const descBruta = lin.itemA?.campos.descricao ?? lin.itemB?.campos.descricao ?? "";
          const { principal, secundaria } = dividirDescricao(descBruta);
          const celItem = el("td");
          if (principal) {
            celItem.appendChild(el("div", { classe: "cmp-item-principal", texto: principal }));
            if (secundaria) {
              celItem.appendChild(el("div", { classe: "cmp-item-secundario", texto: secundaria }));
            }
          } else {
            celItem.appendChild(el("span", { classe: "suave", texto: "—" }));
          }

          const href = linkPatrimonio(lin.busca);
          const tr = tornarLinhaClicavel(
            el(
              "tr",
              {},
              el(
                "th",
                { attrs: { scope: "row" } },
                el("a", {
                  classe: "mono",
                  texto: lin.patrimonio,
                  attrs: { href },
                }),
              ),
              celItem,
            ),
            href,
          );
          for (const c of camposAtuais) {
            tr.appendChild(renderizarCelulaCampo(c, lin.celulas[c], siglaA, siglaB));
          }
          tr.appendChild(el("td", {}, renderizarColunaDiferencas(lin, siglaA, siglaB)));
          tbody.appendChild(tr);
        }
      }

      const tabela = el("table", { classe: "t cmp-tabela" }, el("thead", {}, trCab), tbody);
      areaLista.appendChild(el("div", { classe: "cmp-tabela-env" }, tabela));

      if (totalPaginas > 1) {
        areaLista.appendChild(
          el(
            "div",
            { classe: "cmp-barra-acoes" },
            el("span", {
              classe: "cmp-contagem",
              texto: `Página ${paginaAtual} de ${totalPaginas}`,
            }),
            criarBotoesPaginacao(false),
          ),
        );
      }
    }

    barraFiltros.addEventListener("submit", (e) => {
      e.preventDefault();
      if (timerBusca !== null) {
        window.clearTimeout(timerBusca);
        timerBusca = null;
      }
      textoBusca = inputBusca.value;
      paginaAtual = 1;
      renderizarLista();
    });

    inputBusca.addEventListener("input", () => {
      if (timerBusca !== null) {
        window.clearTimeout(timerBusca);
      }
      timerBusca = window.setTimeout(() => {
        timerBusca = null;
        textoBusca = inputBusca.value;
        paginaAtual = 1;
        renderizarLista();
      }, 120);
    });

    selCampoFiltro.addEventListener("change", () => {
      campoFiltro = selCampoFiltro.value as CampoComparavel | "";
      if (campoFiltro && statusFiltro !== "divergente") {
        statusFiltro = "divergente";
        renderizarResultado();
        return;
      }
      paginaAtual = 1;
      renderizarLista();
    });

    renderizarLista();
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
