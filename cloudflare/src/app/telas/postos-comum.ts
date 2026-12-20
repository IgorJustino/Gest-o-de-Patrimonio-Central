// Peças comuns da área "Postos no exterior": abas internas, o componente de instalação dos
// favoritos do SharePoint e o que fica guardado no navegador (só resumos, nunca planilhas).
import type { ResumoConsolidacao } from "../../nucleo/consolidacao.js";
import type { ResultadoFotos } from "../../nucleo/fotos-ahar.js";
import { contarBaixados, type ListaAcervo, type SituacaoItens } from "../../nucleo/lista-acervo.js";
import { el } from "../dom.js";

export type AbaPostos = "visao" | "painel" | "acervo" | "fotos" | "consolidar" | "versoes";

export const CHAVE_FOTOS = "central-postos-fotos-ultimo-v1";
export const CHAVE_CONSOLIDAR = "central-postos-consolidar-ultimo-v1";
/** Chave no IndexedDB (armazem-local) da lista do acervo da última consolidação. */
export const CHAVE_LISTA = "lista-acervo-v1";
/** A lista da consolidação anterior, guardada sozinha a cada nova consolidação, para mostrar o que mudou. */
export const CHAVE_LISTA_ANTERIOR = "lista-acervo-anterior-v1";

export interface FotosSalvas {
  arquivo: string;
  carregadoEm: string;
  desde: string;
  resultado: ResultadoFotos;
}

export interface ConsolidacaoSalva {
  geradoEm: string;
  arquivo: string;
  soAtivos: boolean;
  soAcervo: boolean;
  resumo: ResumoConsolidacao;
}

export interface ListaSalva {
  geradoEm: string;
  arquivo: string;
  soAtivos: boolean;
  soAcervo: boolean;
  lista: ListaAcervo;
}

const CHAVE_SITUACAO = "central-postos-situacao-itens-v1";

/** Ativos, baixados ou todos: a escolha vale para o Painel e a Lista do acervo. */
export function situacaoItens(): SituacaoItens {
  const s = lerSalvo<SituacaoItens>(CHAVE_SITUACAO);
  return s === "baixados" || s === "todos" ? s : "ativos";
}

/** Seletor Ativos / Baixados / Todos; só aparece quando a lista tem bens baixados. */
export function seletorSituacao(lista: ListaAcervo, aoMudar: () => void): HTMLElement | null {
  const baixados = contarBaixados(lista);
  if (baixados === 0) return null;
  const atual = situacaoItens();
  const grupo = el("div", { classe: "cmp-segmentado", attrs: { role: "group", "aria-label": "Situação dos bens" } });
  const opcoes: Array<[SituacaoItens, string]> = [
    ["ativos", `Ativos (${(lista.itens.length - baixados).toLocaleString("pt-BR")})`],
    ["baixados", `Baixados (${baixados.toLocaleString("pt-BR")})`],
    ["todos", `Todos (${lista.itens.length.toLocaleString("pt-BR")})`],
  ];
  for (const [s, rotulo] of opcoes) {
    const b = el("button", { classe: `cmp-seg-btn${s === atual ? " ativo" : ""}`, texto: rotulo, attrs: { type: "button", "aria-pressed": String(s === atual) } });
    b.addEventListener("click", () => {
      if (s === atual) return;
      gravar(CHAVE_SITUACAO, s);
      aoMudar();
    });
    grupo.appendChild(b);
  }
  return grupo;
}

export function lerSalvo<T>(chave: string): T | null {
  try {
    const bruto = localStorage.getItem(chave);
    return bruto ? (JSON.parse(bruto) as T) : null;
  } catch {
    return null;
  }
}

export function gravar(chave: string, valor: unknown): void {
  try {
    if (valor === null) localStorage.removeItem(chave);
    else localStorage.setItem(chave, JSON.stringify(valor));
  } catch {
    // Navegador sem espaço ou em modo restrito: a tela continua funcionando, só não lembra.
  }
}

export function pendentesFotos(): number | null {
  const salvo = lerSalvo<FotosSalvas>(CHAVE_FOTOS);
  return salvo ? salvo.resultado.postos.filter((p) => p.situacao !== "enviou").length : null;
}

