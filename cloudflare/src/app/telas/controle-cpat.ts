// Controle dos inventários da CPAT: situação do inventário anual dos postos, da SERE e dos
// escritórios regionais, o histórico de alterações das planilhas dos postos e a Conciliação
// Contábil, a partir do .json que o favorito "Ler controle da CPAT" baixa do SharePoint.
// Fica só neste navegador (IndexedDB), como a lista do acervo.
import {
  alteracoesDoControle,
  anoAtual,
  chaveNomePosto,
  colunasAno,
  contarSituacoes,
  lerControle,
  limparSituacao,
  linkAlteracao,
  linkSeguro,
  postosDoControle,
  resumoAlteracoes,
  tomSituacao,
  type Alteracao,
  type ControleCpat,
  type TabelaSharePoint,
} from "../../nucleo/controle-cpat.js";
import { chavePosto } from "../../nucleo/lista-acervo.js";
import { semAcento } from "../../nucleo/normalizacao.js";
import { gravarLocal, lerLocal } from "../armazem-local.js";
import { CONFIG_CONTROLE_PADRAO, enderecoFavoritoControle } from "../coleta-controle.js";
import { cabecalhoPagina, caixaErro, el, envolverTabela, formatarNumero, limparElemento } from "../dom.js";
import { exportarXlsx } from "../exportacao-navegador.js";
import { linkAcervo } from "../rotas.js";
import type { ContextoApp } from "./comum.js";
import { CHAVE_LISTA, avisoLocal, caixaFavorito, dataCurta, dataHora, diasDesde, trilha, type ListaSalva } from "./postos-comum.js";

export const CHAVE_CONTROLE = "controle-cpat-v1";

export type AbaControle = "exterior" | "sere" | "regionais" | "historico" | "conciliacao";
export const ABAS_CONTROLE: Array<[AbaControle, string]> = [
  ["exterior", "Inventário Exterior"],
  ["sere", "Inventário SERE"],
  ["regionais", "Escritórios regionais"],
  ["historico", "Histórico de alterações"],
  ["conciliacao", "Conciliação contábil"],
];

export async function lerControleSalvo(): Promise<ControleCpat | null> {
  return lerLocal<ControleCpat>(CHAVE_CONTROLE).catch(() => null);
}

const CLASSE_TOM: Record<string, string> = {
  ok: "situacao-boa",
  pendente: "situacao-critica",
  parcial: "situacao-regular",
  fora: "situacao-outra",
  vazio: "situacao-outra",
};

export function etiquetaInventario(s: string): HTMLElement {
  return el("span", { classe: `etiqueta-situacao ${CLASSE_TOM[tomSituacao(s)]}`, texto: s || "Sem informação" });
}

function linkAba(aba: AbaControle, extra = ""): string {
  return `#/cpat/controle?aba=${aba}${extra}`;
}

