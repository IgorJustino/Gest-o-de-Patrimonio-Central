// Lista do acervo: consulta, no próprio site, dos itens da última consolidação feita neste
// navegador. Duas visões: "Por posto" (quantos itens cada posto tem, quando atualizou a planilha,
// quem não tem nada e, se a lista de fotos foi carregada, quem tem acervo mas não mandou foto) e
// "Itens" (busca por descrição, número ou local, com link para a planilha no SharePoint).
import type { CelulaEspecial } from "../../nucleo/exportacao.js";
import { gerarXlsxAbas } from "../../nucleo/exportacao.js";
import { ROTULO_SITUACAO_FOTOS, type PostoFotos } from "../../nucleo/fotos-ahar.js";
import {
  chavePosto,
  filtrarPorSituacao,
  textoBuscaItem,
  type ItemLista,
  type ListaAcervo,
  type PostoLista,
  type SituacaoPosto,
} from "../../nucleo/lista-acervo.js";
import { semAcento } from "../../nucleo/normalizacao.js";
import { DEPENDENCIAS, dependenciaArquivo, infoPosto, textoBuscaPais, type Dependencia } from "../../nucleo/postos-info.js";
import { normalizarNumero } from "../../nucleo/versoes-acervo.js";
import type { FiltroAcervo } from "../rotas.js";
import { CAMPOS_BUSCA } from "./painel-acervo.js";
import { botaoSalvarAcervo } from "./versoes.js";
import { gravarLocal, lerLocal } from "../armazem-local.js";
import { cabecalhoPagina, criarPaginacao, el, formatarNumero, limparElemento } from "../dom.js";
import type { ContextoApp } from "./comum.js";
import {
  CHAVE_FOTOS,
  CHAVE_LISTA,
  abasPostos,
  avisoLocal,
  dataCurta,
  dataHora,
  diasDesde,
  gravar,
  lerSalvo,
  seletorSituacao,
  situacaoItens,
  type FotosSalvas,
  type ListaSalva,
} from "./postos-comum.js";

const CHAVE_UI = "central-postos-acervo-ui-v1";
const POR_PAGINA = 50;
const COMPARAR = new Intl.Collator("pt-BR", { numeric: true }).compare;

type Visao = "postos" | "itens";
type FiltroPostos = "todos" | SituacaoPosto | "sem_fotos";
type ColunaPostos = "nome" | "itens" | "planilhas" | "atualizado" | "fotos";

interface PrefsUi {
  visao: Visao;
  filtro: FiltroPostos;
  coluna: ColunaPostos;
  asc: boolean;
}

const ROTULO_POSTO: Record<SituacaoPosto, string> = {
  com_itens: "Tem itens",
  sem_itens: "Nenhum item",
  erro: "Erro de leitura",
};
const CLASSE_POSTO: Record<SituacaoPosto, string> = {
  com_itens: "situacao-boa",
  sem_itens: "situacao-regular",
  erro: "situacao-critica",
};
const CLASSE_FOTOS: Record<PostoFotos["situacao"], string> = {
  enviou: "situacao-boa",
  so_antigas: "situacao-regular",
  so_outros: "situacao-ruim",
  nao_enviou: "situacao-critica",
};

/** Colunas mostradas na visão Itens, na ordem de preferência; as demais aparecem em "Todos os campos". */
const COLUNAS_PREFERIDAS: RegExp[] = [
  /^(numero|n|no|patrimonio|n patrimonio|numero patrimonio|tombo)\b/,
  /descri/,
  /autor|artista/,
  /local|sala|ambiente|dependencia/,
  /estado|conserva/,
  /valor/,
];

function baixar(nome: string, blob: Blob): void {
  const url = URL.createObjectURL(blob);
  const a = el("a", { attrs: { href: url, download: nome } });
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

function link(url: string | null, texto: string): CelulaEspecial | string {
  return url && url.length <= 255 ? { formula: `HYPERLINK("${url.replace(/"/g, '""')}","${texto}")` } : (url ?? "");
}

function texto(v: string | number | null | undefined): string {
  if (v === null || v === undefined) return "";
  return typeof v === "number" ? v.toLocaleString("pt-BR") : v;
}

function nomeArquivo(caminho: string): string {
  return caminho.split("/").pop() ?? caminho;
}

export async function renderizarAcervo(container: HTMLElement, ctx: ContextoApp, inicial: FiltroAcervo = {}): Promise<void> {
  const corpo = el("div", {}, el("p", { classe: "suave", texto: "Abrindo a lista guardada neste navegador…" }));
  container.append(
    cabecalhoPagina("Lista do acervo", {
      subtitulo: "Os itens das planilhas de inventário dos postos, da última consolidação feita neste navegador",
    }),
    abasPostos("acervo"),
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
        el("p", {
          texto:
            "A lista aparece aqui depois de consolidar as planilhas dos postos. Para ver só o acervo que existe hoje, deixe marcadas as opções Só bens ativos e Só acervo.",
        }),
        el("a", { classe: "botao", texto: "Consolidar inventários", attrs: { href: "#/postos/consolidar" } }),
      ),
    );
    return;
  }
  desenharLista(corpo, salvo, inicial, ctx);
}

