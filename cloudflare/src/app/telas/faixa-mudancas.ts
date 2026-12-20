// Faixa "O que mudou" no topo das telas: itens novos, que saíram e modificados desde a
// atualização anterior. Nos postos compara a consolidação atual com a anterior (guardadas
// neste navegador); nas planilhas da CPAT e da CGPH usa as alterações da última coleta.
import { compararListas, mostrarValor, type ComparacaoListas, type ExemploItem, type ItemModificado } from "../../nucleo/versoes-acervo.js";
import { alteracoesDoControle, resumoAlteracoes } from "../../nucleo/controle-cpat.js";
import type { Estado } from "../../tipos.js";
import { listarAlteracoes } from "../api.js";
import { lerLocal } from "../armazem-local.js";
import { el, formatarData, formatarNumero } from "../dom.js";
import { linkAlteracoes } from "../rotas.js";
import { lerControleSalvo } from "./controle-cpat.js";
import { CHAVE_LISTA, CHAVE_LISTA_ANTERIOR, dataHora, type ListaSalva } from "./postos-comum.js";

const MOSTRAR = 8;

// O estilo da faixa vem junto com ela, para não depender de mudanças na folha de estilo geral.
const CSS = `
.faixa-mud { margin: 0 0 16px; border: 1px solid var(--borda); border-radius: var(--raio); background: var(--superficie); box-shadow: var(--sombra-sm); }
.faixa-mud > summary { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; padding: 10px 14px; cursor: pointer; list-style: none; }
.faixa-mud > summary::-webkit-details-marker { display: none; }
.faixa-mud > summary::before { content: "▸"; color: var(--suave); transition: transform .15s; }
.faixa-mud[open] > summary::before { transform: rotate(90deg); }
.faixa-mud-titulo { font-weight: 600; margin-right: 4px; }
.faixa-mud-chip { font-size: 13px; font-variant-numeric: tabular-nums; padding: 2px 8px; border-radius: 999px; background: var(--superficie-suave); border: 1px solid var(--linha-fina, var(--borda)); }
.faixa-mud-alterado { color: var(--aviso); }
.faixa-mud-corpo { padding: 4px 14px 14px; border-top: 1px solid var(--borda); }
.faixa-mud-colunas { display: grid; grid-template-columns: repeat(auto-fit, minmax(240px, 1fr)); gap: 16px; margin: 10px 0; }
.faixa-mud-coluna h3 { font-size: 14px; margin: 0 0 6px; }
.faixa-mud-coluna ul, .faixa-mud-fonte ul { margin: 0; padding-left: 18px; font-size: 13.5px; }
.faixa-mud-coluna li, .faixa-mud-fonte li { margin: 3px 0; }
.faixa-mud-campo { font-size: 12.5px; color: var(--suave); }
.faixa-mud-fonte { margin: 10px 0; }
.faixa-mud-fonte-cab { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; margin-bottom: 6px; }
.faixa-mud-botao { margin-left: auto; }
.faixa-mud-tipo { font-size: 12px; font-weight: 600; }
.faixa-mud-lista-postos { margin: 6px 0 10px; padding-left: 18px; font-size: 13.5px; }
.faixa-mud-lista-postos li { margin: 3px 0; }
.faixa-mud-tipo.tipo-incluido { color: var(--ok); }
.faixa-mud-tipo.tipo-removido { color: var(--erro); }
.faixa-mud-tipo.tipo-alterado { color: var(--aviso); }
`;

function garantirEstilo(): void {
  if (document.getElementById("estilo-faixa-mud")) return;
  const st = document.createElement("style");
  st.id = "estilo-faixa-mud";
  st.textContent = CSS;
  document.head.appendChild(st);
}

function chip(texto: string, classe: string): HTMLElement {
  return el("span", { classe: `faixa-mud-chip ${classe}`, texto });
}

function chips(novos: number, sairam: number, modificados: number): HTMLElement[] {
  return [
    chip(`+${formatarNumero(novos)} novos`, novos ? "num-mais" : "suave"),
    chip(`−${formatarNumero(sairam)} saíram`, sairam ? "num-menos" : "suave"),
    chip(`${formatarNumero(modificados)} modificados`, modificados ? "faixa-mud-alterado" : "suave"),
  ];
}

function botaoComparar(href: string, texto = "Comparar"): HTMLElement {
  return el("a", { classe: "botao compacto faixa-mud-botao", texto, attrs: { href } });
}

function coluna(titulo: string, total: number, itens: HTMLElement[]): HTMLElement {
  return el(
    "div",
    { classe: "faixa-mud-coluna" },
    el("h3", { texto: `${titulo} (${formatarNumero(total)})` }),
    itens.length ? el("ul", {}, ...itens) : el("p", { classe: "suave", texto: "Nenhum." }),
    total > itens.length ? el("p", { classe: "suave", texto: `e mais ${formatarNumero(total - itens.length)}…` }) : "",
  );
}

function rotuloItem(e: ExemploItem, comPosto: boolean): string {
  return [comPosto ? e.posto : "", e.numero || "sem número", e.descricao || "sem descrição"].filter(Boolean).join(" · ");
}

