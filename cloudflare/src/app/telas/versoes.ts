// Versões salvas: cada consolidação do acervo ou lista de fotos do AHAR que o usuário guardou
// neste navegador. Dá para abrir uma versão antiga (ela volta a ser a atual) ou comparar duas.
import { ROTULO_SITUACAO_FOTOS, type SituacaoFotos } from "../../nucleo/fotos-ahar.js";
import { compararFotos, compararListas, mostrarValor } from "../../nucleo/versoes-acervo.js";
import { gravarLocal, lerLocal } from "../armazem-local.js";
import { cabecalhoPagina, el, envolverTabela, formatarNumero, limparElemento } from "../dom.js";
import { linkAcervo } from "../rotas.js";
import { apagarVersao, lerVersao, listarVersoes, renomearVersao, salvarVersao, versaoSalva, type MetaVersao, type TipoVersao } from "../versoes.js";
import type { ContextoApp } from "./comum.js";
import {
  CHAVE_CONSOLIDAR,
  CHAVE_FOTOS,
  CHAVE_LISTA,
  CHAVE_LISTA_ANTERIOR,
  abasPostos,
  avisoLocal,
  dataHora,
  gravar,
  lerSalvo,
  type ConsolidacaoSalva,
  type FotosSalvas,
  type ListaSalva,
} from "./postos-comum.js";

interface DadosAcervo {
  lista: ListaSalva;
  consolidacao: ConsolidacaoSalva | null;
}

function resumoAcervo(s: ListaSalva): string {
  const com = s.lista.postos.filter((p) => p.itens > 0).length;
  return `${formatarNumero(s.lista.itens.length || s.lista.itensOmitidos)} itens · ${com} postos com acervo · ${s.soAtivos ? "só ativos" : "ativos e baixados"}`;
}

function resumoFotos(s: FotosSalvas): string {
  const enviou = s.resultado.postos.filter((p) => p.situacao === "enviou").length;
  return `${enviou} de ${s.resultado.postos.length} postos enviaram · fotos desde ${s.desde.split("-").reverse().join("/")}`;
}

function botaoSalvar(tipo: TipoVersao, geradoEm: string, salvar: () => Promise<MetaVersao | null>): HTMLElement {
  const b = el("button", { classe: "secundario compacto", texto: "Salvar esta versão", attrs: { type: "button", title: "Guarda esta versão neste navegador, para abrir ou comparar depois" } }) as HTMLButtonElement;
  const marcarSalva = () => {
    b.textContent = "Versão salva ✓";
    b.disabled = true;
  };
  void versaoSalva(tipo, geradoEm).then((v) => v && marcarSalva());
  b.addEventListener("click", async () => {
    b.disabled = true;
    b.textContent = "Salvando…";
    const v = await salvar();
    if (v) marcarSalva();
    else {
      b.disabled = false;
      b.textContent = "Não foi possível salvar (sem espaço no navegador?)";
    }
  });
  return b;
}

export function botaoSalvarAcervo(salvo: ListaSalva): HTMLElement {
  return botaoSalvar("acervo", salvo.geradoEm, async () => {
    const c = lerSalvo<ConsolidacaoSalva>(CHAVE_CONSOLIDAR);
    const dados: DadosAcervo = { lista: salvo, consolidacao: c?.geradoEm === salvo.geradoEm ? c : null };
    return salvarVersao(
      { tipo: "acervo", nome: `Consolidação de ${dataHora(salvo.geradoEm)}`, geradoEm: salvo.geradoEm, arquivo: salvo.arquivo, resumo: resumoAcervo(salvo) },
      dados,
    );
  });
}

export function botaoSalvarFotos(salvo: FotosSalvas): HTMLElement {
  return botaoSalvar("fotos", salvo.carregadoEm, () =>
    salvarVersao({ tipo: "fotos", nome: `Fotos de ${dataHora(salvo.carregadoEm)}`, geradoEm: salvo.carregadoEm, arquivo: salvo.arquivo, resumo: resumoFotos(salvo) }, salvo),
  );
}