function desenharLista(corpo: HTMLElement, salvo: ListaSalva, inicial: FiltroAcervo, ctx: ContextoApp): void {
  const lista: ListaAcervo = filtrarPorSituacao(salvo.lista, situacaoItens());
  const situacao = seletorSituacao(salvo.lista, () => ctx.irPara(location.hash));
  const iConta = lista.colunas.findIndex((c) => /^conta/.test(semAcento(c.titulo)));
  const iGrupo = lista.colunas.findIndex((c) => /^grupo/.test(semAcento(c.titulo)));
  const prefs: PrefsUi = { visao: "postos", filtro: "todos", coluna: "nome", asc: true, ...(lerSalvo<PrefsUi>(CHAVE_UI) ?? {}) };
  let postoEscolhido = inicial.posto ?? "";
  let busca = inicial.q ?? "";
  let campoBusca = CAMPOS_BUSCA.some(([v]) => v === inicial.campo) ? inicial.campo! : "tudo";
  let paisEscolhido = inicial.pais ?? "";
  let depEscolhida = DEPENDENCIAS.find((d) => d === inicial.dep) ?? "";
  const depArquivo = lista.arquivos.map((a) => dependenciaArquivo(a.caminho));
  const depDe = (item: ItemLista): Dependencia => depArquivo[item.a] ?? "Outras";
  let buscaPostos = "";
  let pagina = 1;
  let colunaItens: number | null = null;
  let ascItens = true;
  if (inicial.posto || inicial.q || inicial.pais || inicial.dep) prefs.visao = "itens";
  const salvarUi = () => gravar(CHAVE_UI, prefs);

  // Fotos do AHAR, quando carregadas: cruza pelo nome do posto.
  const fotos = lerSalvo<FotosSalvas>(CHAVE_FOTOS);
  const fotosPorPosto = new Map<string, PostoFotos>();
  for (const p of fotos?.resultado.postos ?? []) fotosPorPosto.set(chavePosto(p.posto), p);
  const fotoDe = (p: PostoLista) => fotosPorPosto.get(chavePosto(p.nome));
  const semFotos = (p: PostoLista) => p.itens > 0 && fotos !== null && fotoDe(p)?.situacao !== "enviou";

  // Texto de busca de cada item, calculado só quando a busca em todos os campos é usada.
  let buscaItensCache: string[] | null = null;
  const buscaItens = () => (buscaItensCache ??= lista.itens.map((i) => textoBuscaItem(lista, i)));
  const paisDoPosto = new Map<string, string>();
  const paisDe = (posto: string) => {
    let p = paisDoPosto.get(posto);
    if (p === undefined) paisDoPosto.set(posto, (p = infoPosto(posto).pais));
    return p;
  };
  const iNumero = lista.colunas.findIndex((c) => COLUNAS_PREFERIDAS[0]!.test(semAcento(c.titulo)));
  const iLocal = lista.colunas.findIndex((c) => COLUNAS_PREFERIDAS[3]!.test(semAcento(c.titulo)));
  const exibidas: number[] = [];
  for (const re of COLUNAS_PREFERIDAS) {
    const i = lista.colunas.findIndex((c, k) => !exibidas.includes(k) && re.test(semAcento(c.titulo)));
    if (i >= 0) exibidas.push(i);
  }
  if (exibidas.length < 3) for (let k = 0; k < lista.colunas.length && exibidas.length < 5; k++) if (!exibidas.includes(k)) exibidas.push(k);
  const iDescricao = lista.colunas.findIndex((c) => /descri/.test(semAcento(c.titulo)));

  const comItens = lista.postos.filter((p) => p.situacao === "com_itens").length;
  const totalItens = lista.postos.reduce((s, p) => s + p.itens, 0);

  // --- Topo: de onde vem a lista e os números ---------------------------------------------------
  const apagar = el("button", { classe: "secundario compacto", texto: "Apagar lista salva", attrs: { type: "button" } });
  apagar.addEventListener("click", async () => {
    if (apagar.dataset.confirmar !== "1") {
      apagar.dataset.confirmar = "1";
      apagar.textContent = "Clique de novo para apagar";
      setTimeout(() => {
        apagar.dataset.confirmar = "";
        apagar.textContent = "Apagar lista salva";
      }, 4000);
      return;
    }
    await gravarLocal(CHAVE_LISTA, null);
    ctx.irPara("#/postos/acervo");
  });
  const kpi = (rotulo: string, valor: number, sub: string, ponto: string, alvo: FiltroPostos | null) => {
    const ativo = alvo !== null && prefs.visao === "postos" && prefs.filtro === alvo;
    const b = el(
      alvo ? "button" : "div",
      { classe: `fotos-kpi-btn${ativo ? " ativo" : ""}`, attrs: alvo ? { type: "button" } : {} },
      el("div", { classe: "kpi-rotulo" }, el("span", { classe: `fotos-ponto ${ponto}`, attrs: { "aria-hidden": "true" } }), rotulo),
      el("div", { classe: "kpi-valor", texto: formatarNumero(valor) }),
      el("div", { classe: "fotos-sub", texto: sub }),
    );
    if (alvo) {
      b.addEventListener("click", () => {
        prefs.visao = "postos";
        prefs.filtro = alvo;
        salvarUi();
        desenhar();
      });
    }
    return b;
  };

  const raiz = el("div");
  corpo.appendChild(raiz);

  function desenhar(): void {
    limparElemento(raiz);
    const contaFiltro = (f: FiltroPostos) =>
      f === "todos" ? lista.postos.length : f === "sem_fotos" ? lista.postos.filter(semFotos).length : lista.postos.filter((p) => p.situacao === f).length;
    const avisos: HTMLElement[] = [];
    if (lista.itensOmitidos > 0) {
      avisos.push(
        el("p", {
          classe: "aviso",
          texto: `Esta consolidação tem ${formatarNumero(lista.itensOmitidos)} itens, demais para pesquisar no navegador: aparece só a situação dos postos. Consolide de novo com "Só acervo" marcado para pesquisar os itens.`,
        }),
      );
    }
    const outras = lista.outrasTabelas.filter((t) => t.linhas > 0);
    if (outras.length > 0) {
      avisos.push(
        el("p", {
          classe: "suave",
          texto: `Fora da lista: ${outras.map((t) => `${t.nome} (${formatarNumero(t.linhas)} linhas)`).join(", ")}. Estão no Excel da consolidação.`,
        }),
      );
    }
    raiz.append(
      el(
        "section",
        { classe: "painel fotos-resumo" },
        el(
          "div",
          { classe: "fotos-meta-barra" },
          el(
            "p",
            { classe: "suave" },
            "Consolidação de ",
            el("strong", { texto: dataHora(salvo.geradoEm) }),
            ` · ${salvo.arquivo} · ${salvo.soAtivos ? "só bens ativos" : "ativos e baixados"} · ${salvo.soAcervo ? "só acervo (123110406)" : "todas as contas"}`,
          ),
          situacao ?? "",
          el("span", { classe: "acoes" }, botaoSalvarAcervo(salvo), el("a", { classe: "botao secundario compacto", texto: "Nova consolidação", attrs: { href: "#/postos/consolidar" } }), apagar),
        ),
        el(
          "div",
          { classe: "fotos-kpis" },
          kpi("Postos com itens", comItens, `de ${formatarNumero(lista.postos.length)} postos`, "fotos-ponto-ok", "com_itens"),
          kpi("Postos sem nenhum item", contaFiltro("sem_itens"), "planilha sem itens nessa seleção", "fotos-ponto-aviso", "sem_itens"),
          fotos
            ? kpi("Com acervo e sem fotos", contaFiltro("sem_fotos"), `pela lista de fotos de ${dataCurta(fotos.carregadoEm)}`, "fotos-ponto-erro", "sem_fotos")
            : kpi("Planilhas com erro", contaFiltro("erro"), "não foi possível ler", "fotos-ponto-erro", "erro"),
          kpi("Itens no total", totalItens, lista.itensOmitidos ? "não pesquisáveis aqui" : "pesquise na visão Itens", "fotos-ponto-cinza", null),
        ),
        ...avisos,
      ),
    );

    const seletor = el("div", { classe: "cmp-segmentado", attrs: { role: "group", "aria-label": "Visão da lista" } });
    for (const [v, rotulo] of [
      ["postos", `Por posto (${formatarNumero(lista.postos.length)})`],
      ["itens", `Itens (${formatarNumero(lista.itens.length)})`],
    ] as Array<[Visao, string]>) {
      if (v === "itens" && lista.itensOmitidos) continue;
      const b = el("button", { classe: `cmp-seg-btn${prefs.visao === v ? " ativo" : ""}`, texto: rotulo, attrs: { type: "button", "aria-pressed": String(prefs.visao === v) } });
      b.addEventListener("click", () => {
        prefs.visao = v;
        salvarUi();
        desenhar();
      });
      seletor.appendChild(b);
    }
    const painel = el("section", { classe: "painel" }, el("div", { classe: "fotos-toolbar" }, seletor));
    raiz.appendChild(painel);
    if (prefs.visao === "itens" && !lista.itensOmitidos) desenharItens(painel);
    else desenharPostos(painel, contaFiltro);
  }

  // --- Visão por posto ------------------------------------------------------------------------
  function desenharPostos(painel: HTMLElement, contaFiltro: (f: FiltroPostos) => number): void {
    const filtros: Array<[FiltroPostos, string]> = [
      ["todos", "Todos"],
      ["com_itens", "Com itens"],
      ["sem_itens", "Sem itens"],
      ["erro", "Com erro"],
      ...(fotos ? ([["sem_fotos", "Acervo sem fotos"]] as Array<[FiltroPostos, string]>) : []),
    ];
    if (!fotos && prefs.filtro === "sem_fotos") prefs.filtro = "todos";
    const segmentos = el("div", { classe: "cmp-segmentado", attrs: { role: "group", "aria-label": "Filtrar postos" } });
    for (const [f, rotulo] of filtros) {
      const n = contaFiltro(f);
      if (n === 0 && f !== "todos" && f !== prefs.filtro) continue;
      const b = el("button", { classe: `cmp-seg-btn${f === prefs.filtro ? " ativo" : ""}`, texto: `${rotulo} (${n})`, attrs: { type: "button", "aria-pressed": String(f === prefs.filtro) } });
      b.addEventListener("click", () => {
        prefs.filtro = f;
        salvarUi();
        desenhar();
      });
      segmentos.appendChild(b);
    }
    const campo = el("input", { attrs: { type: "search", placeholder: "Buscar posto (ex.: Roma, Lisboa)…", "aria-label": "Buscar posto", value: buscaPostos } }) as HTMLInputElement;
    const area = el("div");
    painel.append(el("div", { classe: "fotos-toolbar" }, segmentos, campo), area);
    campo.addEventListener("input", () => {
      buscaPostos = campo.value;
      tabela();
    });

    function tabela(): void {
      limparElemento(area);
      const termo = semAcento(buscaPostos);
      const valor = (p: PostoLista): string | number => {
        switch (prefs.coluna) {
          case "itens":
            return p.itens;
          case "planilhas":
            return p.planilhas;
          case "atualizado":
            return p.atualizado;
          case "fotos":
            return fotoDe(p)?.ultima ?? "";
          default:
            return chavePosto(p.nome);
        }
      };
      const visiveis = lista.postos
        .filter(
          (p) =>
            (prefs.filtro === "todos" || (prefs.filtro === "sem_fotos" ? semFotos(p) : p.situacao === prefs.filtro)) &&
            (!termo || semAcento(p.nome).includes(termo)),
        )
        .sort((x, y) => {
          const a = valor(x);
          const b = valor(y);
          const c = typeof a === "number" && typeof b === "number" ? a - b : COMPARAR(String(a), String(b));
          return prefs.asc ? c : -c;
        });

      const copiar = el("button", { classe: "secundario compacto", texto: "Copiar lista", attrs: { type: "button" } });
      copiar.title = "Copia posto, itens, última atualização e link da pasta, para colar num e-mail ou planilha";
      copiar.addEventListener("click", async () => {
        const linhas = visiveis.map((p) => [p.nome, p.itens, dataCurta(p.atualizado), p.pasta ?? ""].join("\t"));
        try {
          await navigator.clipboard.writeText(linhas.join("\n"));
          copiar.textContent = "Copiado ✓";
        } catch {
          copiar.textContent = "Não foi possível copiar";
        }
        setTimeout(() => (copiar.textContent = "Copiar lista"), 2500);
      });
      const excel = el("button", { classe: "secundario compacto", texto: "Baixar Excel", attrs: { type: "button" } });
      excel.addEventListener("click", async () => {
        excel.disabled = true;
        const blob = await gerarXlsxAbas([
          {
            nome: "Postos",
            cabecalho: ["Posto", "Situação", "Itens", "Planilhas", "Última atualização", ...(fotos ? ["Fotos AHAR", "Último envio de fotos"] : []), "Pasta"],
            linhas: visiveis.map((p) => [
              p.nome,
              ROTULO_POSTO[p.situacao],
              { numero: p.itens },
              { numero: p.planilhas },
              dataCurta(p.atualizado),
              ...(fotos ? [fotoDe(p) ? ROTULO_SITUACAO_FOTOS[fotoDe(p)!.situacao] : "Pasta não encontrada", dataCurta(fotoDe(p)?.ultima ?? "")] : []),
              link(p.pasta, "Abrir pasta"),
            ]),
          },
        ]);
        baixar(`postos-acervo-${new Date().toISOString().slice(0, 10)}.xlsx`, blob);
        excel.disabled = false;
      });
      area.appendChild(
        el(
          "div",
          { classe: "fotos-barra-contagem", attrs: { "aria-live": "polite" } },
          el("span", {}, "Mostrando ", el("strong", { texto: formatarNumero(visiveis.length) }), ` de ${formatarNumero(lista.postos.length)} postos`),
          el("span", { classe: "acoes" }, visiveis.length ? copiar : null, visiveis.length ? excel : null),
        ),
      );
      if (visiveis.length === 0) {
        area.appendChild(el("div", { classe: "fotos-estado-vazio" }, el("p", { texto: "Nenhum posto corresponde aos filtros." })));
        return;
      }
      const th = (c: ColunaPostos | null, rotulo: string, num = false) => {
        const cel = el("th", { classe: num ? "num" : "", attrs: { scope: "col" } });
        if (!c) {
          cel.textContent = rotulo;
          return cel;
        }
        cel.setAttribute("aria-sort", c === prefs.coluna ? (prefs.asc ? "ascending" : "descending") : "none");
        const b = el("button", { classe: "th-ordenar", texto: `${rotulo}${c === prefs.coluna ? (prefs.asc ? " ▲" : " ▼") : ""}`, attrs: { type: "button" } });
        b.addEventListener("click", () => {
          if (prefs.coluna === c) prefs.asc = !prefs.asc;
          else {
            prefs.coluna = c;
            prefs.asc = c === "nome";
          }
          salvarUi();
          tabela();
        });
        cel.appendChild(b);
        return cel;
      };
      const linhas = visiveis.map((p) => {
        const nome = el("button", { classe: "link-botao fotos-posto-nome", texto: p.nome, attrs: { type: "button", title: "Ver os itens deste posto" } });
        nome.addEventListener("click", () => {
          postoEscolhido = p.nome;
          busca = "";
          pagina = 1;
          prefs.visao = "itens";
          salvarUi();
          desenhar();
        });
        const planilhas = lista.arquivos.filter((a) => (a.posto || "(sem posto)") === p.nome);
        const f = fotoDe(p);
        return el(
          "tr",
          {},
          el("td", {}, p.itens > 0 && !lista.itensOmitidos ? nome : el("div", { classe: "fotos-posto-nome", texto: p.nome })),
          el("td", {}, el("span", { classe: `etiqueta-situacao ${CLASSE_POSTO[p.situacao]}`, texto: ROTULO_POSTO[p.situacao] })),
          el("td", { classe: `num${p.itens ? "" : " suave"}`, texto: formatarNumero(p.itens) }),
          el(
            "td",
            { classe: "cel-data" },
            dataCurta(p.atualizado),
            p.atualizado ? el("div", { classe: "fotos-sub", texto: diasDesde(p.atualizado) }) : null,
          ),
          ...(fotos
            ? [
                el(
                  "td",
                  {},
                  f
                    ? el("span", { classe: `etiqueta-situacao ${CLASSE_FOTOS[f.situacao]}`, texto: ROTULO_SITUACAO_FOTOS[f.situacao] })
                    : el("span", { classe: "suave", texto: "Pasta não encontrada" }),
                  f?.ultima ? el("div", { classe: "fotos-sub", texto: `último envio ${dataCurta(f.ultima)}` }) : null,
                ),
              ]
            : []),
          el(
            "td",
            {},
            el(
              "div",
              { classe: "acervo-links" },
              ...planilhas.map((a) =>
                a.link
                  ? el("a", {
                      texto: `${nomeArquivo(a.caminho)} ↗`,
                      attrs: { href: a.link, target: "_blank", rel: "noopener", title: `Abrir a planilha no SharePoint${a.modificado ? ` (atualizada em ${dataCurta(a.modificado)})` : ""}` },
                    })
                  : el("span", { classe: "suave", texto: nomeArquivo(a.caminho) }),
              ),
            ),
          ),
          el(
            "td",
            {},
            el("div", { classe: "acoes" },
              p.pasta ? el("a", { classe: "botao secundario compacto", texto: "Pasta ↗", attrs: { href: p.pasta, target: "_blank", rel: "noopener", title: "Abrir a pasta do posto no SharePoint" } }) : null,
              f?.link ? el("a", { classe: "botao secundario compacto", texto: "Fotos ↗", attrs: { href: f.link, target: "_blank", rel: "noopener", title: "Abrir a pasta de fotos do AHAR" } }) : null,
            ),
          ),
        );
      });
      area.appendChild(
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
                th("nome", "Posto"),
                th(null, "Situação"),
                th("itens", "Itens", true),
                th("atualizado", "Planilha atualizada em"),
                ...(fotos ? [th("fotos", "Fotos AHAR")] : []),
                th(null, "Planilhas"),
                th(null, "Abrir"),
              ),
            ),
            el("tbody", {}, ...linhas),
          ),
        ),
      );
    }
    tabela();
  }

  // --- Visão de itens -------------------------------------------------------------------------
  function desenharItens(painel: HTMLElement): void {
    const seletor = el("select", { attrs: { "aria-label": "Posto" } }) as HTMLSelectElement;
    seletor.appendChild(el("option", { texto: `Todos os postos (${formatarNumero(lista.itens.length)})`, attrs: { value: "" } }));
    for (const p of lista.postos.filter((x) => x.itens > 0)) {
      const o = el("option", { texto: `${p.nome} (${formatarNumero(p.itens)})`, attrs: { value: p.nome } });
      if (p.nome === postoEscolhido) o.selected = true;
      seletor.appendChild(o);
    }
    const campo = el("input", {
      attrs: { type: "search", placeholder: "Buscar item: descrição, número, autor, local…", "aria-label": "Buscar item", value: busca },
    }) as HTMLInputElement;
    const onde = el("select", { attrs: { "aria-label": "Onde procurar" } }) as HTMLSelectElement;
    for (const [v, t] of CAMPOS_BUSCA) {
      if ((v === "numero" && iNumero < 0) || (v === "local" && iLocal < 0) || (v === "descricao" && iDescricao < 0)) continue;
      onde.appendChild(el("option", { texto: t, attrs: { value: v } }));
    }
    onde.value = campoBusca;
    if (onde.value !== campoBusca) campoBusca = onde.value = "tudo";
    const paises = new Map<string, number>();
    for (const p of lista.postos) if (p.itens > 0) paises.set(paisDe(p.nome) || "(não identificado)", (paises.get(paisDe(p.nome) || "(não identificado)") ?? 0) + p.itens);
    const seletorPais = el("select", { attrs: { "aria-label": "País" } }) as HTMLSelectElement;
    seletorPais.appendChild(el("option", { texto: "Todos os países", attrs: { value: "" } }));
    for (const [p, n] of [...paises.entries()].sort((a, b) => COMPARAR(a[0], b[0]))) {
      const o = el("option", { texto: `${p} (${formatarNumero(n)})`, attrs: { value: p } });
      if (p === paisEscolhido) o.selected = true;
      seletorPais.appendChild(o);
    }
    const contaDep = new Map<string, number>();
    for (const item of lista.itens) contaDep.set(depDe(item), (contaDep.get(depDe(item)) ?? 0) + 1);
    const seletorDep = el("select", { attrs: { "aria-label": "Dependência", title: "Filtra pela planilha: chancelaria, residência, centro cultural…" } }) as HTMLSelectElement;
    seletorDep.appendChild(el("option", { texto: "Todas as dependências", attrs: { value: "" } }));
    for (const d of DEPENDENCIAS) {
      if (!contaDep.get(d)) continue;
      const o = el("option", { texto: `${d} (${formatarNumero(contaDep.get(d)!)})`, attrs: { value: d } });
      if (d === depEscolhida) o.selected = true;
      seletorDep.appendChild(o);
    }
    seletorDep.addEventListener("change", () => {
      depEscolhida = seletorDep.value as Dependencia | "";
      pagina = 1;
      tabela();
    });
    const area = el("div");
    painel.append(el("div", { classe: "fotos-toolbar" }, onde, campo, seletorDep, seletorPais, seletor), area);
    onde.addEventListener("change", () => {
      campoBusca = onde.value;
      pagina = 1;
      if (busca) tabela();
    });
    seletorPais.addEventListener("change", () => {
      paisEscolhido = seletorPais.value;
      pagina = 1;
      tabela();
    });
    let espera: ReturnType<typeof setTimeout> | undefined;
    campo.addEventListener("input", () => {
      clearTimeout(espera);
      espera = setTimeout(() => {
        busca = campo.value;
        pagina = 1;
        tabela();
      }, 200);
    });
    seletor.addEventListener("change", () => {
      postoEscolhido = seletor.value;
      pagina = 1;
      tabela();
    });

    function filtrados(): ItemLista[] {
      const termos = semAcento(busca).split(" ").filter((t) => t);
      const numeroBuscado = normalizarNumero(busca);
      const textoDoCampo = (item: ItemLista, i: number): string => {
        const posto = lista.arquivos[item.a]?.posto || "(sem posto)";
        switch (campoBusca) {
          case "numero":
            return normalizarNumero(item.v[iNumero]);
          case "descricao":
            return semAcento(texto(item.v[iDescricao]));
          case "local":
            return semAcento(texto(item.v[iLocal]));
          case "posto":
            return semAcento(posto);
          case "pais":
            return textoBuscaPais(paisDe(posto));
          default:
            return `${buscaItens()[i]!} ${textoBuscaPais(paisDe(posto))}`;
        }
      };
      const saida: ItemLista[] = [];
      lista.itens.forEach((item, i) => {
        const posto = lista.arquivos[item.a]?.posto || "(sem posto)";
        if (postoEscolhido && posto !== postoEscolhido) return;
        if (paisEscolhido && (paisDe(posto) || "(não identificado)") !== paisEscolhido) return;
        if (depEscolhida && depDe(item) !== depEscolhida) return;
        if (termos.length) {
          const t = textoDoCampo(item, i);
          if (campoBusca === "numero" ? !t.includes(numeroBuscado) : !termos.every((x) => t.includes(x))) return;
        }
        saida.push(item);
      });
      if (colunaItens !== null) {
        const k = colunaItens;
        saida.sort((x, y) => {
          const a = x.v[k] ?? "";
          const b = y.v[k] ?? "";
          const c = typeof a === "number" && typeof b === "number" ? a - b : COMPARAR(String(a), String(b));
          return ascItens ? c : -c;
        });
      }
      return saida;
    }

    function tabela(): void {
      limparElemento(area);
      const itens = filtrados();
      const totalPaginas = Math.max(1, Math.ceil(itens.length / POR_PAGINA));
      pagina = Math.min(pagina, totalPaginas);
      const limpar = el("button", { classe: "secundario compacto", texto: "Limpar filtros", attrs: { type: "button" } });
      limpar.addEventListener("click", () => {
        busca = "";
        postoEscolhido = "";
        paisEscolhido = "";
        depEscolhida = "";
        pagina = 1;
        desenhar();
      });
      const excel = el("button", { classe: "secundario compacto", texto: "Baixar Excel do que está filtrado", attrs: { type: "button" } });
      excel.addEventListener("click", async () => {
        excel.disabled = true;
        excel.textContent = "Gerando…";
        const blob = await gerarXlsxAbas([
          {
            nome: "Itens",
            cabecalho: ["Posto", "País", "Dependência", ...lista.colunas.map((c) => c.titulo), "Planilha", "Linha", "Abrir"],
            linhas: itens.map((item) => {
              const arq = lista.arquivos[item.a];
              return [
                arq?.posto ?? "",
                paisDe(arq?.posto ?? ""),
                depDe(item),
                ...item.v.map((v) => (typeof v === "number" ? { numero: v } : (v ?? ""))),
                arq ? nomeArquivo(arq.caminho) : "",
                { numero: item.l },
                link(arq?.link ?? null, "Abrir planilha"),
              ];
            }),
          },
        ]);
        baixar(`acervo-${postoEscolhido ? `${chavePosto(postoEscolhido).replace(/ /g, "-")}-` : ""}${new Date().toISOString().slice(0, 10)}.xlsx`, blob);
        excel.disabled = false;
        excel.textContent = "Baixar Excel do que está filtrado";
      });
      area.appendChild(
        el(
          "div",
          { classe: "fotos-barra-contagem", attrs: { "aria-live": "polite" } },
          el(
            "span",
            {},
            el("strong", { texto: formatarNumero(itens.length) }),
            ` ${itens.length === 1 ? "item" : "itens"}`,
            postoEscolhido ? ` em ${postoEscolhido}` : ` em ${formatarNumero(new Set(itens.map((i) => lista.arquivos[i.a]?.posto)).size)} postos${[paisEscolhido, depEscolhida].filter(Boolean).length ? ` (${[paisEscolhido, depEscolhida].filter(Boolean).join(", ")})` : ""}`,
          ),
          el("span", { classe: "acoes" }, itens.length ? excel : null, busca || postoEscolhido || paisEscolhido || depEscolhida ? limpar : null),
        ),
      );
      if (itens.length === 0) {
        area.appendChild(el("div", { classe: "fotos-estado-vazio" }, el("p", { texto: "Nenhum item encontrado com esses filtros." })));
        return;
      }
      const th = (k: number) => {
        const cel = el("th", { attrs: { scope: "col", "aria-sort": colunaItens === k ? (ascItens ? "ascending" : "descending") : "none" } });
        const b = el("button", {
          classe: "th-ordenar",
          texto: `${lista.colunas[k]!.titulo}${colunaItens === k ? (ascItens ? " ▲" : " ▼") : ""}`,
          attrs: { type: "button" },
        });
        b.addEventListener("click", () => {
          if (colunaItens === k) ascItens = !ascItens;
          else {
            colunaItens = k;
            ascItens = true;
          }
          tabela();
        });
        cel.appendChild(b);
        return cel;
      };
      const pag = itens.slice((pagina - 1) * POR_PAGINA, pagina * POR_PAGINA);
      const corpoTabela = el("tbody");
      for (const item of pag) {
        const arq = lista.arquivos[item.a];
        const celulas = exibidas.map((k) => {
          const valor = texto(item.v[k]);
          if (k === iDescricao && arq?.link && valor) {
            return el("td", {}, el("a", { texto: valor, attrs: { href: arq.link, target: "_blank", rel: "noopener", title: `Abrir a planilha no SharePoint (linha ${item.l})` } }));
          }
          return el("td", { classe: valor ? "" : "suave", texto: valor || "—" });
        });
        const todos = el(
          "details",
          { classe: "acervo-campos" },
          el("summary", { texto: "Todos os campos" }),
          el(
            "dl",
            {},
            ...lista.colunas.flatMap((c, k) => (item.v[k] === null || item.v[k] === "" ? [] : [el("dt", { texto: c.titulo }), el("dd", { texto: texto(item.v[k]) })])),
          ),
        );
        const posto = el("button", { classe: "link-botao", texto: arq?.posto ?? "", attrs: { type: "button", title: "Ver só os itens deste posto" } });
        posto.addEventListener("click", () => {
          postoEscolhido = arq?.posto ?? "";
          pagina = 1;
          desenhar();
        });
        corpoTabela.appendChild(
          el(
            "tr",
            {},
            el("td", {}, posto, el("div", { classe: "fotos-sub", texto: [depDe(item), paisDe(arq?.posto ?? ""), `linha ${item.l}`].filter(Boolean).join(" · ") }),
              salvo.soAcervo && iConta >= 0 && iGrupo >= 0 && String(item.v[iConta] ?? "").trim() === "" && String(item.v[iGrupo] ?? "").replace(/\s/g, "") === "44"
                ? el("div", { classe: "etiqueta-situacao situacao-regular", texto: "Conta SIAFI com #N/A: incluído pelo Grupo 44, revisar", attrs: { title: "A Conta SIAFI está vazia ou com erro na planilha; o item entrou porque o Grupo antigo é 44 (acervo)." } })
                : "",
            ),
            ...celulas,
            el(
              "td",
              {},
              arq?.link ? el("a", { classe: "botao secundario compacto", texto: "Planilha ↗", attrs: { href: arq.link, target: "_blank", rel: "noopener", title: `${nomeArquivo(arq.caminho)}, linha ${item.l}` } }) : null,
              todos,
            ),
          ),
        );
      }
      area.append(
        el(
          "div",
          { classe: "tabela-env" },
          el(
            "table",
            { classe: "tabela fotos-tabela acervo-itens" },
            el("thead", {}, el("tr", {}, el("th", { texto: "Posto", attrs: { scope: "col" } }), ...exibidas.map(th), el("th", { texto: "Abrir", attrs: { scope: "col" } }))),
            corpoTabela,
          ),
        ),
        criarPaginacao({
          pagina,
          totalPaginas,
          total: itens.length,
          aoMudarPagina: (n) => {
            pagina = n;
            tabela();
            area.scrollIntoView({ block: "start" });
          },
        }),
      );
    }
    tabela();
  }

  desenhar();
}
