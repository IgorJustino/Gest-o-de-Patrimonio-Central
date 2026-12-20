// Painel do acervo nos postos: quem tem mais acervo, quem não tem nada, quantos postos e itens há
// em cada país, e uma pesquisa rápida por número de patrimônio, local, país ou posto.
import { DEPENDENCIAS, dependenciaArquivo, infoPosto, ROTULO_TIPO_POSTO, textoBuscaPais } from "../../nucleo/postos-info.js";
import { semAcento } from "../../nucleo/normalizacao.js";
import { lerLocal } from "../armazem-local.js";
import { cabecalhoPagina, el, formatarNumero, limparElemento } from "../dom.js";
import { linkAcervo } from "../rotas.js";
import type { ContextoApp } from "./comum.js";
import { CHAVE_LISTA, abasPostos, avisoLocal, dataHora, seletorSituacao, situacaoItens, type ListaSalva } from "./postos-comum.js";
import { filtrarPorSituacao } from "../../nucleo/lista-acervo.js";
import { botaoSalvarAcervo } from "./versoes.js";

export const CAMPOS_BUSCA: Array<[string, string]> = [
  ["tudo", "Qualquer campo"],
  ["numero", "Nº de patrimônio"],
  ["descricao", "Descrição"],
  ["local", "Local"],
  ["posto", "Posto"],
  ["pais", "País"],
];

