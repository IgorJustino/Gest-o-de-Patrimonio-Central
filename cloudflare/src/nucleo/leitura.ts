import Papa from "papaparse";
import type { Campo, CampoComparavel, Fonte, Item, Leitura, LeitorXlsx, LinhaIgnorada } from "../tipos.js";
import { chaveBusca, ehVago, limpar, semAcento } from "./normalizacao.js";

const LINHAS_PROCURA_CABECALHO = 50;
const DATA_MEIA_NOITE = /^(\d{4}-\d{2}-\d{2}) 00:00:00$/;
const ERRO_PLANILHA = /^#(N\/A|REF!|VALUE!|DIV\/0!|NAME\?|NUM!|NULL!|GETTING_DATA|SPILL!|CALC!)$/;
const CAMPOS_COMPARAVEIS: readonly CampoComparavel[] = [
  "descricao",
  "localizacao",
  "unidade",
  "situacao",
];

export class ErroLeitura extends Error {
  constructor(mensagem: string) {
    super(mensagem);
    this.name = "ErroLeitura";
  }
}

interface LinhaBruta {
  numeroLinha: number;
  celulas: string[];
  /** Valor numérico original da célula (só XLSX), para datas que a biblioteca não reconheceu. */
  numeros?: (number | undefined)[];
}

// Serial de data do Excel (sistema 1900): 1 = 1900-01-01; 60 é o falso 29/02/1900.
const SERIAL_MAX = 2958465; // 9999-12-31

function serialExcelParaTexto(serial: number): string | null {
  if (!Number.isFinite(serial) || serial < 1 || serial > SERIAL_MAX) {
    return null;
  }
  const dias = serial < 60 ? serial - 1 : serial - 2;
  const ms = Math.round(dias * 86_400_000 / 1000) * 1000;
  return formatarData(new Date(Date.UTC(1900, 0, 1) + ms));
}

/** Coluna cujo título começa com "Data" (ex.: "Data de incorporação", "Data da Baixa"). */
function ehColunaData(titulo: string): boolean {
  return /^data(\s|$)/.test(semAcento(titulo));
}

function pad2(n: number): string {
  return String(n).padStart(2, "0");
}

function formatarData(data: Date): string {
  if (Number.isNaN(data.getTime())) {
    return "";
  }
  const ano = data.getUTCFullYear();
  const mes = pad2(data.getUTCMonth() + 1);
  const dia = pad2(data.getUTCDate());
  const h = data.getUTCHours();
  const m = data.getUTCMinutes();
  const s = data.getUTCSeconds();
  const base = `${ano}-${mes}-${dia}`;
  if (h === 0 && m === 0 && s === 0) {
    return base;
  }
  return `${base} ${pad2(h)}:${pad2(m)}:${pad2(s)}`;
}

/** Converte um valor nativo de célula (XLSX ou CSV) para texto normalizado. */
export function celulaParaTexto(valor: unknown): string {
  if (valor === null || valor === undefined) {
    return "";
  }
  if (typeof valor === "boolean") {
    return valor ? "VERDADEIRO" : "FALSO";
  }
  if (valor instanceof Date) {
    return formatarData(valor);
  }
  if (typeof valor === "number") {
    if (!Number.isFinite(valor)) {
      return "";
    }
    return Object.is(valor, -0) ? "0" : String(valor);
  }
  const texto = limpar(valor);
  if (texto.startsWith("#ERROR_") || ERRO_PLANILHA.test(texto)) {
    return "";
  }
  return texto.replace(DATA_MEIA_NOITE, "$1");
}

function decodificarCsv(bytes: Uint8Array): string {
  if (bytes.length >= 2 && bytes[0] === 0xff && bytes[1] === 0xfe) {
    return new TextDecoder("utf-16le").decode(bytes.subarray(2));
  }
  if (bytes.length >= 2 && bytes[0] === 0xfe && bytes[1] === 0xff) {
    return new TextDecoder("utf-16be").decode(bytes.subarray(2));
  }
  try {
    const utf8 = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
    return utf8.replace(/^\ufeff/, "");
  } catch {
    return new TextDecoder("windows-1252").decode(bytes);
  }
}

function contarQuebras(texto: string): number {
  let total = 0;
  for (let i = 0; i < texto.length; i++) {
    if (texto.charCodeAt(i) === 10) {
      total++;
    }
  }
  return total;
}