export async function renderizarControle(container: HTMLElement, ctx: ContextoApp, aba: AbaControle = "exterior", desde = ""): Promise<void> {
  const input = el("input", { attrs: { type: "file", accept: ".json,application/json", hidden: "hidden" } }) as HTMLInputElement;
  const btnCarregar = el("button", { classe: "secundario", texto: "Carregar controle (.json)", attrs: { type: "button" } });
  btnCarregar.addEventListener("click", () => input.click());
  const mensagens = el("div", { attrs: { "aria-live": "polite" } });
  const corpo = el("div");
  container.append(
    trilha([["Início", "#/"], ["CPAT", "#/cpat"], ["Controle dos inventários", null]]),
    cabecalhoPagina("Controle dos inventários", {
      subtitulo: "Situação do inventário anual e histórico de alterações das planilhas, lidos do SharePoint da CPAT",
      acoes: [btnCarregar],
    }),
    el(
      "nav",
      { classe: "postos-abas", attrs: { "aria-label": "Partes do controle" } },
      ...ABAS_CONTROLE.map(([id, rotulo]) => {
        const a = el("a", { classe: `postos-aba${id === aba ? " ativo" : ""}`, texto: rotulo, attrs: { href: linkAba(id) } });
        if (id === aba) a.setAttribute("aria-current", "page");
        return a;
      }),
    ),
    avisoLocal(),
    caixaFavorito({
      id: "controle",
      rotulo: "Ler controle da CPAT",
      href: enderecoFavoritoControle(),
      usar:
        `Abra o site da CPAT no SharePoint, já conectado, e clique no favorito. Ele lê as listas "${CONFIG_CONTROLE_PADRAO.postos}", ` +
        `"${CONFIG_CONTROLE_PADRAO.sere}", "${CONFIG_CONTROLE_PADRAO.historico}" e as outras de controle, e baixa um arquivo .json pequeno. ` +
        "Só lê: nada muda no SharePoint, e nenhuma planilha é baixada.",
      pronto: "Abra o site da CPAT no SharePoint, clique no favorito e carregue o .json aqui.",
    }),
    mensagens,
    corpo,
    input,
  );

  const abrir = async (arquivo: File | undefined) => {
    if (!arquivo) return;
    limparElemento(mensagens);
    try {
      const c = lerControle(await arquivo.text());
      if (!(await gravarLocal(CHAVE_CONTROLE, c))) throw new Error("Não foi possível guardar o controle neste navegador.");
      ctx.irPara(location.hash);
    } catch (erro) {
      mensagens.appendChild(caixaErro(erro instanceof Error ? erro.message : "Não foi possível abrir o arquivo."));
    }
  };
  input.addEventListener("change", () => void abrir(input.files?.[0]));

  const [controle, lista] = await Promise.all([lerControleSalvo(), lerLocal<ListaSalva>(CHAVE_LISTA).catch(() => null)]);
  if (!controle) {
    corpo.appendChild(zonaSoltar(input, abrir));
    return;
  }
  corpo.appendChild(
    el(
      "p",
      { classe: "suave" },
      "Lido do SharePoint em ",
      el("strong", { texto: dataHora(controle.geradoEm) }),
      ` (${diasDesde(controle.geradoEm)}).`,
      controle.faltando.length ? ` Não encontradas: ${controle.faltando.join("; ")}.` : "",
    ),
  );
  if (aba === "exterior") corpo.appendChild(abaExterior(controle, lista));
  else if (aba === "sere") corpo.appendChild(abaTabela(controle.sere, "Inventário SERE", ["Title", "Prédio", "Andar", "Unidade"], "inventario-sere"));
  else if (aba === "regionais") corpo.appendChild(abaTabela(controle.regionais, "Escritórios regionais", ["Title"], "inventario-escritorios"));
  else if (aba === "historico") corpo.appendChild(abaHistorico(controle, lista, desde));
  else corpo.appendChild(abaConciliacao(controle));
}

function zonaSoltar(input: HTMLInputElement, abrir: (f: File | undefined) => Promise<void>): HTMLElement {
  const zona = el(
    "div",
    { classe: "zona-soltar", attrs: { tabindex: "0", role: "button", "aria-label": "Carregar o controle da CPAT (.json)" } },
    el("p", { texto: "Arraste aqui o arquivo controle-cpat-….json, ou clique para escolher no computador." }),
    el("span", { classe: "botao secundario compacto", texto: "Selecionar arquivo" }),
  );
  zona.addEventListener("click", () => input.click());
  zona.addEventListener("keydown", (e) => {
    if (e.key === "Enter" || e.key === " ") {
      e.preventDefault();
      input.click();
    }
  });
  zona.addEventListener("dragover", (e) => {
    e.preventDefault();
    zona.classList.add("arrastando");
  });
  zona.addEventListener("dragleave", () => zona.classList.remove("arrastando"));
  zona.addEventListener("drop", (e) => {
    e.preventDefault();
    zona.classList.remove("arrastando");
    void abrir(e.dataTransfer?.files?.[0]);
  });
  return el("section", { classe: "painel" }, el("h2", { texto: "Carregar o controle da CPAT" }), zona);
}

/** Botões de situação que também filtram a tabela. */
function chipsSituacao(valores: string[], ativo: string, aoEscolher: (s: string) => void): HTMLElement {
  const todos = el("button", { classe: `chip-fonte${ativo === "" ? " ativo" : ""}`, attrs: { type: "button" } }, el("span", { texto: "Todos" }), el("span", { classe: "chip-contagem", texto: formatarNumero(valores.length) }));
  todos.addEventListener("click", () => aoEscolher(""));
  const chips = contarSituacoes(valores).map(([s, n]) => {
    const b = el("button", { classe: `chip-fonte${ativo === s ? " ativo" : ""}`, attrs: { type: "button", "aria-pressed": String(ativo === s) } }, etiquetaInventario(s === "Sem informação" ? "" : s), el("span", { classe: "chip-contagem", texto: formatarNumero(n) }));
    b.addEventListener("click", () => aoEscolher(ativo === s ? "" : s));
    return b;
  });
  return el("div", { classe: "faixa-fontes", attrs: { role: "group", "aria-label": "Filtrar por situação" } }, todos, ...chips);
}

