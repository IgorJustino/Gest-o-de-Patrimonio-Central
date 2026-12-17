import { semAcento } from "../nucleo/normalizacao.js";

export type FilhoDom = Node | string | number | null | undefined | false;

export function el<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  opcoes: {
    classe?: string;
    texto?: string;
    attrs?: Record<string, string>;
  } = {},
  ...filhos: FilhoDom[]
): HTMLElementTagNameMap[K] {
  const elemento = document.createElement(tag);
  if (opcoes.classe) {
    elemento.className = opcoes.classe;
  }
  if (opcoes.texto !== undefined) {
    elemento.textContent = opcoes.texto;
  }
  if (opcoes.attrs) {
    for (const [chave, valor] of Object.entries(opcoes.attrs)) {
      elemento.setAttribute(chave, valor);
    }
  }
  for (const filho of filhos) {
    if (filho === null || filho === undefined || filho === false) continue;
    if (typeof filho === "string" || typeof filho === "number") {
      elemento.appendChild(document.createTextNode(String(filho)));
    } else {
      elemento.appendChild(filho);
    }
  }
  return elemento;
}

export function limparElemento(elemento: HTMLElement): void {
  while (elemento.firstChild) {
    elemento.removeChild(elemento.firstChild);
  }
}

export function caixaAviso(texto: string): HTMLElement {
  return el("div", { classe: "aviso", texto });
}

export function caixaErro(texto: string): HTMLElement {
  return el("div", { classe: "erro-caixa", texto });
}

export function etiquetaSituacao(valor: string): HTMLElement {
  const texto = valor.trim();
  if (!texto) {
    return el("span", { classe: "situacao-vazia" });
  }
  const norm = semAcento(texto);
  let variante = "situacao-outra";
  if (
    norm === "bom" ||
    norm === "boa" ||
    norm === "otimo" ||
    norm === "otima" ||
    norm === "novo" ||
    norm === "nova"
  ) {
    variante = "situacao-boa";
  } else if (norm === "regular") {
    variante = "situacao-regular";
  } else if (norm === "ruim") {
    variante = "situacao-ruim";
  } else if (
    norm === "pessimo" ||
    norm === "pessima" ||
    norm === "inservivel" ||
    norm === "irrecuperavel"
  ) {
    variante = "situacao-critica";
  }
  return el("span", { classe: `etiqueta-situacao ${variante}`, texto });
}

export function formatarNumero(valor: number): string {
  return valor.toLocaleString("pt-BR");
}

export function formatarData(iso: string | null | undefined): string {
  if (!iso) return "—";
  const data = new Date(iso);
  if (Number.isNaN(data.getTime())) return iso;
  return data.toLocaleString("pt-BR", {
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  });
}

export function criarPaginacao(opcoes: {
  pagina: number;
  totalPaginas: number;
  total: number;
  aoMudarPagina: (novaPagina: number) => void;
  aoExportar?: () => void;
}): HTMLElement {
  const { pagina, totalPaginas, total, aoMudarPagina, aoExportar } = opcoes;
  const barra = el("div", { classe: "paginacao" });
  barra.appendChild(
    el("span", {
      classe: "suave",
      texto: `${formatarNumero(total)} resultado(s) · página ${pagina} de ${totalPaginas}`,
    }),
  );

  if (pagina > 1) {
    const btnAnt = el("button", {
      classe: "secundario",
      texto: "← anterior",
      attrs: { type: "button" },
    });
    btnAnt.addEventListener("click", () => aoMudarPagina(pagina - 1));
    barra.appendChild(btnAnt);
  }

  if (pagina < totalPaginas) {
    const btnProx = el("button", {
      classe: "secundario",
      texto: "próxima →",
      attrs: { type: "button" },
    });
    btnProx.addEventListener("click", () => aoMudarPagina(pagina + 1));
    barra.appendChild(btnProx);
  }

  if (total > 0 && aoExportar) {
    const btnExp = el("button", {
      classe: "secundario",
      texto: "Exportar Excel",
      attrs: { type: "button" },
    });
    btnExp.addEventListener("click", aoExportar);
    barra.appendChild(btnExp);
  }

  return barra;
}