export async function renderizarPainelAcervo(container: HTMLElement, ctx: ContextoApp): Promise<void> {
  const corpo = el("div", {}, el("p", { classe: "suave", texto: "Abrindo a lista guardada neste navegador…" }));
  container.append(
    cabecalhoPagina("Painel do acervo", { subtitulo: "Onde está o acervo da CGPH nos postos, pela última consolidação feita neste navegador" }),
    abasPostos("painel"),
    avisoLocal(),
    corpo,
  );
  const salvo = await lerLocal<ListaSalva>(CHAVE_LISTA);
  if (!corpo.isConnected) return;
  limparElemento(corpo);
  if (!salvo?.lista) {
    corpo.appendChild(
      el(
        "section",
        { classe: "painel fotos-estado-vazio" },
        el("h2", { texto: "Nenhuma lista ainda" }),
        el("p", { texto: "O painel aparece depois de consolidar as planilhas dos postos." }),
        el("a", { classe: "botao", texto: "Consolidar inventários", attrs: { href: "#/postos/consolidar" } }),
      ),
    );
    return;
  }
  const lista = filtrarPorSituacao(salvo.lista, situacaoItens());
  const situacao = seletorSituacao(salvo.lista, () => ctx.irPara(location.hash));
  const rotuloSituacao = situacao ? { ativos: "ativos", baixados: "baixados", todos: "ativos e baixados" }[situacaoItens()] : "";
  const postos = lista.postos.map((p) => ({ ...p, info: infoPosto(p.nome) }));
  const com = postos.filter((p) => p.itens > 0).sort((a, b) => b.itens - a.itens);
  const sem = postos.filter((p) => p.itens === 0);
  const totalItens = postos.reduce((s, p) => s + p.itens, 0);
  const porDep = new Map<string, number>();
  for (const a of lista.arquivos) if (a.itens) porDep.set(dependenciaArquivo(a.caminho), (porDep.get(dependenciaArquivo(a.caminho)) ?? 0) + a.itens);

  // País → postos e itens
  const paises = new Map<string, { pais: string; postos: number; comAcervo: number; itens: number; nomes: string[] }>();
  for (const p of postos) {
    const pais = p.info.pais || "(não identificado)";
    const r = paises.get(pais) ?? { pais, postos: 0, comAcervo: 0, itens: 0, nomes: [] };
    r.postos++;
    if (p.itens > 0) r.comAcervo++;
    r.itens += p.itens;
    r.nomes.push(p.nome);
    paises.set(pais, r);
  }
  const listaPaises = [...paises.values()].sort((a, b) => b.itens - a.itens || b.postos - a.postos || a.pais.localeCompare(b.pais, "pt-BR"));

  const kpi = (rotulo: string, valor: number, sub: string) =>
    el("div", { classe: "fotos-kpi-btn" }, el("div", { classe: "kpi-rotulo", texto: rotulo }), el("div", { classe: "kpi-valor", texto: formatarNumero(valor) }), el("div", { classe: "fotos-sub", texto: sub }));

  // --- Pesquisa rápida ---
  const campo = el("select", { attrs: { "aria-label": "Onde procurar" } }) as HTMLSelectElement;
  for (const [v, t] of CAMPOS_BUSCA) campo.appendChild(el("option", { texto: t, attrs: { value: v } }));
  campo.value = "numero";
  const termo = el("input", { attrs: { type: "search", placeholder: "Ex.: 123456, Sala do embaixador, Itália, Roma…", "aria-label": "Texto da pesquisa", required: "" } }) as HTMLInputElement;
  const form = el("form", { classe: "busca-rapida" }, campo, termo, el("button", { texto: "Pesquisar", attrs: { type: "submit" } }));
  form.addEventListener("submit", (e) => {
    e.preventDefault();
    if (termo.value.trim()) ctx.irPara(linkAcervo({ q: termo.value.trim(), campo: campo.value }));
  });

  // --- Ranking ---
  const top = com.slice(0, 15);
  const max = top[0]?.itens ?? 1;
  const ranking = el(
    "ol",
    { classe: "ranking", attrs: { "aria-label": "Postos com mais itens de acervo" } },
    ...top.map((p) =>
      el(
        "li",
        { attrs: { title: `${p.nome}: ${formatarNumero(p.itens)} itens · ${p.info.pais || "país não identificado"}` } },
        el("a", { classe: "ranking-nome", texto: p.nome, attrs: { href: linkAcervo({ posto: p.nome }) } }),
        el("div", { classe: "ranking-trilho" }, el("div", { classe: "ranking-barra", attrs: { style: `width: ${(p.itens / max) * 100}%` } })),
        el("span", { classe: "ranking-valor", texto: formatarNumero(p.itens) }),
      ),
    ),
  );

  // --- Sem acervo ---
  const ativosSem = sem.filter((p) => !p.info.situacao);
  const inativosSem = sem.filter((p) => p.info.situacao);
  const chips = (lst: typeof sem) =>
    el(
      "div",
      { classe: "chips" },
      ...lst
        .sort((a, b) => a.nome.localeCompare(b.nome, "pt-BR"))
        .map((p) =>
          p.pasta
            ? el("a", { classe: "chip", texto: p.nome, attrs: { href: p.pasta, target: "_blank", rel: "noopener", title: `Abrir a pasta de ${p.nome} no SharePoint` } })
            : el("span", { classe: "chip", texto: p.nome }),
        ),
    );

  // --- Por país ---
  const buscaPais = el("input", { attrs: { type: "search", placeholder: "Filtrar país (ex.: Estados Unidos)…", "aria-label": "Filtrar país" } }) as HTMLInputElement;
  const corpoPaises = el("tbody");
  const contagemPaises = el("p", { classe: "suave" });
  const desenharPaises = () => {
    limparElemento(corpoPaises);
    const t = semAcento(buscaPais.value);
    const vis = listaPaises.filter((r) => !t || textoBuscaPais(r.pais).includes(t) || r.nomes.some((n) => semAcento(n).includes(t)));
    contagemPaises.textContent = `${vis.length} de ${listaPaises.length} países`;
    for (const r of vis) {
      corpoPaises.appendChild(
        el(
          "tr",
          {},
          el("td", {}, r.itens ? el("a", { texto: r.pais, attrs: { href: linkAcervo({ pais: r.pais }), title: `Ver os itens de ${r.pais}` } }) : el("span", { texto: r.pais })),
          el("td", { classe: "num", texto: formatarNumero(r.postos) }),
          el("td", { classe: "num", texto: formatarNumero(r.comAcervo) }),
          el("td", { classe: `num${r.itens ? "" : " suave"}`, texto: formatarNumero(r.itens) }),
          el("td", { classe: "suave", texto: r.nomes.join(", ") }),
        ),
      );
    }
  };
  buscaPais.addEventListener("input", desenharPaises);
  desenharPaises();

  // --- Por tipo de posto ---
  const tipos = new Map<string, { postos: number; itens: number }>();
  for (const p of postos) {
    const t = ROTULO_TIPO_POSTO[p.info.tipo];
    const r = tipos.get(t) ?? { postos: 0, itens: 0 };
    r.postos++;
    r.itens += p.itens;
    tipos.set(t, r);
  }

  corpo.append(
    el(
      "section",
      { classe: "painel fotos-resumo" },
      el(
        "div",
        { classe: "fotos-meta-barra" },
        el("p", { classe: "suave" }, "Consolidação de ", el("strong", { texto: dataHora(salvo.geradoEm) }), ` · ${salvo.arquivo} · ${salvo.soAtivos ? "só bens ativos" : "ativos e baixados"}`),
        situacao ?? "",
        el("span", { classe: "acoes" }, botaoSalvarAcervo(salvo), el("a", { classe: "botao secundario compacto", texto: "Ver versões salvas", attrs: { href: "#/postos/versoes" } })),
      ),
      el(
        "div",
        { classe: "fotos-kpis" },
        kpi(rotuloSituacao ? `Itens de acervo ${rotuloSituacao}` : "Itens de acervo", totalItens, `${lista.itensOmitidos ? "lista grande demais para pesquisar" : "pesquisáveis na Lista do acervo"}`),
        kpi("Postos com acervo", com.length, `de ${formatarNumero(postos.length)} postos`),
        kpi("Postos sem acervo", sem.length, `${ativosSem.length} ativos · ${inativosSem.length} inativos ou extintos`),
        kpi("Países", [...paises.values()].filter((r) => r.pais !== "(não identificado)").length, `${listaPaises.filter((r) => r.itens > 0).length} com acervo`),
      ),
    ),
    el(
      "section",
      { classe: "painel" },
      el("h2", { texto: "Pesquisar no acervo" }),
      form,
      el(
        "p",
        { classe: "suave" },
        "Por dependência: ",
        ...DEPENDENCIAS.flatMap((d, i) => {
          const n = porDep.get(d) ?? 0;
          if (!n) return [];
          return [i ? " · " : "", el("a", { texto: `${d} ${formatarNumero(n)}`, attrs: { href: linkAcervo({ dep: d }) } })];
        }),
      ),
    ),
    el(
      "div",
      { classe: "painel-grade" },
      el("section", { classe: "painel" }, el("h2", { texto: "Postos com mais acervo" }), ranking, el("p", { classe: "suave" }, el("a", { texto: `Ver todos os ${com.length} postos com acervo`, attrs: { href: "#/postos/acervo" } }))),
      el(
        "section",
        { classe: "painel" },
        el("h2", { texto: `Postos sem acervo (${sem.length})` }),
        el("p", { classe: "suave", texto: `Ativos (${ativosSem.length}): a planilha não tem nenhum item nessa seleção.` }),
        chips(ativosSem),
        inativosSem.length ? el("p", { classe: "suave", texto: `Inativos ou extintos (${inativosSem.length}):` }) : null,
        inativosSem.length ? chips(inativosSem) : null,
        el(
          "p",
          { classe: "suave" },
          "Por tipo: ",
          [...tipos.entries()].map(([t, r]) => `${t} ${r.postos} (${formatarNumero(r.itens)} itens)`).join(" · "),
        ),
      ),
    ),
    el(
      "section",
      { classe: "painel" },
      el("div", { classe: "fotos-toolbar" }, el("h2", { texto: "Postos e acervo por país" }), buscaPais, contagemPaises),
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
              el("th", { texto: "País", attrs: { scope: "col" } }),
              el("th", { classe: "num", texto: "Postos", attrs: { scope: "col" } }),
              el("th", { classe: "num", texto: "Com acervo", attrs: { scope: "col" } }),
              el("th", { classe: "num", texto: "Itens", attrs: { scope: "col" } }),
              el("th", { texto: "Postos no país", attrs: { scope: "col" } }),
            ),
          ),
          corpoPaises,
        ),
      ),
    ),
  );
}