const DELIMITADORES_CSV = [";", ",", "\t", "|"] as const;

function detectarDelimitador(texto: string): string {
  const primeiras = texto
    .split("\n")
    .filter((linha) => linha.trim() !== "")
    .slice(0, 50);
  let melhor = ";";
  let melhorContagem = -1;
  for (const delim of DELIMITADORES_CSV) {
    let contagem = 0;
    for (const linha of primeiras) {
      for (let i = 0; i < linha.length; i++) {
        if (linha[i] === delim) {
          contagem++;
        }
      }
    }
    if (contagem > melhorContagem) {
      melhor = delim;
      melhorContagem = contagem;
    }
  }
  return melhor;
}

export function lerCsvBruto(bytes: Uint8Array): LinhaBruta[] {
  const texto = decodificarCsv(bytes).replace(/\r\n/g, "\n").replace(/\r/g, "\n");
  let resultado = Papa.parse<string[]>(texto, {
    delimitersToGuess: [...DELIMITADORES_CSV],
    header: false,
    skipEmptyLines: false,
  });

  const maxColunas = resultado.data.reduce((max, row) => Math.max(max, row.length), 0);
  if (maxColunas <= 1) {
    const delimitador = detectarDelimitador(texto);
    if (delimitador !== resultado.meta.delimiter) {
      resultado = Papa.parse<string[]>(texto, {
        delimiter: delimitador,
        header: false,
        skipEmptyLines: false,
      });
    }
  }

  const erroAspas = resultado.errors.find(
    (e) => e.type === "Quotes" || e.code === "MissingQuotes" || /quote/i.test(e.code ?? ""),
  );
  if (erroAspas) {
    const linha = typeof erroAspas.row === "number" ? erroAspas.row + 1 : 1;
    throw new ErroLeitura(`O CSV tem aspas sem fechamento perto da linha ${linha}; corrija o arquivo.`);
  }

  const linhasBrutas = resultado.data;
  const saida: LinhaBruta[] = [];
  let linhaAtual = 1;

  for (const row of linhasBrutas) {
    const celulas = row.map((celula) => celulaParaTexto(celula));
    saida.push({ numeroLinha: linhaAtual, celulas });
    let quebrasInternas = 0;
    for (const celula of row) {
      quebrasInternas += contarQuebras(celula);
    }
    linhaAtual += 1 + quebrasInternas;
  }
  return saida;
}

function mapearColunas(
  colunas: string[],
  fonte: Fonte,
): Partial<Record<Campo, string>> {
  const exatas = new Set(colunas);
  const porNome = new Map<string, string>();
  for (const coluna of colunas) {
    const norm = semAcento(coluna);
    if (norm && !porNome.has(norm)) {
      porNome.set(norm, coluna);
    }
  }

  const mapa: Partial<Record<Campo, string>> = {};
  for (const [campo, sinonimos] of Object.entries(fonte.colunas) as Array<
    [Campo, string[] | undefined]
  >) {
    if (!sinonimos || sinonimos.length === 0) {
      continue;
    }
    let encontrada: string | undefined;
    for (const sinonimo of sinonimos) {
      const limpo = limpar(sinonimo);
      if (limpo && exatas.has(limpo)) {
        encontrada = limpo;
        break;
      }
    }
    if (encontrada === undefined) {
      for (const sinonimo of sinonimos) {
        const norm = semAcento(sinonimo);
        const candidata = norm ? porNome.get(norm) : undefined;
        if (candidata !== undefined) {
          encontrada = candidata;
          break;
        }
      }
    }
    if (encontrada !== undefined) {
      mapa[campo] = encontrada;
    }
  }
  return mapa;
}

/**
 * Título de coluna limpo. Exportações do Tainacan (acervo.itamaraty.gov.br) trazem metadados
 * no título, ex.: "Título|core_title|display_yes" -> "Título".
 */
export function tituloColuna(valor: unknown): string {
  const texto = limpar(valor);
  const partes = texto.split("|");
  if (partes.length < 2) {
    return texto;
  }
  const sufixos = partes.slice(1);
  const ehTainacan =
    sufixos.every((p) => /^[a-z_]+$/.test(p)) && sufixos.some((p) => p.startsWith("display_"));
  return ehTainacan && partes[0]!.trim() ? partes[0]!.trim() : texto;
}

