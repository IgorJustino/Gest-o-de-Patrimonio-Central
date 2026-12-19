// Verificação do relatório fotográfico do AHAR: a partir da lista de pastas e arquivos da
// biblioteca de fotos (gerada pelo favorito "Verificar fotos do AHAR"), diz quais postos
// enviaram fotos no período e quais não, com o link da pasta de cada um.

import type { AbaXlsx, CelulaEspecial } from "./exportacao.js";

export const VERSAO_FOTOS = "1.0.0";
/** Início padrão do período: a CIT nº 127885, que pediu o relatório, é de 03/12/2025. */
export const INICIO_PADRAO_FOTOS = "2025-12-01";

const IMAGEM = /\.(jpe?g|jfif|png|heic|heif|gif|webp|tiff?|bmp)$/i;
/** Arquivos de sistema que não contam como envio. */
const LIXO = /(^|\/)(thumbs\.db|\.ds_store|desktop\.ini)$|\.(lnk|tmp)$|(^|\/)~\$/i;
/** Padrão de nome das orientações: AHAR.Cidade-Tipo-Dependência.Número[b…].jpg */
const PADRAO_NOME = /^AHAR\.[^.]+?-(E|CG|D|EF|ER|EC|C|VC)-(CH|RO|IGR)[.-]\d+[b-z]?\.(jpe?g|png)$/i;

export interface ItemFotos {
  tipo: "pasta" | "arquivo";
  /** Caminho dentro da biblioteca: "Roma (E)/Chancelaria/AHAR.Roma-E-CH.1.jpg". */
  caminho: string;
  criado: string;
  modificado: string;
  link: string;
}

export type SituacaoFotos = "enviou" | "so_antigas" | "so_outros" | "nao_enviou";

export const ROTULO_SITUACAO_FOTOS: Record<SituacaoFotos, string> = {
  enviou: "Enviou",
  so_antigas: "Só fotos antigas",
  so_outros: "Só outros arquivos (zip, pdf…)",
  nao_enviou: "Não enviou",
};

export interface PostoFotos {
  posto: string;
  link: string;
  situacao: SituacaoFotos;
  /** Fotos enviadas no período. */
  fotosPeriodo: number;
  /** Fotos de antes do período. */
  fotosAntigas: number;
  /** Arquivos que não são foto (zip, pdf, docx…), no período. */
  outrosPeriodo: number;
  primeira: string;
  ultima: string;
  /** Subpastas com fotos no período (ex.: Chancelaria, Residência). */
  dependencias: string[];
  /** Fotos do período com nome fora do padrão das orientações. */
  foraDoPadrao: number;
  exemplosForaDoPadrao: string[];
}

export interface ResultadoFotos {
  versao: string;
  desde: string;
  postos: PostoFotos[];
  /** Arquivos soltos na raiz da biblioteca, fora de pasta de posto. */
  soltos: number;
}

/** Lê o .csv do favorito (já separado em células). A primeira linha é o cabeçalho. */
export function lerListaFotos(linhas: string[][]): ItemFotos[] {
  const cab = (linhas[0] ?? []).map((c) => c.trim().toLowerCase());
  const col = (nome: string) => cab.indexOf(nome);
  const [iTipo, iCaminho, iCriado, iModificado, iLink] = ["tipo", "caminho", "criado", "modificado", "link"].map(col);
  if (iTipo! < 0 || iCaminho! < 0) {
    throw new Error("Este arquivo não é a lista do favorito \"Verificar fotos do AHAR\" (faltam as colunas tipo e caminho).");
  }
  const saida: ItemFotos[] = [];
  for (const l of linhas.slice(1)) {
    const caminho = (l[iCaminho!] ?? "").trim();
    if (!caminho) continue;
    saida.push({
      tipo: (l[iTipo!] ?? "").trim() === "pasta" ? "pasta" : "arquivo",
      caminho,
      criado: (l[iCriado!] ?? "").trim(),
      modificado: (l[iModificado!] ?? "").trim(),
      link: (l[iLink!] ?? "").trim(),
    });
  }
  return saida;
}

const ORDEM: Record<SituacaoFotos, number> = { nao_enviou: 0, so_outros: 1, so_antigas: 2, enviou: 3 };

