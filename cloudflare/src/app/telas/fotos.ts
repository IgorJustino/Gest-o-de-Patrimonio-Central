import { gerarXlsxAbas } from "../../nucleo/exportacao.js";
import { botaoSalvarFotos } from "./versoes.js";
import {
  INICIO_PADRAO_FOTOS,
  ROTULO_SITUACAO_FOTOS,
  analisarFotos,
  lerListaFotos,
  montarRelatorioFotos,
  type ItemFotos,
  type PostoFotos,
  type ResultadoFotos,
  type SituacaoFotos,
} from "../../nucleo/fotos-ahar.js";
import { lerCsvBruto } from "../../nucleo/leitura.js";
import { semAcento } from "../../nucleo/normalizacao.js";
import { CONFIG_FOTOS_PADRAO, enderecoFavoritoFotos } from "../coleta-fotos.js";
import { cabecalhoPagina, caixaErro, el, envolverTabela, formatarNumero, limparElemento } from "../dom.js";
import type { ContextoApp } from "./comum.js";
import {
  CHAVE_FOTOS,
  abasPostos,
  avisoLocal,
  caixaFavorito,
  dataCurta,
  diasDesde,
  dataHora,
  gravar,
  lerSalvo,
  type FotosSalvas,
} from "./postos-comum.js";

type Filtro = SituacaoFotos | "pendentes" | "conferir" | "todos";
type Coluna = "posto" | "situacao" | "fotos" | "ultima" | "deps" | "fora";

const CHAVE_UI = "central-postos-fotos-ui-v1";
const FILTROS: Filtro[] = ["pendentes", "nao_enviou", "so_antigas", "so_outros", "enviou", "todos"];

function passa(situacao: SituacaoFotos, f: Filtro): boolean {
  if (f === "todos") return true;
  if (f === "pendentes") return situacao !== "enviou";
  if (f === "conferir") return situacao === "so_antigas" || situacao === "so_outros";
  return situacao === f;
}

const CLASSE: Record<SituacaoFotos, string> = {
  enviou: "situacao-boa",
  so_antigas: "situacao-regular",
  so_outros: "situacao-ruim",
  nao_enviou: "situacao-critica",
};
const DICA: Record<SituacaoFotos, string> = {
  enviou: "Enviou ao menos uma foto no período",
  so_antigas: "Há fotos na pasta, mas todas de antes da data escolhida",
  so_outros: "Enviou zip, PDF ou documento, sem fotos soltas: conferir",
  nao_enviou: "Pasta vazia neste período",
};
const GRAVIDADE: Record<SituacaoFotos, number> = { nao_enviou: 0, so_outros: 1, so_antigas: 2, enviou: 3 };