/**
 * Algumas exportações do Tainacan grudam o nome da seção ao título da coluna, sem separador:
 * "TítuloIdentificação do Objeto:", "AutoriaIdentificação do Objeto:", "LocalizaçãoLocalização e
 * Responsável:". Remove o sufixo terminado em ":" que começa com maiúscula e se repete em pelo
 * menos duas colunas, mantendo o título original se sobrar vazio.
 */
export function removerSecoes(titulos: string[]): string[] {
  // Pontos de corte: maiúscula grudada ao caractere anterior (sem espaço), ex.: "Título|Identificação".
  const cortes = (t: string): number[] => {
    const lista: number[] = [];
    for (let k = 1; k < t.length; k++) {
      if (/\p{Lu}/u.test(t[k]!) && !/\s/u.test(t[k - 1]!)) {
        lista.push(k);
      }
    }
    return lista;
  };
  const comDoisPontos = titulos.filter((t) => t.endsWith(":"));
  if (comDoisPontos.length < 2) {
    return titulos;
  }
  const contagem = new Map<string, number>();
  for (const t of comDoisPontos) {
    for (const sufixo of new Set(cortes(t).map((k) => t.slice(k)))) {
      contagem.set(sufixo, (contagem.get(sufixo) ?? 0) + 1);
    }
  }
  return titulos.map((t) => {
    if (!t.endsWith(":")) {
      return t;
    }
    let melhor: { base: string; total: number; tamanho: number } | null = null;
    for (const k of cortes(t)) {
      const sufixo = t.slice(k);
      const total = contagem.get(sufixo) ?? 0;
      const base = t.slice(0, k).trim();
      if (total < 2 || !base) {
        continue;
      }
      if (!melhor || total > melhor.total || (total === melhor.total && sufixo.length > melhor.tamanho)) {
        melhor = { base, total, tamanho: sufixo.length };
      }
    }
    return melhor ? melhor.base : t;
  });
}

function nomesColunas(celulas: string[]): string[] {
  const bases = celulas.map((celula, idx) => limpar(celula) || `Coluna ${idx + 1}`);
  const reservados = new Set(bases);
  const nomes: string[] = [];
  const usados = new Set<string>();
  const proximos = new Map<string, number>();

  for (const nome of bases) {
    let candidato = nome;
    if (usados.has(nome)) {
      let sufixo = proximos.get(nome) ?? 2;
      candidato = `${nome} (${sufixo})`;
      while (usados.has(candidato) || reservados.has(candidato)) {
        sufixo++;
        candidato = `${nome} (${sufixo})`;
      }
      proximos.set(nome, sufixo + 1);
    }
    usados.add(candidato);
    nomes.push(candidato);
  }
  return nomes;
}

function acharCabecalho(linhas: LinhaBruta[], fonte: Fonte): number {
  if (fonte.linhaCabecalho !== null) {
    const indice = fonte.linhaCabecalho - 1;
    if (indice < 0 || indice >= linhas.length) {
      throw new ErroLeitura(`A planilha tem apenas ${linhas.length} linha(s).`);
    }
    return indice;
  }

  let melhorIndice: number | null = null;
  let melhorTotal = 0;
  const limite = Math.min(LINHAS_PROCURA_CABECALHO, linhas.length);

  for (let i = 0; i < limite; i++) {
    const nomes = removerSecoes(linhas[i]!.celulas.map(tituloColuna)).filter(Boolean);
    const mapa = mapearColunas(nomes, fonte);
    const total = Object.keys(mapa).length;
    if (mapa.patrimonio !== undefined && total > melhorTotal) {
      melhorIndice = i;
      melhorTotal = total;
    }
  }

  if (melhorIndice !== null) {
    return melhorIndice;
  }

  let primeiraPreenchida: string[] = [];
  for (let i = 0; i < Math.min(20, linhas.length); i++) {
    const valores = linhas[i]!.celulas.map(limpar).filter(Boolean);
    if (valores.length > 0) {
      primeiraPreenchida = valores.slice(0, 12);
      break;
    }
  }

  const chaveNome = (fonte.colunas.patrimonio ?? []).join(" | ") || "patrimonio";
  throw new ErroLeitura(
    `Coluna-chave '${chaveNome}' não encontrada nas ${LINHAS_PROCURA_CABECALHO} primeiras linhas. ` +
      `Primeira linha preenchida: [${primeiraPreenchida.join(", ")}].`,
  );
}