const ATUAL = "atual";
const ANTERIOR = "anterior";

/** Comparação completa da consolidação atual com a anterior (o botão Comparar da faixa). */
export async function renderizarMudancasAcervo(container: HTMLElement, _ctx: ContextoApp, posto?: string): Promise<void> {
  container.append(
    abasPostos("versoes"),
    cabecalhoPagina(posto ? `O que mudou em ${posto}` : "O que mudou no acervo", {
      subtitulo: "Consolidação atual comparada com a anterior, item a item",
    }),
  );
  const destino = el("div", {});
  container.append(destino, el("p", {}, el("a", { texto: "Comparar outras versões salvas", attrs: { href: "#/postos/versoes" } })));
  const anterior = await lerLocal<ListaSalva>(CHAVE_LISTA_ANTERIOR);
  if (!anterior) {
    destino.appendChild(
      el("p", { classe: "aviso", texto: "Ainda não há consolidação anterior: a comparação aparece a partir da próxima vez que você consolidar." }),
    );
    return;
  }
  await compararAcervo(destino, ANTERIOR, ATUAL, posto);
}

export async function renderizarVersoes(container: HTMLElement, ctx: ContextoApp): Promise<void> {
  const corpo = el("div");
  container.append(
    cabecalhoPagina("Versões salvas", { subtitulo: "Cada envio que você guardou: abra uma versão antiga ou compare duas para ver o que mudou" }),
    abasPostos("versoes"),
    avisoLocal(),
    corpo,
  );
  const [acervo, fotos, listaAtual] = await Promise.all([listarVersoes("acervo"), listarVersoes("fotos"), lerLocal<ListaSalva>(CHAVE_LISTA)]);
  if (!corpo.isConnected) return;
  const fotosAtual = lerSalvo<FotosSalvas>(CHAVE_FOTOS);
  corpo.append(
    secao(ctx, "acervo", "Lista do acervo (consolidações)", acervo, listaAtual ? { geradoEm: listaAtual.geradoEm, botao: botaoSalvarAcervo(listaAtual) } : null),
    secao(ctx, "fotos", "Fotos do AHAR", fotos, fotosAtual ? { geradoEm: fotosAtual.carregadoEm, botao: botaoSalvarFotos(fotosAtual) } : null),
  );
}