/**
 * Cada pasta do primeiro nível é um posto. Uma foto conta como enviada no período quando foi
 * criada na biblioteca em `desde` ou depois (data AAAA-MM-DD; vazio = qualquer data).
 */
export function analisarFotos(itens: ItemFotos[], desde: string = INICIO_PADRAO_FOTOS): ResultadoFotos {
  const postos = new Map<string, PostoFotos>();
  const novo = (posto: string, link: string): PostoFotos => ({
    posto,
    link,
    situacao: "nao_enviou",
    fotosPeriodo: 0,
    fotosAntigas: 0,
    outrosPeriodo: 0,
    primeira: "",
    ultima: "",
    dependencias: [],
    foraDoPadrao: 0,
    exemplosForaDoPadrao: [],
  });
  for (const i of itens) {
    if (i.tipo === "pasta" && !i.caminho.includes("/")) postos.set(i.caminho, novo(i.caminho, i.link));
  }
  let soltos = 0;
  const dependencias = new Map<string, Set<string>>();
  for (const i of itens) {
    if (i.tipo !== "arquivo" || LIXO.test(i.caminho)) continue;
    const partes = i.caminho.split("/");
    if (partes.length < 2) {
      soltos++;
      continue;
    }
    const nomePosto = partes[0]!;
    let p = postos.get(nomePosto);
    if (!p) {
      // Sem a linha da pasta: o link da pasta é o do arquivo sem o resto do caminho.
      const sufixo = `/${encodeURI(partes.slice(1).join("/")).replace(/#/g, "%23")}`;
      p = novo(nomePosto, i.link.endsWith(sufixo) ? i.link.slice(0, -sufixo.length) : "");
      postos.set(nomePosto, p);
    }
    const data = i.criado.slice(0, 10);
    const noPeriodo = !desde || (data !== "" && data >= desde);
    const nome = partes[partes.length - 1]!;
    if (IMAGEM.test(nome)) {
      if (!noPeriodo) {
        p.fotosAntigas++;
        continue;
      }
      p.fotosPeriodo++;
      if (!p.primeira || i.criado < p.primeira) p.primeira = i.criado;
      if (!p.ultima || i.criado > p.ultima) p.ultima = i.criado;
      if (partes.length > 2) {
        const deps = dependencias.get(nomePosto) ?? new Set<string>();
        deps.add(partes[1]!);
        dependencias.set(nomePosto, deps);
      }
      if (!PADRAO_NOME.test(nome)) {
        p.foraDoPadrao++;
        if (p.exemplosForaDoPadrao.length < 3) p.exemplosForaDoPadrao.push(nome);
      }
    } else if (noPeriodo) {
      p.outrosPeriodo++;
    }
  }
  for (const p of postos.values()) {
    p.dependencias = [...(dependencias.get(p.posto) ?? [])].sort((a, b) => a.localeCompare(b, "pt-BR"));
    p.situacao =
      p.fotosPeriodo > 0 ? "enviou" : p.outrosPeriodo > 0 ? "so_outros" : p.fotosAntigas > 0 ? "so_antigas" : "nao_enviou";
  }
  const lista = [...postos.values()].sort(
    (a, b) => ORDEM[a.situacao] - ORDEM[b.situacao] || a.posto.localeCompare(b.posto, "pt-BR"),
  );
  return { versao: VERSAO_FOTOS, desde, postos: lista, soltos };
}

const n = (valor: number): CelulaEspecial => ({ numero: valor });
const link = (url: string, texto: string): CelulaEspecial | string =>
  url && url.length <= 255 ? { formula: `HYPERLINK("${url.replace(/"/g, '""')}","${texto}")` } : url;
const dataCurta = (iso: string) => (iso ? `${iso.slice(8, 10)}/${iso.slice(5, 7)}/${iso.slice(0, 4)}` : "");
const COR: Record<SituacaoFotos, string | undefined> = {
  enviou: undefined,
  so_antigas: "#FFE699",
  so_outros: "#FFE699",
  nao_enviou: "#F8CBAD",
};