export function abasPostos(ativa: AbaPostos): HTMLElement {
  const pendentes = pendentesFotos();
  const aba = (id: AbaPostos, href: string, texto: string, selo?: string) => {
    const a = el("a", { classe: `postos-aba${id === ativa ? " ativo" : ""}`, attrs: { href } }, texto);
    if (id === ativa) a.setAttribute("aria-current", "page");
    if (selo) a.appendChild(el("span", { classe: "postos-aba-badge", texto: selo }));
    return a;
  };
  return el(
    "div",
    {},
    trilha([["Início", "#/"], ["CGPH", "#/cgph"], ["Postos no exterior", null]]),
    el(
      "nav",
      { classe: "postos-abas", attrs: { "aria-label": "Seções de Postos no exterior" } },
      aba("visao", "#/postos", "Visão geral"),
      aba("painel", "#/postos/painel", "Painel"),
      aba("acervo", "#/postos/acervo", "Lista do acervo"),
      aba("fotos", "#/postos/fotos", "Fotos AHAR", pendentes ? `${pendentes} pendentes` : undefined),
      aba("consolidar", "#/postos/consolidar", "Consolidar inventários"),
      aba("versoes", "#/postos/versoes", "Versões salvas"),
    ),
  );
}

/** Caminho de volta: Início › Departamento › Tela. O último item (sem link) é onde se está. */
export function trilha(passos: Array<[string, string | null]>): HTMLElement {
  const nav = el("nav", { classe: "trilha", attrs: { "aria-label": "Você está em" } });
  passos.forEach(([texto, href], i) => {
    if (i > 0) nav.appendChild(el("span", { texto: "›", attrs: { "aria-hidden": "true" } }));
    nav.appendChild(href ? el("a", { texto, attrs: { href } }) : el("span", { texto, attrs: { "aria-current": "page" } }));
  });
  return nav;
}

export function avisoLocal(): HTMLElement {
  return el(
    "div",
    { classe: "postos-aviso-local", attrs: { role: "note" } },
    el("span", { classe: "postos-aviso-icone", texto: "🔒", attrs: { "aria-hidden": "true" } }),
    el("span", {
      texto: "Os arquivos carregados nesta área são lidos só neste navegador: nada é enviado para fora do seu computador.",
    }),
  );
}

/**
 * Versão de cada favorito. Aumente quando o código do favorito mudar de comportamento: as
 * instruções voltam a aparecer para quem marcou "já instalei". (O texto do favorito sai do build
 * e muda a cada publicação, por isso não serve de versão.)
 */
const VERSAO_FAVORITO: Record<string, string> = { consolidar: "2", fotos: "2" };

function versaoDe(id: string): string {
  return VERSAO_FAVORITO[id] ?? "1";
}

export interface OpcoesFavorito {
  /** Identificador curto, usado na chave do navegador. */
  id: string;
  rotulo: string;
  href: string;
  /** Passo 3: o que fazer no SharePoint. */
  usar: string;
  /** Texto do estado recolhido, depois de "Favorito … instalado." */
  pronto: string;
  /** Bloco extra no fim (ex.: alternativa sem favorito). */
  extra?: HTMLElement;
  /** Avisado quando o estado instalado muda. */
  aoMudar?: (instalado: boolean) => void;
}

export function favoritoInstalado(id: string, href: string): boolean {
  const salvo = lerSalvo<{ instalado: boolean; versao: string }>(`central-postos-fav-${id}-v1`);
  return Boolean(salvo?.instalado && salvo.versao === versaoDe(id) && href);
}