function processarLinhas(
  linhas: LinhaBruta[],
  aba: string | null,
  fonte: Fonte,
): Leitura {
  if (linhas.length === 0) {
    throw new ErroLeitura("A planilha está vazia.");
  }

  const indiceCabecalho = acharCabecalho(linhas, fonte);
  const cabecalhoBruto = linhas[indiceCabecalho]!.celulas;
  let largura = cabecalhoBruto.length;
  for (let i = indiceCabecalho + 1; i < linhas.length; i++) {
    const tam = linhas[i]!.celulas.length;
    if (tam > largura) {
      largura = tam;
    }
  }
  const cabecalhoNormalizado = removerSecoes(
    Array.from({ length: largura }, (_, i) => tituloColuna(cabecalhoBruto[i] ?? "")),
  );
  const todasColunas = nomesColunas(cabecalhoNormalizado);

  // Algumas datas chegam como número porque a biblioteca de XLSX não reconhece o formato
  // (ex.: "[$-416]d-mmm-yy", padrão do Excel em português). Nas colunas "Data…" convertemos.
  const colunasData = cabecalhoNormalizado.map((titulo) => ehColunaData(titulo));
  const registros = linhas.slice(indiceCabecalho + 1).map((linha) => ({
    numeroLinha: linha.numeroLinha,
    celulas: Array.from({ length: largura }, (_, i) => {
      const numero = linha.numeros?.[i];
      if (numero !== undefined && colunasData[i]) {
        const data = serialExcelParaTexto(numero);
        if (data !== null) {
          return data;
        }
      }
      return linha.celulas[i] ?? "";
    }),
  }));

  // Colunas sem título e sem conteúdo são sobras de formatação.
  const indicesMantidos: number[] = [];
  for (let c = 0; c < todasColunas.length; c++) {
    const temTitulo = cabecalhoNormalizado[c] !== "";
    const temConteudo = registros.some((r) => r.celulas[c] !== "");
    if (temTitulo || temConteudo) {
      indicesMantidos.push(c);
    }
  }

  const colunas = indicesMantidos.map((c) => todasColunas[c]!);
  const mapa = mapearColunas(colunas, fonte);
  const avisos: string[] = [];

  if (mapa.patrimonio === undefined) {
    const chaveNome = (fonte.colunas.patrimonio ?? []).join(" | ") || "patrimonio";
    throw new ErroLeitura(
      `Coluna-chave '${chaveNome}' não encontrada na linha ${indiceCabecalho + 1}. ` +
        `Colunas: [${colunas.slice(0, 15).join(", ")}].`,
    );
  }

  for (const campo of CAMPOS_COMPARAVEIS) {
    const sinonimos = fonte.colunas[campo];
    if (sinonimos && sinonimos.length > 0 && mapa[campo] === undefined) {
      avisos.push(`Coluna '${sinonimos.join(" | ")}' (${campo}) não encontrada na planilha.`);
    }
  }

  const indicePorColuna = new Map<string, number>();
  colunas.forEach((col, pos) => indicePorColuna.set(col, pos));
  const idxPatrimonio = indicePorColuna.get(mapa.patrimonio)!;

  const itens: Item[] = [];
  const ignoradas: LinhaIgnorada[] = [];
  const usadas = new Set<string>();
  const proximos = new Map<string, number>();
  const numerosRepetidos = new Set<string>();
  let semNumero = 0;
  let repetidos = 0;
  let vagos = 0;

  for (const registro of registros) {
    const valores = indicesMantidos.map((c) => registro.celulas[c] ?? "");
    if (valores.every((v) => v === "")) {
      continue;
    }

    const patrimonio = limpar(valores[idxPatrimonio]);
    const busca = chaveBusca(patrimonio);
    const linha = registro.numeroLinha;
    const dados: Record<string, string> = {};
    for (let i = 0; i < colunas.length; i++) {
      const valor = valores[i] ?? "";
      if (valor !== "") {
        dados[colunas[i]!] = valor;
      }
    }

    if (!busca) {
      semNumero++;
      ignoradas.push({ linha, motivo: "sem_numero", patrimonio, dados });
      continue;
    }
    if (ehVago(patrimonio)) {
      vagos++;
      ignoradas.push({ linha, motivo: "vago", patrimonio, dados });
      continue;
    }

    let sufixo = proximos.get(patrimonio) ?? 2;
    if (proximos.has(patrimonio)) {
      repetidos++;
      if (numerosRepetidos.size < 10) {
        numerosRepetidos.add(patrimonio);
      }
    }
    let chave = patrimonio;
    while (usadas.has(chave)) {
      chave = `${patrimonio}#${sufixo}`;
      sufixo++;
    }
    usadas.add(chave);
    proximos.set(patrimonio, sufixo);

    const campos: Partial<Record<CampoComparavel, string>> = {};
    for (const campo of CAMPOS_COMPARAVEIS) {
      const col = mapa[campo];
      if (col !== undefined) {
        const idx = indicePorColuna.get(col);
        if (idx !== undefined) {
          campos[campo] = valores[idx] ?? "";
        }
      }
    }

    itens.push({
      chave,
      patrimonio,
      busca,
      campos,
      dados,
      linha,
    });
  }

  if (semNumero > 0) {
    avisos.push(`${semNumero} linha(s) sem número de patrimônio ignorada(s).`);
  }
  if (vagos > 0) {
    avisos.push(`${vagos} linha(s) com patrimônio VAGO ignorada(s).`);
  }
  if (repetidos > 0) {
    const lista = Array.from(numerosRepetidos).join(", ");
    avisos.push(
      `${repetidos} repetição(ões) de número de patrimônio (${lista}); ` +
        "as repetições recebem o sufixo #2, #3 etc.",
    );
  }

  return {
    aba,
    linhaCabecalho: indiceCabecalho + 1,
    colunas,
    mapa,
    itens,
    ignoradas,
    avisos,
    semNumero,
    repetidos,
    vagos,
  };
}