export function montarRelatorioFotos(r: ResultadoFotos, geradoEm: string): AbaXlsx[] {
  const conta = (s: SituacaoFotos) => r.postos.filter((p) => p.situacao === s).length;
  const resumo: unknown[][] = [
    ["Postos (pastas na biblioteca)", n(r.postos.length), ""],
    ["Enviaram fotos no período", n(conta("enviou")), ""],
    ["Não enviaram", n(conta("nao_enviou")), "Pasta vazia."],
    ["Só fotos antigas", n(conta("so_antigas")), "Têm fotos, mas todas de antes do período."],
    ["Só outros arquivos", n(conta("so_outros")), "Mandaram zip, pdf ou documento: conferir o conteúdo."],
    ["Fotos no período", n(r.postos.reduce((s, p) => s + p.fotosPeriodo, 0)), ""],
    ["Fotos com nome fora do padrão", n(r.postos.reduce((s, p) => s + p.foraDoPadrao, 0)), "AHAR.Cidade-Tipo-Dependência.Número.jpg"],
    ["", "", ""],
    ["Período considerado", r.desde ? `fotos criadas a partir de ${dataCurta(r.desde)}` : "qualquer data", ""],
    ["Versão da verificação", r.versao, ""],
    ["Gerado em", geradoEm, ""],
  ];
  const cab = [
    "Posto",
    "Situação",
    "Fotos no período",
    "Fotos antigas",
    "Outros arquivos",
    "Primeiro envio",
    "Último envio",
    "Dependências",
    "Nomes fora do padrão",
    "Exemplos fora do padrão",
    "Pasta",
  ];
  const linhaPosto = (p: PostoFotos) => [
    p.posto,
    ROTULO_SITUACAO_FOTOS[p.situacao],
    n(p.fotosPeriodo),
    n(p.fotosAntigas),
    n(p.outrosPeriodo),
    dataCurta(p.primeira),
    dataCurta(p.ultima),
    p.dependencias.join("; "),
    n(p.foraDoPadrao),
    p.exemplosForaDoPadrao.join("; "),
    link(p.link, "Abrir pasta"),
  ];
  const larguras = [28, 26, 10, 10, 10, 12, 12, 28, 12, 50, 14];
  const pendentes = r.postos.filter((p) => p.situacao !== "enviou");
  return [
    { nome: "Resumo", cabecalho: ["Indicador", "Valor", "Observação"], linhas: resumo, larguras: [34, 30, 50] },
    {
      nome: "Pendentes",
      cabecalho: cab,
      linhas: pendentes.map(linhaPosto),
      coresFundo: pendentes.map((p) => Array(cab.length).fill(COR[p.situacao])),
      larguras,
      filtro: true,
    },
    {
      nome: "Todos os postos",
      cabecalho: cab,
      linhas: r.postos.map(linhaPosto),
      coresFundo: r.postos.map((p) => (COR[p.situacao] ? Array(cab.length).fill(COR[p.situacao]) : [])),
      larguras,
      filtro: true,
    },
    {
      nome: "Metodologia",
      cabecalho: ["Item", "Descrição"],
      linhas: [
        ["Fonte", "Lista de pastas e arquivos da biblioteca \"Relatório Fotográfico - AHAR dos Postos no Exterior e ERs\" do site da CGPH, gerada pelo favorito. Nenhuma foto é baixada."],
        ["Posto", "Cada pasta do primeiro nível da biblioteca. Subpastas (Chancelaria, Residência, IGR) aparecem em Dependências."],
        ["Período", "Uma foto conta como enviada quando foi carregada na biblioteca na data de início ou depois. Fotos de antes contam em Fotos antigas."],
        ["Situação", "Enviou: ao menos uma foto no período. Só outros arquivos: mandou zip, pdf ou documento, sem foto solta (conferir). Só fotos antigas: nada novo no período. Não enviou: pasta vazia."],
        ["Fotos", "Arquivos .jpg, .jpeg, .jfif, .png, .heic, .gif, .webp, .tif e .bmp. Thumbs.db, .DS_Store e atalhos são ignorados."],
        ["Nome fora do padrão", "Fora do modelo das orientações: AHAR.[cidade]-[tipo].[dependência].[patrimônio], ex.: AHAR.Londres-E-CH.125.jpg. Serve para orientar o posto; a foto conta mesmo assim."],
        ["Link", "A coluna Pasta abre a pasta do posto no SharePoint (é preciso estar logado)."],
      ],
      larguras: [22, 120],
    },
  ];
}
