// Leitor de .xlsx enxuto e rápido para a consolidação dos postos: abre o zip com fflate e lê o
// XML das abas por expressão regular, sem montar árvore DOM. Dá o mesmo resultado que
// read-excel-file para o que a consolidação usa (texto, número, data, booleano, vazio), em
// uma fração do tempo e da memória. Fórmulas valem pelo valor guardado; sem valor, ficam vazias.
import { unzipSync } from "fflate";

const DECODIFICADOR = new TextDecoder("utf-8");

function texto(bytes: Uint8Array | undefined): string {
  return bytes ? DECODIFICADOR.decode(bytes) : "";
}

const ENTIDADES: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'" };

function desescapar(bruto: string): string {
  // Como um leitor de XML: quebras de linha CR LF viram LF. O "_x000D_" do Excel some.
  const s = bruto.includes("\r") ? bruto.replace(/\r\n?/g, "\n") : bruto;
  if (!s.includes("&") && !s.includes("_x")) return s;
  return s
    .replace(/_x000D_/gi, "")
    .replace(/&(#x[0-9a-fA-F]+|#\d+|amp|lt|gt|quot|apos);/g, (_, e: string) =>
      e.startsWith("#x") ? String.fromCodePoint(parseInt(e.slice(2), 16)) : e.startsWith("#") ? String.fromCodePoint(Number(e.slice(1))) : ENTIDADES[e]!,
    )
    .replace(/_x([0-9A-Fa-f]{4})_/g, (_, h: string) => String.fromCharCode(parseInt(h, 16)));
}

/** Junta os <t> de um <si> ou <is>, sem a leitura fonética (<rPh>). */
function textoRico(xml: string): string {
  const semFonetica = xml.replace(/<rPh\b[\s\S]*?<\/rPh>/g, "");
  let saida = "";
  for (const m of semFonetica.matchAll(/<t\b[^>]*>([\s\S]*?)<\/t>|<t\b[^>]*\/>/g)) saida += m[1] ?? "";
  return desescapar(saida);
}

function lerCompartilhados(xml: string): string[] {
  const lista: string[] = [];
  for (const m of xml.matchAll(/<si\b[^>]*>([\s\S]*?)<\/si>|<si\b[^>]*\/>/g)) lista.push(textoRico(m[1] ?? ""));
  return lista;
}

// Formatos internos do Excel que são data ou hora.
const FORMATOS_DATA = new Set([14, 15, 16, 17, 18, 19, 20, 21, 22, 27, 28, 29, 30, 31, 32, 33, 34, 35, 36, 45, 46, 47, 50, 51, 52, 53, 54, 55, 56, 57, 58]);

function formatoEhData(codigo: string): boolean {
  const limpo = codigo.replace(/"[^"]*"/g, "").replace(/\\./g, "").replace(/\[[^\]]*\]/g, "");
  return /[dmyhs]/i.test(limpo) && !/^[#0.,%\s]*$/.test(limpo) && !/General/i.test(limpo);
}

/** Para cada estilo de célula (atributo s), se ele mostra data. */
function lerEstilosData(xml: string): boolean[] {
  const proprios = new Map<number, boolean>();
  // Só o bloco <numFmts>: os <numFmt> de dentro de <dxfs> (formatação condicional) não valem para as células.
  const formatos = xml.match(/<numFmts\b[^>]*>([\s\S]*?)<\/numFmts>/)?.[1] ?? "";
  for (const m of formatos.matchAll(/<numFmt\b([^>]*)\/?>/g)) {
    const id = m[1]!.match(/\bnumFmtId="(\d+)"/)?.[1];
    const codigo = m[1]!.match(/\bformatCode="([^"]*)"/)?.[1];
    if (id !== undefined && codigo !== undefined) proprios.set(Number(id), formatoEhData(desescapar(codigo)));
  }
  const bloco = xml.match(/<cellXfs\b[^>]*>([\s\S]*?)<\/cellXfs>/)?.[1] ?? "";
  const estilos: boolean[] = [];
  for (const m of bloco.matchAll(/<xf\b([^>]*?)\/?>/g)) {
    const id = Number(m[1]!.match(/numFmtId="(\d+)"/)?.[1] ?? 0);
    estilos.push(proprios.has(id) ? proprios.get(id)! : FORMATOS_DATA.has(id));
  }
  return estilos;
}

function colunaDe(ref: string): number {
  let n = 0;
  for (let i = 0; i < ref.length; i++) {
    const c = ref.charCodeAt(i);
    if (c < 65 || c > 90) break;
    n = n * 26 + (c - 64);
  }
  return n - 1;
}

function dataDeSerial(serial: number, base1904: boolean): Date {
  const dias = base1904 ? serial + 1462 : serial;
  return new Date(Math.round((dias - 25569) * 86_400_000));
}

export interface AbaRapida {
  nome: string;
  /** Linhas desde a 1ª da planilha; linhas sem dados viram listas vazias. */
  linhas: unknown[][];
}

/**
 * Lê as abas de um .xlsx. Com `somente`, só essas abas têm as linhas lidas (as demais vêm com
 * `linhas` vazio, para constar como não usadas). Se nenhuma aba de `somente` existir, lê todas.
 */
export function lerXlsxRapido(dados: Uint8Array, somente: string[] = []): AbaRapida[] {
  const arquivos = unzipSync(dados, {
    filter: (f) => /^xl\/(workbook\.xml|_rels\/workbook\.xml\.rels|sharedStrings\.xml|styles\.xml|worksheets\/[^/]+\.xml)$/i.test(f.name),
  });
  const livro = texto(arquivos["xl/workbook.xml"]);
  if (!livro) throw new Error("Arquivo sem xl/workbook.xml: não parece um .xlsx.");
  const base1904 = /<workbookPr\b[^>]*date1904="(1|true)"/.test(livro);
  const alvos = new Map<string, string>();
  for (const m of texto(arquivos["xl/_rels/workbook.xml.rels"]).matchAll(/<Relationship\b([^>]*)\/?>/g)) {
    const id = m[1]!.match(/\bId="([^"]+)"/)?.[1];
    const alvo = m[1]!.match(/\bTarget="([^"]+)"/)?.[1];
    if (id && alvo) alvos.set(id, alvo.startsWith("/") ? alvo.slice(1) : `xl/${alvo.replace(/^(\.\/)+/, "")}`);
  }
  const abas: Array<{ nome: string; caminho: string }> = [];
  for (const m of livro.matchAll(/<sheet\b([^>]*?)\/?>/g)) {
    const nome = desescapar(m[1]!.match(/\bname="([^"]*)"/)?.[1] ?? "");
    const rid = m[1]!.match(/\br:id="([^"]+)"/)?.[1] ?? m[1]!.match(/\b\w+:id="([^"]+)"/)?.[1] ?? "";
    abas.push({ nome, caminho: alvos.get(rid) ?? "" });
  }
  const chave = (s: string) => s.normalize("NFD").replace(/[\u0300-\u036f]/g, "").trim().toLowerCase();
  const querida = new Set(somente.map(chave));
  const algumaQuerida = abas.some((a) => querida.has(chave(a.nome)));
  const ler = (nome: string) => !algumaQuerida || querida.has(chave(nome));

  let compartilhados: string[] | null = null;
  let estilosData: boolean[] | null = null;
  return abas.map(({ nome, caminho }) => {
    if (!ler(nome)) return { nome, linhas: [] };
    compartilhados ??= lerCompartilhados(texto(arquivos["xl/sharedStrings.xml"]));
    estilosData ??= lerEstilosData(texto(arquivos["xl/styles.xml"]));
    const xml = arquivos[caminho];
    if (!xml) throw new Error(`A aba "${nome}" não foi encontrada dentro do arquivo (${caminho || "sem caminho"}).`);
    return { nome, linhas: lerAba(texto(xml), compartilhados, estilosData, base1904) };
  });
}