/** Componente único de instalação de um favorito do SharePoint, com o estado "já instalei". */
export function caixaFavorito(o: OpcoesFavorito): HTMLElement {
  const chave = `central-postos-fav-${o.id}-v1`;
  const versao = versaoDe(o.id);
  const raiz = el("div");

  const salvar = (instalado: boolean) => {
    gravar(chave, { instalado, versao });
    desenhar();
    o.aoMudar?.(instalado);
  };

  function desenhar(): void {
    raiz.replaceChildren();
    const salvo = lerSalvo<{ instalado: boolean; versao: string }>(chave);
    const desatualizado = Boolean(salvo?.instalado && salvo.versao !== versao);
    if (salvo?.instalado && !desatualizado) {
      const reabrir = el("button", {
        classe: "secundario compacto",
        texto: "Mostrar instruções / reinstalar",
        attrs: { type: "button" },
      });
      reabrir.addEventListener("click", () => salvar(false));
      raiz.appendChild(
        el(
          "section",
          { classe: "painel fav-barra-pronta", attrs: { "aria-label": "Favorito do SharePoint instalado" } },
          el(
            "div",
            { classe: "fav-pronta-texto" },
            el("span", { classe: "fav-check-ok", texto: "✓", attrs: { "aria-hidden": "true" } }),
            el("span", {}, el("strong", { texto: `Favorito "${o.rotulo}" instalado.` }), ` ${o.pronto}`),
          ),
          reabrir,
        ),
      );
      return;
    }

    const pilula = el(
      "a",
      { classe: "fav-pilula", attrs: { href: o.href, draggable: "true", title: "Segure e arraste para a barra de favoritos" } },
      el("span", { classe: "fav-grip", texto: "⋮⋮", attrs: { "aria-hidden": "true" } }),
      el("span", { texto: o.rotulo }),
    );
    const avisoClique = el("div", {
      classe: "aviso fav-aviso-clique",
      attrs: { role: "status", "aria-live": "polite" },
      texto: `Este botão não funciona com clique aqui: segure o botão esquerdo do mouse sobre "${o.rotulo}" e arraste até a barra de favoritos, no topo do navegador.`,
    });
    avisoClique.hidden = true;
    pilula.addEventListener("click", (e) => {
      e.preventDefault();
      avisoClique.hidden = false;
    });
    const ja = el("button", { classe: "secundario compacto fav-btn-ja", texto: "Já tenho instalado", attrs: { type: "button" } });
    ja.addEventListener("click", () => salvar(true));
    const marcar = el("input", { attrs: { type: "checkbox" } }) as HTMLInputElement;
    marcar.addEventListener("change", () => marcar.checked && salvar(true));
    const kbd = (t: string) => el("kbd", { classe: "fav-kbd", texto: t });
    const passo = (n: number, titulo: string, ...corpo: Array<Node | string>) =>
      el(
        "li",
        { classe: "fav-passo" },
        el("span", { classe: "fav-passo-num", texto: String(n), attrs: { "aria-hidden": "true" } }),
        el("div", { classe: "fav-passo-corpo" }, el("strong", { texto: titulo }), ...corpo),
      );

    raiz.appendChild(
      el(
        "section",
        { classe: "painel fav-caixa" },
        el(
          "div",
          { classe: "fav-topo" },
          el(
            "div",
            {},
            el("h2", { texto: "Coletar no SharePoint" }),
            el("p", {
              classe: "suave",
              texto: desatualizado
                ? "Há uma versão nova deste favorito: arraste de novo para atualizar (pode apagar o antigo)."
                : "Você só precisa instalar o favorito uma vez neste navegador.",
            }),
          ),
          ja,
        ),
        el(
          "ol",
          { classe: "fav-passos" },
          passo(1, "Mostre a barra de favoritos", el("p", {}, "Se ela estiver escondida, aperte ", kbd("Ctrl"), " + ", kbd("Shift"), " + ", kbd("B"), ".")),
          passo(2, "Arraste este botão até a barra", pilula, el("span", { classe: "fav-dica-arraste", texto: "Segure com o mouse e solte lá em cima" })),
          passo(3, "Use no SharePoint", el("p", { texto: o.usar })),
        ),
        avisoClique,
        el(
          "details",
          { classe: "fav-ajuda" },
          el("summary", { texto: "Não consegue arrastar? Adicione sem arrastar" }),
          el(
            "ol",
            { classe: "fav-ajuda-lista" },
            el("li", {}, "Clique com o botão direito em ", el("strong", { texto: `"${o.rotulo}"` }), " e escolha ", el("strong", { texto: "Copiar endereço do link" }), "."),
            el("li", {}, "Clique com o botão direito na barra de favoritos e escolha ", el("strong", { texto: "Adicionar página" }), " (ou Adicionar favorito)."),
            el("li", {}, "Em Nome, escreva ", el("em", { texto: o.rotulo }), "; em URL, cole o endereço copiado e salve."),
          ),
        ),
        o.extra ?? null,
        el(
          "div",
          { classe: "fav-rodape" },
          el("label", { classe: "marcar" }, marcar, " Já instalei este favorito (recolher as instruções nas próximas visitas)"),
        ),
      ),
    );
  }

  desenhar();
  return raiz;
}

export function dataHora(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return `${d.toLocaleDateString("pt-BR")} às ${d.toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" })}`;
}

export function dataCurta(iso: string): string {
  return iso ? `${iso.slice(8, 10)}/${iso.slice(5, 7)}/${iso.slice(0, 4)}` : "—";
}

/** "hoje", "há 3 dias", "há 5 meses": quanto tempo desde a data (ISO). */
export function diasDesde(iso: string, agora = new Date()): string {
  const d = new Date(iso);
  if (!iso || Number.isNaN(d.getTime())) return "";
  const dias = Math.floor((agora.getTime() - d.getTime()) / 86_400_000);
  if (dias <= 0) return "hoje";
  if (dias === 1) return "há 1 dia";
  if (dias < 60) return `há ${dias} dias`;
  const meses = Math.floor(dias / 30.4);
  if (meses < 24) return `há ${meses} meses`;
  return `há ${Math.floor(dias / 365)} anos`;
}