function abaExterior(c: ControleCpat, lista: ListaSalva | null): HTMLElement {
  const postos = postosDoControle(c);
  const anos = colunasAno(c.postos);
  let ano = anoAtual(c.postos) ?? anos[0] ?? "";
  let situacao = "";
  let busca = "";
  let soAlterados = false;
  const alteracoes = alteracoesDoControle(c);
  const desde30 = new Date(Date.now() - 30 * 86_400_000).toISOString();
  const recentes = resumoAlteracoes(alteracoes, desde30);
  const todas = resumoAlteracoes(alteracoes);
  const acervo = new Map((lista?.lista.postos ?? []).map((p) => [chaveNomePosto(p.nome), p.itens]));
  // O link para a Lista do acervo usa o nome da pasta consolidada ("Abidja (E)" ou "Abidjã (E)").
  const nomeNaLista = new Map((lista?.lista.postos ?? []).map((p) => [chaveNomePosto(p.nome), p.nome]));
  const consolidadoEm = lista?.geradoEm ?? "";

  const sec = el("section", {});
  const desenhar = () => {
    limparElemento(sec);
    if (postos.length === 0) {
      sec.appendChild(el("p", { classe: "aviso", texto: `A lista "${CONFIG_CONTROLE_PADRAO.postos}" não veio no arquivo.` }));
      return;
    }
    const selAno = el("select", { attrs: { "aria-label": "Ano do inventário" } }, ...anos.map((a) => el("option", { texto: a, attrs: { value: a } }))) as HTMLSelectElement;
    selAno.value = ano;
    selAno.addEventListener("change", () => {
      ano = selAno.value;
      situacao = "";
      desenhar();
    });
    const campo = el("input", { attrs: { type: "search", placeholder: "Posto, país ou continente", value: busca, "aria-label": "Procurar posto" } }) as HTMLInputElement;
    campo.addEventListener("input", () => {
      busca = campo.value;
      desenharTabela();
    });
    const caixaAlterados = el("input", { attrs: { type: "checkbox" } }) as HTMLInputElement;
    caixaAlterados.checked = soAlterados;
    caixaAlterados.disabled = !consolidadoEm;
    caixaAlterados.addEventListener("change", () => {
      soAlterados = caixaAlterados.checked;
      desenharTabela();
    });
    const alteradosDepois = consolidadoEm ? postos.filter((p) => (todas.get(chaveNomePosto(p.posto))?.ultima ?? "") > consolidadoEm).length : 0;
    const area = el("div");
    sec.append(
      el(
        "div",
        { classe: "barra-filtros" },
        el("label", {}, "Inventário de ", selAno),
        el("label", {}, "Procurar ", campo),
        el(
          "label",
          { attrs: { title: consolidadoEm ? "" : "Consolide as planilhas dos postos para comparar" } },
          caixaAlterados,
          consolidadoEm
            ? ` Só os ${formatarNumero(alteradosDepois)} com planilha gravada depois da consolidação de ${dataCurta(consolidadoEm)}`
            : " Só os alterados depois da consolidação (consolide antes)",
        ),
      ),
      chipsSituacao(
        postos.map((p) => p.anos[ano] ?? ""),
        situacao,
        (s) => {
          situacao = s;
          desenhar();
        },
      ),
      area,
    );
    const filtrados = () => {
      const q = semAcento(busca);
      return postos.filter((p) => {
        const s = p.anos[ano] ?? "";
        if (situacao && (s || "Sem informação") !== situacao) return false;
        if (q && !semAcento(`${p.posto} ${p.nome} ${p.pais} ${p.continente}`).includes(q)) return false;
        if (soAlterados && !((todas.get(chaveNomePosto(p.posto))?.ultima ?? "") > consolidadoEm)) return false;
        return true;
      });
    };
    const anteriores = anos.filter((a) => a < ano).slice(0, 2);
    const desenharTabela = () => {
      limparElemento(area);
      const lst = filtrados();
      const exportar = el("button", { classe: "secundario compacto", texto: "Baixar Excel", attrs: { type: "button" } });
      exportar.addEventListener("click", () =>
        void exportarXlsx(
          `inventario-exterior-${ano}.xlsx`,
          ["Posto", "Nome", "País", "Continente", ...anos, "Siafizado", "Última gravação da planilha", "Gravações em 30 dias", "Itens de acervo na consolidação"],
          lst.map((p) => {
            const k = chaveNomePosto(p.posto);
            return [p.posto, p.nome, p.pais, p.continente, ...anos.map((a) => p.anos[a] ?? ""), p.siafizado ? "Sim" : "Não", todas.get(k)?.ultima.slice(0, 10) ?? "", recentes.get(k)?.vezes ?? 0, acervo.get(k) ?? ""];
          }),
        ),
      );
      area.append(
        el("div", { classe: "fotos-toolbar" }, el("p", { classe: "suave", texto: `${formatarNumero(lst.length)} de ${formatarNumero(postos.length)} postos` }), exportar),
        envolverTabela(
          el(
            "table",
            { classe: "tabela fotos-tabela" },
            el(
              "thead",
              {},
              el(
                "tr",
                {},
                ...["Posto", "País", `Inventário ${ano}`, ...anteriores.map((a) => a), "Última gravação da planilha", "Em 30 dias", "Acervo (CGPH)", "Alerta"].map((t) => el("th", { texto: t, attrs: { scope: "col" } })),
              ),
            ),
            el(
              "tbody",
              {},
              ...lst.map((p) => {
                const k = chaveNomePosto(p.posto);
                const ult = todas.get(k);
                const rec = recentes.get(k);
                const s = p.anos[ano] ?? "";
                const alertas: string[] = [];
                if (consolidadoEm && ult && ult.ultima > consolidadoEm) alertas.push("Planilha gravada depois da consolidação");
                if (tomSituacao(s) === "pendente" && ult && ult.ultima.slice(0, 4) >= ano) alertas.push(`Consta "${s}", mas a planilha foi gravada em ${dataCurta(ult.ultima)}`);
                if (!p.siafizado) alertas.push("Não siafizado");
                const itens = acervo.get(k) ?? acervo.get(chavePosto(p.posto));
                return el(
                  "tr",
                  {},
                  el("td", {}, el("a", { texto: p.posto, attrs: { href: linkAcervo({ posto: nomeNaLista.get(k) ?? p.posto }), title: p.nome } }), el("div", { classe: "fotos-sub", texto: p.continente })),
                  el("td", { texto: p.pais }),
                  el("td", {}, etiquetaInventario(s)),
                  ...anteriores.map((a) => el("td", {}, etiquetaInventario(p.anos[a] ?? ""))),
                  el("td", { classe: "cel-data" }, ult ? el("a", { texto: dataCurta(ult.ultima), attrs: { href: linkAba("historico", `&posto=${encodeURIComponent(p.posto)}`), title: diasDesde(ult.ultima) } }) : el("span", { classe: "suave", texto: "—" })),
                  el("td", { classe: "num", texto: rec?.vezes ? formatarNumero(rec.vezes) : "" }),
                  el("td", { classe: "num", texto: itens === undefined ? "" : formatarNumero(itens) }),
                  el("td", { classe: "fotos-sub", texto: alertas.join(" · ") }),
                );
              }),
            ),
          ),
        ),
      );
    };
    desenharTabela();
  };
  desenhar();
  return sec;
}