function secao(ctx: ContextoApp, tipo: TipoVersao, titulo: string, versoes: MetaVersao[], atual: { geradoEm: string; botao: HTMLElement } | null): HTMLElement {
  const sec = el("section", { classe: "painel" });
  const resultado = el("div");
  sec.append(el("div", { classe: "fotos-toolbar" }, el("h2", { texto: titulo }), atual ? atual.botao : el("span", { classe: "suave", texto: "Nenhuma versão atual carregada" })));
  if (versoes.length === 0) {
    sec.appendChild(
      el("p", {
        classe: "suave",
        texto:
          tipo === "acervo"
            ? "Nenhuma versão salva ainda. Depois de consolidar, clique em Salvar esta versão (aqui, no Painel ou na Lista do acervo)."
            : "Nenhuma versão salva ainda. Depois de carregar o .csv das fotos, clique em Salvar esta versão.",
      }),
    );
    return sec;
  }

  const linhas = versoes.map((v) => {
    const nome = el("input", { classe: "versao-nome", attrs: { type: "text", value: v.nome, "aria-label": "Nome da versão" } }) as HTMLInputElement;
    nome.addEventListener("change", () => void renomearVersao(v.id, nome.value.trim() || v.nome));
    const abrir = el("button", { classe: "secundario compacto", texto: atual?.geradoEm === v.geradoEm ? "É a atual" : "Abrir", attrs: { type: "button", title: "Torna esta versão a atual no Painel e na lista" } }) as HTMLButtonElement;
    abrir.disabled = atual?.geradoEm === v.geradoEm;
    abrir.addEventListener("click", async () => {
      abrir.disabled = true;
      if (tipo === "acervo") {
        const d = await lerVersao<DadosAcervo>(v.id);
        if (!d) return;
        await gravarLocal(CHAVE_LISTA, d.lista);
        if (d.consolidacao) gravar(CHAVE_CONSOLIDAR, d.consolidacao);
        ctx.irPara("#/postos/painel");
      } else {
        const d = await lerVersao<FotosSalvas>(v.id);
        if (!d) return;
        gravar(CHAVE_FOTOS, d);
        ctx.irPara("#/postos/fotos");
      }
    });
    const apagar = el("button", { classe: "secundario compacto", texto: "Apagar", attrs: { type: "button" } }) as HTMLButtonElement;
    apagar.addEventListener("click", async () => {
      if (apagar.dataset.confirmar !== "1") {
        apagar.dataset.confirmar = "1";
        apagar.textContent = "Clique de novo para apagar";
        setTimeout(() => {
          apagar.dataset.confirmar = "";
          apagar.textContent = "Apagar";
        }, 4000);
        return;
      }
      await apagarVersao(v.id);
      ctx.irPara("#/postos/versoes");
      window.dispatchEvent(new HashChangeEvent("hashchange"));
    });
    return el(
      "tr",
      {},
      el("td", {}, nome, el("div", { classe: "fotos-sub", texto: `salva em ${dataHora(v.salvoEm)}` })),
      el("td", { classe: "cel-data", texto: dataHora(v.geradoEm) }),
      el("td", { texto: v.arquivo }),
      el("td", { classe: "suave", texto: v.resumo }),
      el("td", {}, el("div", { classe: "acoes" }, abrir, apagar)),
    );
  });
  sec.appendChild(
    el(
      "div",
      { classe: "tabela-env" },
      el(
        "table",
        { classe: "tabela fotos-tabela" },
        el(
          "thead",
          {},
          el(
            "tr",
            {},
            ...["Versão", tipo === "acervo" ? "Consolidada em" : "Carregada em", "Arquivo", "Resumo", ""].map((t) => el("th", { texto: t, attrs: { scope: "col" } })),
          ),
        ),
        el("tbody", {}, ...linhas),
      ),
    ),
  );

  // Comparar duas versões (ou uma versão com a atual)
  const opcoes = (sel: HTMLSelectElement, padrao: string) => {
    if (atual && !versoes.some((v) => v.geradoEm === atual.geradoEm)) sel.appendChild(el("option", { texto: `Atual (${dataHora(atual.geradoEm)})`, attrs: { value: ATUAL } }));
    for (const v of versoes) sel.appendChild(el("option", { texto: v.nome, attrs: { value: v.id } }));
    sel.value = padrao;
  };
  const antes = el("select", { attrs: { "aria-label": "Versão anterior" } }) as HTMLSelectElement;
  const depois = el("select", { attrs: { "aria-label": "Versão nova" } }) as HTMLSelectElement;
  const naoSalvaAtual = atual && !versoes.some((v) => v.geradoEm === atual.geradoEm);
  opcoes(antes, naoSalvaAtual ? versoes[0]!.id : (versoes[1]?.id ?? versoes[0]!.id));
  opcoes(depois, naoSalvaAtual ? ATUAL : versoes[0]!.id);
  const comparar = el("button", { texto: "Comparar", attrs: { type: "button" } }) as HTMLButtonElement;
  comparar.disabled = antes.options.length < 2;
  comparar.addEventListener("click", async () => {
    comparar.disabled = true;
    limparElemento(resultado);
    resultado.appendChild(el("p", { classe: "suave", texto: "Comparando…" }));
    try {
      if (tipo === "acervo") await compararAcervo(resultado, antes.value, depois.value);
      else await compararListasFotos(resultado, antes.value, depois.value);
    } finally {
      comparar.disabled = false;
    }
  });
  sec.append(
    el("div", { classe: "fotos-toolbar" }, el("strong", { texto: "Comparar:" }), antes, el("span", { texto: "com" }), depois, comparar),
    resultado,
  );
  return sec;
}