function liModificado(e: ItemModificado, comPosto: boolean): HTMLElement {
  return el(
    "li",
    {},
    el("div", { texto: rotuloItem(e, comPosto) }),
    ...e.mudancas.slice(0, 4).map((m) =>
      el("div", { classe: "faixa-mud-campo" }, el("strong", { texto: `${m.campo}: ` }), `${mostrarValor(m.antes)} → ${mostrarValor(m.depois)}`),
    ),
    e.mudancas.length > 4 ? el("div", { classe: "faixa-mud-campo suave", texto: `e mais ${e.mudancas.length - 4} campos` }) : "",
  );
}

let cache: { chave: string; c: ComparacaoListas } | null = null;

/** Faixa dos postos; com `posto`, só as mudanças daquele posto. Sem consolidação anterior, nada. */
export async function faixaAcervo(posto?: string): Promise<HTMLElement | null> {
  garantirEstilo();
  const [atual, anterior] = await Promise.all([
    lerLocal<ListaSalva>(CHAVE_LISTA).catch(() => null),
    lerLocal<ListaSalva>(CHAVE_LISTA_ANTERIOR).catch(() => null),
  ]);
  if (!atual?.lista || !anterior?.lista) return null;
  const chave = `${anterior.geradoEm}|${atual.geradoEm}`;
  if (cache?.chave !== chave) cache = { chave, c: compararListas(anterior.lista, atual.lista, 2000) };
  const c = cache.c;
  const doPosto = <T extends ExemploItem>(l: T[]) => (posto ? l.filter((e) => e.posto === posto) : l);
  const p = posto ? c.postos.find((x) => x.nome === posto) : undefined;
  const novos = posto ? (p?.novos ?? 0) : c.novos;
  const sairam = posto ? (p?.sairam ?? 0) : c.sairam;
  const modificados = posto ? (p?.modificados ?? 0) : c.modificados;
  const comPosto = !posto;
  const opcoesDiferentes = anterior.soAtivos !== atual.soAtivos || anterior.soAcervo !== atual.soAcervo;

  const resumo = el(
    "summary",
    {},
    el("span", { classe: "faixa-mud-titulo", texto: `O que mudou${posto ? ` em ${posto}` : ""} desde a consolidação de ${dataHora(anterior.geradoEm)}` }),
    ...(novos + sairam + modificados === 0 ? [chip("nenhuma mudança", "suave")] : chips(novos, sairam, modificados)),
  );
  const corpo = el(
    "div",
    { classe: "faixa-mud-corpo" },
    opcoesDiferentes
      ? el("p", { classe: "aviso", texto: "As duas consolidações usaram opções diferentes (só ativos ou só acervo): parte da diferença vem disso." })
      : "",
    el(
      "div",
      { classe: "faixa-mud-colunas" },
      coluna("Novos", novos, doPosto(c.exemplosNovos).slice(0, MOSTRAR).map((e) => el("li", { texto: rotuloItem(e, comPosto) }))),
      coluna("Saíram", sairam, doPosto(c.exemplosSairam).slice(0, MOSTRAR).map((e) => el("li", { texto: rotuloItem(e, comPosto) }))),
      coluna("Modificados", modificados, doPosto(c.exemplosModificados).slice(0, MOSTRAR).map((e) => liModificado(e, comPosto))),
    ),
    el(
      "div",
      { classe: "acoes" },
      botaoComparar(`#/postos/mudancas${posto ? `?posto=${encodeURIComponent(posto)}` : ""}`, "Comparar a lista completa"),
      el("a", { classe: "secundario compacto botao", texto: "Comparar outras versões", attrs: { href: "#/postos/versoes" } }),
    ),
  );
  return el("details", { classe: "faixa-mud", attrs: { "aria-label": "O que mudou desde a consolidação anterior" } }, resumo, corpo);
}

/** "CGPH - Acervo AHAR (uso interno)" vira "CGPH". */
function nomeCurto(nome: string): string {
  return nome.split(/\s+[-–]\s+/)[0] || nome;
}

const ROTULO_TIPO: Record<string, string> = { incluido: "Novo", removido: "Saiu", alterado: "Modificado" };