/** SERE e escritórios regionais: a mesma tabela com as colunas de identificação e os anos. */
function abaTabela(t: TabelaSharePoint | null, titulo: string, identificacao: string[], arquivo: string): HTMLElement {
  const sec = el("section", {});
  if (!t || t.linhas.length === 0) {
    sec.appendChild(el("p", { classe: "aviso", texto: `A lista de ${titulo} não veio no arquivo.` }));
    return sec;
  }
  const anos = colunasAno(t);
  const ids = identificacao.filter((c) => t.colunas.includes(c));
  let ano = anoAtual(t) ?? anos[0] ?? "";
  let situacao = "";
  let busca = "";
  const desenhar = () => {
    limparElemento(sec);
    const selAno = el("select", { attrs: { "aria-label": "Ano do inventário" } }, ...anos.map((a) => el("option", { texto: a, attrs: { value: a } }))) as HTMLSelectElement;
    selAno.value = ano;
    selAno.addEventListener("change", () => {
      ano = selAno.value;
      situacao = "";
      desenhar();
    });
    const campo = el("input", { attrs: { type: "search", placeholder: "Procurar", value: busca, "aria-label": "Procurar" } }) as HTMLInputElement;
    const area = el("div");
    campo.addEventListener("input", () => {
      busca = campo.value;
      tabela();
    });
    const tabela = () => {
      limparElemento(area);
      const q = semAcento(busca);
      const lst = t.linhas.filter((l) => {
        const s = limparSituacao(l[ano]);
        if (situacao && (s || "Sem informação") !== situacao) return false;
        return !q || semAcento(ids.map((c) => l[c] ?? "").join(" ")).includes(q);
      });
      const rotulo = (c: string) => (c === "Title" ? "Nome" : c);
      const exportar = el("button", { classe: "secundario compacto", texto: "Baixar Excel", attrs: { type: "button" } });
      exportar.addEventListener("click", () =>
        void exportarXlsx(`${arquivo}-${ano}.xlsx`, [...ids.map(rotulo), ...anos], lst.map((l) => [...ids.map((c) => l[c] ?? ""), ...anos.map((a) => limparSituacao(l[a]))])),
      );
      area.append(
        el("div", { classe: "fotos-toolbar" }, el("p", { classe: "suave", texto: `${formatarNumero(lst.length)} de ${formatarNumero(t.linhas.length)}` }), exportar),
        envolverTabela(
          el(
            "table",
            { classe: "tabela fotos-tabela" },
            el("thead", {}, el("tr", {}, ...[...ids.map(rotulo), ...anos].map((c) => el("th", { texto: c, attrs: { scope: "col" } })))),
            el(
              "tbody",
              {},
              ...lst.map((l) => el("tr", {}, ...ids.map((c) => el("td", { texto: l[c] ?? "" })), ...anos.map((a) => el("td", {}, etiquetaInventario(limparSituacao(l[a])))))),
            ),
          ),
        ),
      );
    };
    sec.append(
      el("div", { classe: "barra-filtros" }, el("label", {}, "Inventário de ", selAno), el("label", {}, "Procurar ", campo)),
      chipsSituacao(
        t.linhas.map((l) => limparSituacao(l[ano])),
        situacao,
        (s) => {
          situacao = s;
          desenhar();
        },
      ),
      area,
    );
    tabela();
  };
  desenhar();
  return sec;
}