async function carregarLista(id: string): Promise<ListaSalva | null> {
  if (id === ATUAL) return lerLocal<ListaSalva>(CHAVE_LISTA);
  if (id === ANTERIOR) return lerLocal<ListaSalva>(CHAVE_LISTA_ANTERIOR);
  return (await lerVersao<DadosAcervo>(id))?.lista ?? null;
}

async function compararAcervo(destino: HTMLElement, idAntes: string, idDepois: string, posto?: string): Promise<void> {
  const [a, d] = await Promise.all([carregarLista(idAntes), carregarLista(idDepois)]);
  limparElemento(destino);
  if (!a || !d) {
    destino.appendChild(el("p", { classe: "aviso", texto: "Não foi possível abrir uma das versões." }));
    return;
  }
  const todos = compararListas(a.lista, d.lista, 5000);
  const doPosto = <T extends { posto: string }>(l: T[]) => (posto ? l.filter((e) => e.posto === posto) : l);
  const pp = posto ? todos.postos.find((p) => p.nome === posto) : undefined;
  const c = posto
    ? {
        ...todos,
        totalAntes: pp?.antes ?? 0,
        totalDepois: pp?.depois ?? 0,
        novos: pp?.novos ?? 0,
        sairam: pp?.sairam ?? 0,
        modificados: pp?.modificados ?? 0,
        postos: pp ? [pp] : [],
        exemplosNovos: doPosto(todos.exemplosNovos),
        exemplosSairam: doPosto(todos.exemplosSairam),
        exemplosModificados: doPosto(todos.exemplosModificados),
      }
    : todos;
  const kpi = (r: string, v: string, classe = "") => el("div", { classe: "fotos-kpi-btn" }, el("div", { classe: "kpi-rotulo", texto: r }), el("div", { classe: `kpi-valor ${classe}`, texto: v }));
  const sinal = (n: number) => (n > 0 ? `+${formatarNumero(n)}` : formatarNumero(n));
  const exemplos = (titulo: string, lst: typeof c.exemplosNovos, total: number) =>
    lst.length
      ? el(
          "details",
          { classe: "acervo-campos" },
          el("summary", { texto: `${titulo} (${formatarNumero(total)}${total > lst.length ? `, mostrando ${lst.length}` : ""})` }),
          el("ul", { classe: "depto-lista" }, ...lst.map((e) => el("li", { texto: `${e.posto} · ${e.numero || "sem número"} · ${e.descricao || "sem descrição"}` }))),
        )
      : null;
  destino.append(
    el(
      "p",
      { classe: "suave", texto: `Itens reconhecidos ${c.chave === "numero" ? "pelo número de patrimônio" : "pela descrição (não há coluna de número nas duas versões)"}, dentro de cada posto.` },
    ),
    el(
      "div",
      { classe: "fotos-kpis" },
      kpi("Antes", formatarNumero(c.totalAntes)),
      kpi("Depois", formatarNumero(c.totalDepois)),
      kpi("Itens novos", sinal(c.novos), c.novos ? "num-mais" : ""),
      kpi("Itens que saíram", c.sairam ? `−${formatarNumero(c.sairam)}` : "0", c.sairam ? "num-menos" : ""),
      kpi("Modificados", formatarNumero(c.modificados), c.modificados ? "faixa-mud-alterado" : ""),
    ),
    el("p", { classe: "suave", texto: `Consolidação de ${dataHora(a.geradoEm)} comparada com a de ${dataHora(d.geradoEm)}. Modificados: o mesmo item com algum campo diferente; colunas de cálculo (depreciação, valor atual, meses) não contam.` }),
    c.postos.length === 0
      ? el("p", { texto: "Nenhuma diferença entre as duas versões." })
      : el(
          "div",
          { classe: "tabela-env" },
          el(
            "table",
            { classe: "tabela fotos-tabela" },
            el("thead", {}, el("tr", {}, ...["Posto", "Antes", "Depois", "Novos", "Saíram", "Modificados"].map((t, i) => el("th", { classe: i ? "num" : "", texto: t, attrs: { scope: "col" } })))),
            el(
              "tbody",
              {},
              ...c.postos.map((p) =>
                el(
                  "tr",
                  {},
                  el("td", {}, el("a", { texto: p.nome, attrs: { href: linkAcervo({ posto: p.nome }) } })),
                  el("td", { classe: "num", texto: formatarNumero(p.antes) }),
                  el("td", { classe: "num", texto: formatarNumero(p.depois) }),
                  el("td", { classe: `num${p.novos ? " num-mais" : " suave"}`, texto: p.novos ? `+${formatarNumero(p.novos)}` : "0" }),
                  el("td", { classe: `num${p.sairam ? " num-menos" : " suave"}`, texto: p.sairam ? `−${formatarNumero(p.sairam)}` : "0" }),
                  el("td", { classe: `num${p.modificados ? "" : " suave"}`, texto: formatarNumero(p.modificados) }),
                ),
              ),
            ),
          ),
        ),
    exemplos("Itens novos", c.exemplosNovos, c.novos) ?? "",
    exemplos("Itens que saíram", c.exemplosSairam, c.sairam) ?? "",
    c.exemplosModificados.length
      ? el(
          "details",
          { classe: "acervo-campos", attrs: { open: "" } },
          el("summary", { texto: `Itens modificados (${formatarNumero(c.modificados)}${c.modificados > c.exemplosModificados.length ? `, mostrando ${c.exemplosModificados.length}` : ""})` }),
          envolverTabela(
            el(
              "table",
              { classe: "tabela fotos-tabela" },
              el("thead", {}, el("tr", {}, ...["Posto", "Número", "Descrição", "Campo", "Antes", "Depois"].map((t) => el("th", { texto: t, attrs: { scope: "col" } })))),
              el(
                "tbody",
                {},
                ...c.exemplosModificados.flatMap((e) =>
                  e.mudancas.map((m, i) =>
                    el(
                      "tr",
                      {},
                      el("td", { texto: i ? "" : e.posto }),
                      el("td", { texto: i ? "" : e.numero }),
                      el("td", { texto: i ? "" : e.descricao }),
                      el("td", { texto: m.campo }),
                      el("td", { classe: "num-menos", texto: mostrarValor(m.antes) }),
                      el("td", { classe: "num-mais", texto: mostrarValor(m.depois) }),
                    ),
                  ),
                ),
              ),
            ),
          ),
        )
      : "",
  );
}