/** Faixa das planilhas coletadas (CPAT e CGPH): o que a última coleta de cada uma mudou. */
export function faixaFontes(estado: Estado | null): HTMLElement | null {
  garantirEstilo();
  const fontes = (estado?.fontes ?? []).filter((f) => f.atual && f.atual.base !== null);
  if (fontes.length === 0) return null;
  // Sem somar as planilhas: a da CGPH é parte da CPAT, e o mesmo bem apareceria duas vezes.
  const semMudanca = fontes.every((f) => f.atual!.incluidos + f.atual!.removidos + f.atual!.alterados === 0);
  const resumo = el(
    "summary",
    {},
    el("span", { classe: "faixa-mud-titulo", texto: "O que mudou na última atualização das planilhas" }),
    ...(semMudanca
      ? [chip("nenhuma mudança", "suave")]
      : fontes.map((f) =>
          chip(`${nomeCurto(f.nome)}: +${formatarNumero(f.atual!.incluidos)} −${formatarNumero(f.atual!.removidos)} ~${formatarNumero(f.atual!.alterados)}`, ""),
        )),
  );
  const corpo = el("div", { classe: "faixa-mud-corpo" });
  const det = el("details", { classe: "faixa-mud" }, resumo, corpo) as HTMLDetailsElement;
  let carregado = false;
  det.addEventListener("toggle", () => {
    if (!det.open || carregado) return;
    carregado = true;
    for (const f of fontes) {
      const c = f.atual!;
      const lista = el("ul", {}, el("li", { classe: "suave", texto: c.incluidos + c.removidos + c.alterados ? "Carregando…" : "Nenhuma mudança." }));
      corpo.appendChild(
        el(
          "div",
          { classe: "faixa-mud-fonte" },
          el(
            "div",
            { classe: "faixa-mud-fonte-cab" },
            el("strong", { texto: f.nome }),
            el("span", { classe: "suave", texto: ` atualizada em ${formatarData(c.concluidaEm ?? c.criadaEm)}` }),
            ...chips(c.incluidos, c.removidos, c.alterados),
            botaoComparar(linkAlteracoes({ fonte: f.id, coleta: c.id })),
          ),
          lista,
        ),
      );
      if (c.incluidos + c.removidos + c.alterados === 0) continue;
      listarAlteracoes({ fonte: f.id, coleta: c.id })
        .then((r) => {
          lista.replaceChildren(
            ...r.alteracoes.slice(0, MOSTRAR).map((a) =>
              el(
                "li",
                {},
                el("span", { classe: `faixa-mud-tipo tipo-${a.tipo}`, texto: ROTULO_TIPO[a.tipo] ?? a.tipo }),
                ` ${a.chave}`,
                a.tipo === "alterado" && a.campo
                  ? el("span", { classe: "faixa-mud-campo" }, " · ", el("strong", { texto: `${a.campo}: ` }), `${a.antes || "(vazio)"} → ${a.depois || "(vazio)"}`)
                  : "",
              ),
            ),
            ...(r.total > MOSTRAR ? [el("li", { classe: "suave", texto: `e mais ${formatarNumero(r.total - MOSTRAR)}…` })] : []),
          );
        })
        .catch(() => lista.replaceChildren(el("li", { classe: "suave", texto: "Não foi possível carregar as alterações." })));
    }
  });
  return det;
}

/**
 * Faixa do SharePoint da CPAT: quais postos gravaram as planilhas depois da última consolidação
 * (pelo Histórico de Alterações lido com o favorito "Ler controle da CPAT"). Sem o controle, nada.
 */
export async function faixaSharePoint(): Promise<HTMLElement | null> {
  garantirEstilo();
  const [controle, lista] = await Promise.all([lerControleSalvo(), lerLocal<ListaSalva>(CHAVE_LISTA).catch(() => null)]);
  if (!controle?.historico) return null;
  const desde = lista?.geradoEm ?? new Date(Date.now() - 30 * 86_400_000).toISOString();
  const alteracoes = alteracoesDoControle(controle).filter((a) => !a.copiaHistorico && a.data > desde);
  const porPosto = [...resumoAlteracoes(alteracoes).values()].sort((a, b) => b.ultima.localeCompare(a.ultima));
  const quando = lista ? `depois da consolidação de ${dataHora(lista.geradoEm)}` : "nos últimos 30 dias";
  const resumo = el(
    "summary",
    {},
    el("span", { classe: "faixa-mud-titulo", texto: `Planilhas dos postos gravadas no SharePoint ${quando}` }),
    porPosto.length
      ? chip(`${formatarNumero(porPosto.length)} postos · ${formatarNumero(alteracoes.length)} gravações`, "faixa-mud-alterado")
      : chip("nenhuma", "suave"),
  );
  const corpo = el(
    "div",
    { classe: "faixa-mud-corpo" },
    el(
      "p",
      { classe: "suave" },
      `Pelo Histórico de Alterações lido em ${dataHora(controle.geradoEm)}. `,
      porPosto.length && lista ? "Para a lista do acervo refletir essas mudanças, colete e consolide de novo." : "",
    ),
    porPosto.length
      ? el(
          "ul",
          { classe: "faixa-mud-lista-postos" },
          ...porPosto.slice(0, 12).map((p) =>
            el("li", {}, el("strong", { texto: p.posto }), ` · ${dataHora(p.ultima)} · ${p.vezes} ${p.vezes === 1 ? "gravação" : "gravações"} · ${p.arquivos.join(", ")}`),
          ),
          ...(porPosto.length > 12 ? [el("li", { classe: "suave", texto: `e mais ${porPosto.length - 12} postos…` })] : []),
        )
      : "",
    el(
      "div",
      { classe: "acoes" },
      botaoComparar(`#/cpat/controle?aba=historico&desde=${lista ? "consolidacao" : "30"}`, "Ver no histórico"),
      el("a", { classe: "secundario compacto botao", texto: "Controle dos inventários", attrs: { href: "#/cpat/controle" } }),
    ),
  );
  return el("details", { classe: "faixa-mud" }, resumo, corpo);
}