const PERIODOS: Array<[string, string]> = [
  ["7", "Últimos 7 dias"],
  ["30", "Últimos 30 dias"],
  ["90", "Últimos 90 dias"],
  ["consolidacao", "Desde a última consolidação"],
  ["tudo", "Todo o histórico"],
];

function abaHistorico(c: ControleCpat, lista: ListaSalva | null, desdeInicial: string): HTMLElement {
  const todas = alteracoesDoControle(c);
  const nomeNaLista = new Map((lista?.lista.postos ?? []).map((p) => [chaveNomePosto(p.nome), p.nome]));
  const params = new URLSearchParams(location.hash.split("?")[1] ?? "");
  let periodo = PERIODOS.some(([p]) => p === desdeInicial) ? desdeInicial : "30";
  if (periodo === "consolidacao" && !lista) periodo = "30";
  let busca = params.get("posto") ?? "";
  let comCopias = false;
  const sec = el("section", {});
  const inicio = () => {
    if (periodo === "tudo") return "";
    if (periodo === "consolidacao") return lista?.geradoEm ?? "";
    return new Date(Date.now() - Number(periodo) * 86_400_000).toISOString();
  };
  const desenhar = () => {
    limparElemento(sec);
    const sel = el(
      "select",
      { attrs: { "aria-label": "Período" } },
      ...PERIODOS.filter(([p]) => p !== "consolidacao" || lista).map(([p, t]) =>
        el("option", { texto: p === "consolidacao" && lista ? `${t} (${dataCurta(lista.geradoEm)})` : t, attrs: { value: p } }),
      ),
    ) as HTMLSelectElement;
    sel.value = periodo;
    sel.addEventListener("change", () => {
      periodo = sel.value;
      desenhar();
    });
    const campo = el("input", { attrs: { type: "search", placeholder: "Posto ou arquivo", value: busca, "aria-label": "Procurar posto ou arquivo" } }) as HTMLInputElement;
    const caixa = el("input", { attrs: { type: "checkbox" } }) as HTMLInputElement;
    caixa.checked = comCopias;
    const area = el("div");
    sec.append(
      el(
        "div",
        { classe: "barra-filtros" },
        el("label", {}, "Período ", sel),
        el("label", {}, "Procurar ", campo),
        el("label", { attrs: { title: 'Cópias guardadas na subpasta "Histórico" de cada posto' } }, caixa, " Mostrar cópias da pasta Histórico"),
      ),
      area,
    );
    const tabela = () => {
      limparElemento(area);
      const d = inicio();
      const q = semAcento(busca);
      const lst = todas.filter((a) => (!d || a.data > d) && (comCopias || !a.copiaHistorico) && (!q || semAcento(`${a.posto} ${a.arquivo}`).includes(q)));
      const porPosto = resumoAlteracoes(lst);
      const mostrar = lst.slice(0, 500);
      const exportar = el("button", { classe: "secundario compacto", texto: "Baixar Excel", attrs: { type: "button" } });
      exportar.addEventListener("click", () =>
        void exportarXlsx(
          "historico-alteracoes.xlsx",
          ["Data", "Posto", "Arquivo", "Versão", "Caminho"],
          lst.map((a) => [a.data.slice(0, 16).replace("T", " "), a.posto, a.arquivo, a.versao, a.caminho]),
        ),
      );
      area.append(
        el(
          "div",
          { classe: "fotos-toolbar" },
          el("p", {}, el("strong", { texto: formatarNumero(porPosto.size) }), ` postos gravaram planilhas · ${formatarNumero(lst.length)} gravações`, lst.length > mostrar.length ? ` (mostrando as ${mostrar.length} mais recentes)` : ""),
          exportar,
        ),
        envolverTabela(
          el(
            "table",
            { classe: "tabela fotos-tabela" },
            el("thead", {}, el("tr", {}, ...["Data", "Posto", "Arquivo", "Versão"].map((t) => el("th", { texto: t, attrs: { scope: "col" } })))),
            el("tbody", {}, ...mostrar.map((a) => linhaAlteracao(c, a, nomeNaLista))),
          ),
        ),
      );
    };
    campo.addEventListener("input", () => {
      busca = campo.value;
      tabela();
    });
    caixa.addEventListener("change", () => {
      comCopias = caixa.checked;
      tabela();
    });
    tabela();
  };
  desenhar();
  return sec;
}

