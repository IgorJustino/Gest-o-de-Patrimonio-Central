import { gerarXlsxAbas } from "../../nucleo/exportacao.js";
import {
  INICIO_PADRAO_FOTOS,
  ROTULO_SITUACAO_FOTOS,
  analisarFotos,
  lerListaFotos,
  montarRelatorioFotos,
  type ItemFotos,
  type ResultadoFotos,
  type SituacaoFotos,
} from "../../nucleo/fotos-ahar.js";
import { lerCsvBruto } from "../../nucleo/leitura.js";
import { CONFIG_FOTOS_PADRAO, enderecoFavoritoFotos } from "../coleta-fotos.js";
import { cabecalhoPagina, caixaErro, el, envolverTabela, formatarNumero, limparElemento } from "../dom.js";
import type { ContextoApp } from "./comum.js";

const CLASSE: Record<SituacaoFotos, string> = {
  enviou: "situacao-boa",
  so_antigas: "situacao-regular",
  so_outros: "situacao-regular",
  nao_enviou: "situacao-critica",
};

function dataCurta(iso: string): string {
  return iso ? `${iso.slice(8, 10)}/${iso.slice(5, 7)}/${iso.slice(0, 4)}` : "—";
}

export function renderizarFotos(container: HTMLElement, _ctx: ContextoApp): void {
  container.appendChild(
    cabecalhoPagina("Fotos do AHAR", {
      subtitulo: "Quais postos enviaram e quais não enviaram as fotos do relatório fotográfico do acervo",
    }),
  );

  const favorito = el("a", {
    classe: "botao-favorito",
    texto: "Verificar fotos do AHAR",
    attrs: { href: enderecoFavoritoFotos(), title: "Arraste para a barra de favoritos" },
  });
  const avisoFavorito = el("p", {
    classe: "aviso",
    texto: "Este botão não funciona aqui: arraste-o para a barra de favoritos e clique nele quando estiver no site da CGPH no SharePoint.",
  });
  avisoFavorito.hidden = true;
  favorito.addEventListener("click", (e) => {
    e.preventDefault();
    avisoFavorito.hidden = false;
  });
  container.appendChild(
    el(
      "section",
      { classe: "painel" },
      el("h2", { texto: "1. Listar a pasta das fotos" }),
      el(
        "ol",
        {},
        el("li", {}, "Arraste o botão abaixo para a barra de favoritos (uma vez só)."),
        el("li", {}, "Abra o site da CGPH no SharePoint, já logado, e clique no favorito."),
        el(
          "li",
          {},
          `Ele lista as pastas e os nomes dos arquivos da biblioteca "${CONFIG_FOTOS_PADRAO.biblioteca}" e baixa um arquivo .csv pequeno. Nenhuma foto é baixada.`,
        ),
      ),
      el("p", {}, favorito),
      avisoFavorito,
    ),
  );

  const inputData = el("input", { attrs: { type: "date", value: INICIO_PADRAO_FOTOS } }) as HTMLInputElement;
  const inputArquivo = el("input", { attrs: { type: "file", accept: ".csv", hidden: "hidden" } }) as HTMLInputElement;
  const zona = el(
    "div",
    { classe: "zona-soltar" },
    el("p", { texto: "Arraste aqui o arquivo fotos-ahar-….csv, ou clique para selecionar." }),
    el("button", { classe: "secundario compacto", texto: "Selecionar arquivo", attrs: { type: "button" } }),
  );
  const resultado = el("div");
  container.appendChild(
    el(
      "section",
      { classe: "painel" },
      el("h2", { texto: "2. Ver quem enviou" }),
      el("p", {}, el("label", {}, "Contar fotos carregadas a partir de ", inputData)),
      zona,
      inputArquivo,
      resultado,
    ),
  );

  let itens: ItemFotos[] | null = null;
  let filtro: SituacaoFotos | "pendentes" | "todos" = "pendentes";

  function mostrar(): void {
    limparElemento(resultado);
    if (!itens) return;
    const r = analisarFotos(itens, inputData.value);
    const conta = (s: SituacaoFotos) => r.postos.filter((p) => p.situacao === s).length;
    const botoes: Array<[typeof filtro, string]> = [
      ["pendentes", `Pendentes (${r.postos.length - conta("enviou")})`],
      ["nao_enviou", `Não enviaram (${conta("nao_enviou")})`],
      ["so_antigas", `Só fotos antigas (${conta("so_antigas")})`],
      ["so_outros", `Só outros arquivos (${conta("so_outros")})`],
      ["enviou", `Enviaram (${conta("enviou")})`],
      ["todos", `Todos (${r.postos.length})`],
    ];
    const barra = el("div", { classe: "acoes" });
    for (const [valor, texto] of botoes) {
      const b = el("button", {
        classe: valor === filtro ? "compacto" : "secundario compacto",
        texto,
        attrs: { type: "button" },
      });
      b.addEventListener("click", () => {
        filtro = valor;
        mostrar();
      });
      barra.appendChild(b);
    }
    const btnExcel = el("button", { texto: "Baixar lista (Excel)", attrs: { type: "button" } });
    btnExcel.addEventListener("click", () => void baixarExcel(r, btnExcel));
    barra.appendChild(btnExcel);

    const visiveis = r.postos.filter((p) =>
      filtro === "todos" ? true : filtro === "pendentes" ? p.situacao !== "enviou" : p.situacao === filtro,
    );
    const tabela = el(
      "table",
      { classe: "tabela" },
      el(
        "thead",
        {},
        el(
          "tr",
          {},
          ...["Posto", "Situação", "Fotos no período", "Último envio", "Dependências", "Nomes fora do padrão", "Pasta"].map((t) =>
            el("th", { texto: t }),
          ),
        ),
      ),
      el(
        "tbody",
        {},
        ...visiveis.map((p) =>
          el(
            "tr",
            {},
            el("td", { texto: p.posto }),
            el("td", {}, el("span", { classe: `etiqueta-situacao ${CLASSE[p.situacao]}`, texto: ROTULO_SITUACAO_FOTOS[p.situacao] })),
            el("td", { texto: formatarNumero(p.fotosPeriodo) }),
            el("td", { texto: dataCurta(p.ultima) }),
            el("td", { texto: p.dependencias.join(", ") || "—" }),
            el("td", { texto: p.foraDoPadrao ? formatarNumero(p.foraDoPadrao) : "—" }),
            el(
              "td",
              {},
              p.link ? el("a", { texto: "Abrir pasta", attrs: { href: p.link, target: "_blank", rel: "noopener" } }) : "—",
            ),
          ),
        ),
      ),
    );
    resultado.append(
      el("p", {
        texto:
          `${formatarNumero(r.postos.length)} postos · ${formatarNumero(conta("enviou"))} enviaram · ` +
          `${formatarNumero(conta("nao_enviou"))} não enviaram · ` +
          `${formatarNumero(r.postos.reduce((s, p) => s + p.fotosPeriodo, 0))} fotos no período`,
      }),
      barra,
      envolverTabela(tabela),
    );
  }

  async function baixarExcel(r: ResultadoFotos, btn: HTMLButtonElement): Promise<void> {
    btn.disabled = true;
    try {
      const blob = await gerarXlsxAbas(montarRelatorioFotos(r, new Date().toLocaleString("pt-BR")));
      const url = URL.createObjectURL(blob);
      const a = el("a", { attrs: { href: url, download: `fotos-ahar-verificacao-${new Date().toISOString().slice(0, 10)}.xlsx` } });
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 60_000);
    } catch (erro) {
      resultado.appendChild(caixaErro(erro instanceof Error ? erro.message : "Erro ao gerar o Excel."));
    } finally {
      btn.disabled = false;
    }
  }

  async function abrir(arquivo: File | undefined): Promise<void> {
    if (!arquivo) return;
    try {
      const linhas = lerCsvBruto(new Uint8Array(await arquivo.arrayBuffer())).map((l) => l.celulas);
      itens = lerListaFotos(linhas);
      mostrar();
    } catch (erro) {
      itens = null;
      limparElemento(resultado);
      resultado.appendChild(caixaErro(erro instanceof Error ? erro.message : "Não foi possível ler o arquivo."));
    } finally {
      inputArquivo.value = "";
    }
  }

  inputData.addEventListener("change", mostrar);
  zona.addEventListener("click", () => inputArquivo.click());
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
  inputArquivo.addEventListener("change", () => void abrir(inputArquivo.files?.[0]));
}