function extrairExtensao(nome: string): string {
  const ponto = nome.lastIndexOf(".");
  return ponto >= 0 ? nome.slice(ponto).toLowerCase() : "";
}

function converterLinhasXlsx(brutas: unknown[][]): LinhaBruta[] {
  return brutas.map((linha, idx) => ({
    numeroLinha: idx + 1,
    celulas: linha.map((celula) => celulaParaTexto(celula)),
    numeros: linha.map((celula) => (typeof celula === "number" ? celula : undefined)),
  }));
}

/** Lê um arquivo CSV ou XLSX/XLSM conforme a configuração da fonte. */
export async function lerArquivo(
  nome: string,
  bytes: Uint8Array,
  fonte: Fonte,
  leitor: LeitorXlsx,
): Promise<Leitura> {
  const extensao = extrairExtensao(nome);
  if (extensao === ".xls") {
    throw new ErroLeitura(
      "Formato .xls (Excel antigo) não é suportado. Salve a planilha como .xlsx e tente novamente.",
    );
  }
  if (extensao === ".csv") {
    return processarLinhas(lerCsvBruto(bytes), null, fonte);
  }
  if (extensao !== ".xlsx" && extensao !== ".xlsm") {
    throw new ErroLeitura(`Formato não suportado: '${extensao || nome}'. Use .xlsx, .xlsm ou .csv.`);
  }

  const abasExistentes = await leitor.nomesAbas(bytes);
  if (abasExistentes.length === 0) {
    throw new ErroLeitura("A planilha não possui abas.");
  }

  if (fonte.abas.length > 0) {
    const abaEscolhida = fonte.abas.find((aba) => abasExistentes.includes(aba));
    if (abaEscolhida === undefined) {
      throw new ErroLeitura(
        `Aba(s) configurada(s) [${fonte.abas.join(", ")}] não encontrada(s). ` +
          `Abas existentes: [${abasExistentes.join(", ")}].`,
      );
    }
    const brutas = await leitor.linhas(bytes, abaEscolhida);
    return processarLinhas(converterLinhasXlsx(brutas), abaEscolhida, fonte);
  }

  let primeiroErro: ErroLeitura | null = null;
  for (const aba of abasExistentes) {
    const brutas = await leitor.linhas(bytes, aba);
    try {
      return processarLinhas(converterLinhasXlsx(brutas), aba, fonte);
    } catch (erro) {
      if (erro instanceof ErroLeitura && primeiroErro === null) {
        primeiroErro = erro;
        continue;
      }
      if (!(erro instanceof ErroLeitura)) {
        throw erro;
      }
    }
  }

  throw primeiroErro ?? new ErroLeitura("Nenhuma aba contém o cabeçalho configurado.");
}