async function carregarFotos(id: string): Promise<FotosSalvas | null> {
  return id === ATUAL ? lerSalvo<FotosSalvas>(CHAVE_FOTOS) : lerVersao<FotosSalvas>(id);
}

async function compararListasFotos(destino: HTMLElement, idAntes: string, idDepois: string): Promise<void> {
  const [a, d] = await Promise.all([carregarFotos(idAntes), carregarFotos(idDepois)]);
  limparElemento(destino);
  if (!a || !d) {
    destino.appendChild(el("p", { classe: "aviso", texto: "Não foi possível abrir uma das versões." }));
    return;
  }
  const m = compararFotos(a.resultado, d.resultado);
  const rot = (s: SituacaoFotos | null) => (s ? ROTULO_SITUACAO_FOTOS[s] : "Não estava na lista");
  const passaram = m.filter((x) => x.depois === "enviou").length;
  destino.append(
    el("p", {}, el("strong", { texto: `${m.length} postos mudaram de situação` }), ` · ${passaram} passaram a ter fotos enviadas`),
    m.length
      ? el(
          "div",
          { classe: "tabela-env" },
          el(
            "table",
            { classe: "tabela fotos-tabela" },
            el("thead", {}, el("tr", {}, ...["Posto", "Antes", "Depois"].map((t) => el("th", { texto: t, attrs: { scope: "col" } })))),
            el("tbody", {}, ...m.map((x) => el("tr", {}, el("td", { texto: x.posto }), el("td", { classe: "suave", texto: rot(x.antes) }), el("td", { texto: rot(x.depois) })))),
          ),
        )
      : el("p", { texto: "Nenhuma diferença entre as duas listas." }),
  );
}