function lerAba(xml: string, compartilhados: string[], estilosData: boolean[], base1904: boolean): unknown[][] {
  const linhas: unknown[][] = [];
  const dadosAba = xml.indexOf("<sheetData");
  if (dadosAba < 0) return linhas;
  const corpo = xml.slice(dadosAba);
  let proximaLinha = 1;
  for (const r of corpo.matchAll(/<row\b([^>]*?)(?:\/>|>([\s\S]*?)<\/row>)/g)) {
    const numero = Number(r[1]!.match(/\br="(\d+)"/)?.[1] ?? proximaLinha);
    proximaLinha = numero + 1;
    const conteudo = r[2];
    if (!conteudo) continue;
    const linha: unknown[] = [];
    let proximaColuna = 0;
    let temValor = false;
    for (const c of conteudo.matchAll(/<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)) {
      const atributos = c[1]!;
      const ref = atributos.match(/\br="([A-Z]+)\d*"/)?.[1];
      const coluna = ref ? colunaDe(ref) : proximaColuna;
      proximaColuna = coluna + 1;
      const interno = c[2];
      if (!interno) continue;
      const tipo = atributos.match(/\bt="(\w+)"/)?.[1] ?? "n";
      let valor: unknown = null;
      if (tipo === "inlineStr") {
        valor = textoRico(interno.match(/<is\b[^>]*>([\s\S]*?)<\/is>/)?.[1] ?? "");
      } else {
        const v = interno.match(/<v\b[^>]*>([\s\S]*?)<\/v>/)?.[1];
        if (v === undefined || v.trim() === "") continue;
        if (tipo === "s") valor = compartilhados[Number(v)] ?? null;
        else if (tipo === "str") valor = desescapar(v);
        else if (tipo === "b") valor = v === "1" || v === "true";
        else if (tipo === "e") valor = null;
        else if (tipo === "d") valor = new Date(v);
        else {
          const n = Number(v);
          if (Number.isNaN(n)) valor = desescapar(v);
          else {
            const s = Number(atributos.match(/\bs="(\d+)"/)?.[1] ?? 0);
            valor = estilosData[s] ? dataDeSerial(n, base1904) : n;
          }
        }
      }
      if (typeof valor === "string") valor = valor.trim();
      if (valor === null || valor === "") continue;
      while (linha.length < coluna) linha.push(null);
      linha[coluna] = valor;
      temValor = true;
    }
    if (!temValor) continue;
    while (linhas.length < numero - 1) linhas.push([]);
    linhas[numero - 1] = linha;
  }
  return linhas;
}