function linhaAlteracao(c: ControleCpat, a: Alteracao, nomeNaLista: Map<string, string>): HTMLElement {
  const link = linkAlteracao(c.site, a);
  return el(
    "tr",
    {},
    el("td", { classe: "cel-data", texto: dataHora(a.data), attrs: { title: diasDesde(a.data) } }),
    el("td", {}, el("a", { texto: a.posto, attrs: { href: linkAcervo({ posto: nomeNaLista.get(chaveNomePosto(a.posto)) ?? a.posto }) } })),
    el(
      "td",
      {},
      link ? el("a", { texto: a.arquivo, attrs: { href: link, target: "_blank", rel: "noopener" } }) : a.arquivo,
      a.copiaHistorico ? el("span", { classe: "fotos-sub", texto: " · cópia na pasta Histórico" }) : "",
    ),
    el("td", { classe: "num", texto: a.versao }),
  );
}

function abaConciliacao(c: ControleCpat): HTMLElement {
  const arquivos = [...(c.conciliacao ?? [])].sort((a, b) => b.modificado.localeCompare(a.modificado));
  if (arquivos.length === 0) return el("p", { classe: "aviso", texto: `A biblioteca "${CONFIG_CONTROLE_PADRAO.conciliacao}" não veio no arquivo, ou está vazia.` });
  return el(
    "section",
    {},
    el("p", { classe: "suave", texto: `${formatarNumero(arquivos.length)} planilhas de conciliação, da mais recente para a mais antiga.` }),
    envolverTabela(
      el(
        "table",
        { classe: "tabela fotos-tabela" },
        el("thead", {}, el("tr", {}, ...["Arquivo", "Modificado em"].map((t) => el("th", { texto: t, attrs: { scope: "col" } })))),
        el(
          "tbody",
          {},
          ...arquivos.map((a) =>
            el(
              "tr",
              {},
              el("td", {}, linkSeguro(a.link) ? el("a", { texto: a.arquivo, attrs: { href: linkSeguro(a.link), target: "_blank", rel: "noopener" } }) : a.arquivo),
              el("td", { classe: "cel-data", texto: dataHora(a.modificado) }),
            ),
          ),
        ),
      ),
    ),
  );
}