export function renderizarFotos(container: HTMLElement, _ctx: ContextoApp, filtroInicial?: string): void {
  const ui = lerSalvo<{ filtro: Filtro; coluna: Coluna; asc: boolean }>(CHAVE_UI);
  let filtro: Filtro = FILTROS.includes(filtroInicial as Filtro) ? (filtroInicial as Filtro) : (ui?.filtro ?? "pendentes");
  let coluna: Coluna = ui?.coluna ?? "situacao";
  let asc = ui?.asc ?? true;
  let busca = "";
  let soForaPadrao = false;
  let itens: ItemFotos[] | null = null;
  let salvo = lerSalvo<FotosSalvas>(CHAVE_FOTOS);
  let desde = salvo?.desde ?? INICIO_PADRAO_FOTOS;

  const inputArquivo = el("input", { attrs: { type: "file", accept: ".csv", hidden: "hidden" } }) as HTMLInputElement;
  const btnAtualizar = el("button", { classe: "secundario", texto: "Atualizar lista (.csv)", attrs: { type: "button" } });
  const btnExcel = el("button", { texto: "Baixar Excel", attrs: { type: "button" } });
  btnAtualizar.addEventListener("click", () => inputArquivo.click());
  btnExcel.addEventListener("click", () => void baixarExcel());

  const abas = el("div");
  const corpo = el("div");
  const mensagens = el("div", { attrs: { "aria-live": "polite" } });
  container.append(
    cabecalhoPagina("Fotos do AHAR", {
      subtitulo: "Acompanhamento do envio do relatório fotográfico pelos postos no exterior",
      acoes: [btnAtualizar, btnExcel],
    }),
    abas,
    caixaFavorito({
      id: "fotos",
      rotulo: "Verificar fotos do AHAR",
      href: enderecoFavoritoFotos(),
      usar: `Abra o site da CGPH no SharePoint, já conectado, e clique no favorito. Ele lista a pasta "${CONFIG_FOTOS_PADRAO.biblioteca}" e baixa uma lista .csv pequena. Nenhuma foto é baixada.`,
      pronto: "Abra o site da CGPH no SharePoint, clique no favorito e carregue o arquivo .csv abaixo.",
    }),
    mensagens,
    corpo,
    inputArquivo,
  );

  function resultado(): ResultadoFotos | null {
    if (itens) return analisarFotos(itens, desde);
    return salvo?.resultado ?? null;
  }

  function salvarUi(): void {
    gravar(CHAVE_UI, { filtro, coluna, asc });
  }

  function desenhar(): void {
    limparElemento(abas);
    abas.appendChild(abasPostos("fotos"));
    limparElemento(corpo);
    const r = resultado();
    btnAtualizar.style.display = r ? "" : "none";
    btnExcel.style.display = r ? "" : "none";
    if (!r) {
      corpo.appendChild(painelVazio());
      return;
    }
    corpo.append(painelResumo(r), painelLista(r));
  }

  function campoData(): HTMLElement {
    const input = el("input", { attrs: { type: "date", value: desde, title: "CIT nº 127885, de 03/12/2025" } }) as HTMLInputElement;
    if (!itens && salvo) input.disabled = true;
    input.addEventListener("change", () => {
      desde = input.value;
      if (itens && salvo) {
        salvo = { ...salvo, desde, resultado: analisarFotos(itens, desde) };
        gravar(CHAVE_FOTOS, salvo);
      }
      desenhar();
    });
    return el("label", {}, "Contar fotos carregadas a partir de ", input);
  }

  function painelVazio(): HTMLElement {
    const zona = el(
      "div",
      { classe: "zona-soltar", attrs: { tabindex: "0", role: "button", "aria-label": "Carregar a lista .csv das fotos" } },
      el("p", { texto: "Arraste aqui o arquivo fotos-ahar-….csv, ou clique para escolher no computador." }),
      el("span", { classe: "botao secundario compacto", texto: "Selecionar arquivo" }),
    );
    zona.addEventListener("click", () => inputArquivo.click());
    zona.addEventListener("keydown", (e) => {
      if (e.key === "Enter" || e.key === " ") {
        e.preventDefault();
        inputArquivo.click();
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
    return el(
      "section",
      { classe: "painel" },
      el("h2", { texto: "Carregar a lista das embaixadas" }),
      el("p", { classe: "fotos-meta-data" }, campoData()),
      zona,
    );
  }

  function painelResumo(r: ResultadoFotos): HTMLElement {
    const conta = (s: SituacaoFotos) => r.postos.filter((p) => p.situacao === s).length;
    const total = r.postos.length;
    const pct = (x: number) => (total ? `${Math.round((x / total) * 100)}%` : "0%");
    const fotos = r.postos.reduce((s, p) => s + p.fotosPeriodo, 0);
    const fora = r.postos.reduce((s, p) => s + p.foraDoPadrao, 0);
    const kpi = (alvo: Filtro | null, ponto: string, rotulo: string, valor: number, sub: string) => {
      const b = el(
        alvo ? "button" : "div",
        { classe: `fotos-kpi-btn${alvo && alvo === filtro ? " ativo" : ""}`, attrs: alvo ? { type: "button" } : {} },
        el("span", { classe: "kpi-rotulo" }, el("span", { classe: `fotos-ponto ${ponto}`, attrs: { "aria-hidden": "true" } }), rotulo),
        el("span", { classe: "kpi-valor", texto: formatarNumero(valor) }),
        el("span", { classe: "fotos-sub", texto: sub }),
      );
      if (alvo) {
        b.setAttribute("aria-pressed", String(alvo === filtro));
        b.addEventListener("click", () => {
          filtro = alvo;
          salvarUi();
          desenhar();
        });
      }
      return b;
    };
    const limpar = el("button", { classe: "secundario compacto", texto: "Limpar lista salva", attrs: { type: "button" } });
    limpar.addEventListener("click", () => {
      gravar(CHAVE_FOTOS, null);
      salvo = null;
      itens = null;
      desenhar();
    });
    const seg = (s: SituacaoFotos, classe: string) => el("div", { classe: `fotos-seg ${classe}`, attrs: { style: `flex: ${conta(s)} 1 0` } });
    return el(
      "section",
      { classe: "painel fotos-resumo" },
      el(
        "div",
        { classe: "fotos-meta-barra" },
        el("span", {}, "Lista: ", el("strong", { texto: salvo?.arquivo ?? "—" }), salvo ? ` · carregada em ${dataHora(salvo.carregadoEm)}` : ""),
        el("span", { classe: "fotos-meta-data" }, campoData(), salvo ? botaoSalvarFotos(salvo) : "", limpar),
      ),
      !itens && salvo
        ? el("p", { classe: "suave", texto: "Para recalcular com outra data, carregue de novo o arquivo .csv (botão Atualizar lista)." })
        : null,
      el(
        "div",
        { classe: "fotos-kpis" },
        kpi("enviou", "fotos-ponto-ok", "Enviaram", conta("enviou"), `${pct(conta("enviou"))} de ${formatarNumero(total)} postos`),
        kpi("nao_enviou", "fotos-ponto-erro", "Não enviaram", conta("nao_enviou"), `${pct(conta("nao_enviou"))} · pasta vazia`),
        kpi(
          "conferir",
          "fotos-ponto-aviso",
          "Precisam de conferência",
          conta("so_antigas") + conta("so_outros"),
          `${conta("so_antigas")} só antigas · ${conta("so_outros")} só outros arquivos`,
        ),
        kpi(null, "fotos-ponto-destaque", "Fotos no período", fotos, `${formatarNumero(fora)} com nome fora do padrão`),
      ),
      el(
        "div",
        {
          classe: "fotos-barra-prop",
          attrs: {
            role: "img",
            "aria-label": `${conta("enviou")} enviaram, ${conta("so_antigas")} só fotos antigas, ${conta("so_outros")} só outros arquivos, ${conta("nao_enviou")} não enviaram`,
          },
        },
        seg("enviou", "fotos-seg-ok"),
        seg("so_antigas", "fotos-seg-aviso"),
        seg("so_outros", "fotos-seg-ruim"),
        seg("nao_enviou", "fotos-seg-erro"),
      ),
      r.soltos > 0
        ? el("p", { classe: "suave", texto: `Atenção: ${r.soltos} arquivo(s) solto(s) na raiz da biblioteca, fora da pasta de algum posto.` })
        : null,
    );
  }

  function ordenar(lista: PostoFotos[]): PostoFotos[] {
    const valor = (p: PostoFotos): string | number => {
      switch (coluna) {
        case "posto":
          return semAcento(p.posto);
        case "situacao":
          return GRAVIDADE[p.situacao];
        case "fotos":
          return p.fotosPeriodo;
        case "ultima":
          return p.ultima;
        case "deps":
          return p.dependencias.length;
        case "fora":
          return p.foraDoPadrao;
      }
    };
    return [...lista].sort((a, b) => {
      const x = valor(a);
      const y = valor(b);
      const c = x < y ? -1 : x > y ? 1 : 0;
      return (asc ? c : -c) || a.posto.localeCompare(b.posto, "pt-BR");
    });
  }

  function painelLista(r: ResultadoFotos): HTMLElement {
    const conta = (f: Filtro) =>
      r.postos.filter((p) => passa(p.situacao, f)).length;
    const rotulo: Record<Filtro, string> = {
      pendentes: "Pendentes",
      conferir: "Precisam de conferência",
      nao_enviou: "Não enviaram",
      so_antigas: "Só fotos antigas",
      so_outros: "Só outros arquivos",
      enviou: "Enviaram",
      todos: "Todos",
    };
    const segmentos = el("div", { classe: "cmp-segmentado", attrs: { role: "group", "aria-label": "Filtrar postos por situação" } });
    for (const f of FILTROS) {
      const b = el("button", {
        classe: `cmp-seg-btn${f === filtro ? " ativo" : ""}`,
        texto: `${rotulo[f]} (${conta(f)})`,
        attrs: { type: "button", "aria-pressed": String(f === filtro) },
      });
      b.addEventListener("click", () => {
        filtro = f;
        salvarUi();
        desenhar();
      });
      segmentos.appendChild(b);
    }
    const campoBusca = el("input", {
      attrs: { type: "search", placeholder: "Buscar posto ou dependência (ex.: Roma, Chancelaria)…", "aria-label": "Buscar posto", value: busca },
    }) as HTMLInputElement;
    const caixaFora = el("input", { attrs: { type: "checkbox" } }) as HTMLInputElement;
    caixaFora.checked = soForaPadrao;
    caixaFora.addEventListener("change", () => {
      soForaPadrao = caixaFora.checked;
      atualizarTabela();
    });
    const toolbar = el(
      "div",
      { classe: "fotos-toolbar" },
      segmentos,
      campoBusca,
      el("label", { classe: "marcar" }, caixaFora, " Só com nomes fora do padrão"),
    );
    const area = el("div");
    campoBusca.addEventListener("input", () => {
      busca = campoBusca.value;
      atualizarTabela();
    });

    function atualizarTabela(): void {
      limparElemento(area);
      const termo = semAcento(busca);
      const visiveis = ordenar(
        r.postos.filter(
          (p) =>
            passa(p.situacao, filtro) &&
            (!soForaPadrao || p.foraDoPadrao > 0) &&
            (!termo || semAcento(`${p.posto} ${p.dependencias.join(" ")}`).includes(termo)),
        ),
      );
      const temFiltroExtra = busca.trim() !== "" || soForaPadrao;
      const botaoLimpar = () => {
        const btn = el("button", { classe: "secundario compacto", texto: "Limpar filtros", attrs: { type: "button" } });
        btn.addEventListener("click", () => {
          busca = "";
          soForaPadrao = false;
          filtro = "todos";
          salvarUi();
          desenhar();
        });
        return btn;
      };
      const copiar = el("button", { classe: "secundario compacto", texto: "Copiar lista", attrs: { type: "button" } });
      copiar.addEventListener("click", async () => {
        const texto = visiveis.map((p) => `${p.posto}\t${ROTULO_SITUACAO_FOTOS[p.situacao]}\t${p.link}`).join("\n");
        try {
          await navigator.clipboard.writeText(texto);
          copiar.textContent = "Copiado ✓";
        } catch {
          copiar.textContent = "Não foi possível copiar";
        }
        setTimeout(() => (copiar.textContent = "Copiar lista"), 2500);
      });
      copiar.title = "Copia posto, situação e link da pasta dos postos mostrados, para colar num e-mail ou planilha";
      area.appendChild(
        el(
          "div",
          { classe: "fotos-barra-contagem", attrs: { "aria-live": "polite" } },
          el("span", {}, "Mostrando ", el("strong", { texto: formatarNumero(visiveis.length) }), ` de ${formatarNumero(r.postos.length)} postos`),
          el("span", { classe: "acoes" }, visiveis.length > 0 ? copiar : null, temFiltroExtra || filtro !== "todos" ? botaoLimpar() : null),
        ),
      );
      if (visiveis.length === 0) {
        const tudoEnviado = filtro === "pendentes" && !temFiltroExtra;
        area.appendChild(
          el(
            "div",
            { classe: "fotos-estado-vazio" },
            el("p", { texto: tudoEnviado ? "Todos os postos enviaram fotos no período escolhido." : "Nenhum posto corresponde aos filtros atuais." }),
            tudoEnviado ? null : botaoLimpar(),
          ),
        );
        return;
      }
      const th = (c: Coluna | null, texto: string, num = false) => {
        const cel = el("th", { classe: num ? "num" : "", attrs: { scope: "col" } });
        if (!c) {
          cel.textContent = texto;
          return cel;
        }
        cel.setAttribute("aria-sort", c === coluna ? (asc ? "ascending" : "descending") : "none");
        const b = el("button", { classe: "th-ordenar", texto: `${texto}${c === coluna ? (asc ? " ▲" : " ▼") : ""}`, attrs: { type: "button" } });
        b.addEventListener("click", () => {
          if (coluna === c) asc = !asc;
          else {
            coluna = c;
            asc = c === "posto" || c === "situacao";
          }
          salvarUi();
          atualizarTabela();
        });
        cel.appendChild(b);
        return cel;
      };
      const tabela = el(
        "table",
        { classe: "tabela fotos-tabela" },
        el(
          "thead",
          {},
          el(
            "tr",
            {},
            th("posto", "Posto"),
            th("situacao", "Situação"),
            th("fotos", "Fotos no período", true),
            th("ultima", "Último envio"),
            th("deps", "Dependências"),
            th("fora", "Fora do padrão", true),
            th(null, "Pasta"),
          ),
        ),
        el(
          "tbody",
          {},
          ...visiveis.map((p) => {
            const sub = [
              p.fotosAntigas ? `${formatarNumero(p.fotosAntigas)} ${p.fotosAntigas === 1 ? "foto antiga" : "fotos antigas"}` : "",
              p.outrosPeriodo ? `${formatarNumero(p.outrosPeriodo)} ${p.outrosPeriodo === 1 ? "outro arquivo" : "outros arquivos"}` : "",
            ].filter((t) => t);
            const fora = el("td", { classe: "num" });
            if (p.foraDoPadrao > 0) {
              fora.appendChild(el("span", { classe: "etiqueta-situacao situacao-regular", texto: formatarNumero(p.foraDoPadrao) }));
              fora.title = `Exemplos: ${p.exemplosForaDoPadrao.join(", ")}`;
            } else fora.appendChild(el("span", { classe: "suave", texto: "—" }));
            return el(
              "tr",
              {},
              el(
                "td",
                {},
                p.link
                  ? el("a", { classe: "fotos-posto-nome", texto: p.posto, attrs: { href: p.link, target: "_blank", rel: "noopener", title: "Abrir a pasta de fotos do posto no SharePoint" } })
                  : el("div", { classe: "fotos-posto-nome", texto: p.posto }),
                sub.length ? el("div", { classe: "fotos-sub", texto: sub.join(" · ") }) : null),
              el("td", {}, el("span", { classe: `etiqueta-situacao ${CLASSE[p.situacao]}`, texto: ROTULO_SITUACAO_FOTOS[p.situacao], attrs: { title: DICA[p.situacao] } })),
              el("td", { classe: `num${p.fotosPeriodo ? "" : " suave"}`, texto: formatarNumero(p.fotosPeriodo) }),
              el(
                "td",
                { classe: "cel-data" },
                dataCurta(p.ultima),
                p.ultima ? el("div", { classe: "fotos-sub", texto: diasDesde(p.ultima) }) : null,
                p.primeira && p.primeira.slice(0, 10) !== p.ultima.slice(0, 10) ? el("div", { classe: "fotos-sub", texto: `1º envio: ${dataCurta(p.primeira)}` }) : null,
              ),
              el(
                "td",
                {},
                p.dependencias.length
                  ? el("div", { classe: "fotos-deps" }, ...p.dependencias.map((d) => el("span", { classe: "etiqueta-fonte", texto: d })))
                  : el("span", { classe: "suave", texto: "—" }),
              ),
              fora,
              el(
                "td",
                {},
                p.link
                  ? el("a", {
                      classe: "botao secundario compacto fotos-btn-pasta",
                      texto: "Abrir pasta ↗",
                      attrs: { href: p.link, target: "_blank", rel: "noopener noreferrer", "aria-label": `Abrir a pasta de ${p.posto} no SharePoint (abre em nova aba)` },
                    })
                  : "—",
              ),
            );
          }),
        ),
      );
      area.appendChild(envolverTabela(tabela));
    }

    atualizarTabela();
    return el("section", { classe: "painel" }, el("h2", { texto: "Lista das embaixadas" }), toolbar, area);
  }

  async function baixarExcel(): Promise<void> {
    const r = resultado();
    if (!r) return;
    btnExcel.disabled = true;
    btnExcel.setAttribute("aria-busy", "true");
    btnExcel.textContent = "Gerando Excel…";
    try {
      const blob = await gerarXlsxAbas(montarRelatorioFotos(r, new Date().toLocaleString("pt-BR")));
      const url = URL.createObjectURL(blob);
      const a = el("a", { attrs: { href: url, download: `fotos-ahar-verificacao-${new Date().toISOString().slice(0, 10)}.xlsx` } });
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 60_000);
    } catch (erro) {
      mensagens.appendChild(caixaErro(erro instanceof Error ? erro.message : "Erro ao gerar o Excel."));
    } finally {
      btnExcel.disabled = false;
      btnExcel.removeAttribute("aria-busy");
      btnExcel.textContent = "Baixar Excel";
    }
  }

  async function abrir(arquivo: File | undefined): Promise<void> {
    if (!arquivo) return;
    limparElemento(mensagens);
    mensagens.appendChild(el("p", { classe: "suave", attrs: { role: "status" }, texto: "Lendo a lista de pastas e arquivos…" }));
    try {
      const linhas = lerCsvBruto(new Uint8Array(await arquivo.arrayBuffer())).map((l) => l.celulas);
      const novos = lerListaFotos(linhas);
      itens = novos;
      salvo = { arquivo: arquivo.name, carregadoEm: new Date().toISOString(), desde, resultado: analisarFotos(novos, desde) };
      gravar(CHAVE_FOTOS, salvo);
      limparElemento(mensagens);
      desenhar();
    } catch (erro) {
      // Uma lista boa já carregada continua na tela.
      limparElemento(mensagens);
      mensagens.appendChild(
        caixaErro(
          `${erro instanceof Error ? erro.message : "Não foi possível ler o arquivo."} Confira se o arquivo foi baixado pelo favorito "Verificar fotos do AHAR".`,
        ),
      );
    } finally {
      inputArquivo.value = "";
    }
  }

  inputArquivo.addEventListener("change", () => void abrir(inputArquivo.files?.[0]));
  container.insertBefore(avisoLocal(), abas.nextSibling);
  desenhar();
}
