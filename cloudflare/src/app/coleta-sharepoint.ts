// Coletor do SharePoint, usado como favorito (bookmarklet). Roda DENTRO da página do SharePoint,
// com a sessão de quem já está logado: lista as planilhas da biblioteca e da pasta configuradas,
// baixa cada uma, enxuga (deixa só as abas pedidas e tira as linhas sem valor) e entrega um único
// .zip, mantendo as pastas (uma por posto). Nada é enviado a outro lugar: o zip é montado no
// próprio navegador e baixado no computador.
//
// As duas funções abaixo precisam ser autocontidas (sem importar nada), porque viram o texto do
// favorito. `enxugarXlsx` também é usada pela tela Consolidar.

export interface ConfigColeta {
  /** Título da biblioteca de documentos ("" = todas). */
  biblioteca: string;
  /** Pasta dentro da biblioteca ("" = a biblioteca inteira). */
  pasta: string;
  /** Subpastas a pular (expressão regular, sem diferenciar maiúsculas). */
  ignorarSubpastas: string;
  /** Abas a manter em cada planilha; se nenhuma existir, ficam todas. */
  abas: string[];
}

export const CONFIG_COLETA_PADRAO: ConfigColeta = {
  biblioteca: "Documentos",
  pasta: "Postos",
  ignorarSubpastas: "^hist",
  abas: ["Inventário", "Registro Imóveis"],
};

export interface ResultadoEnxugar {
  dados: Uint8Array;
  enxugado: boolean;
  abasMantidas: string[];
  motivo?: string;
}

/**
 * Enxuga um .xlsx: mantém só as abas pedidas (ou todas, se nenhuma existir), tira fórmulas
 * (o valor calculado fica), células e linhas sem valor, e as partes que a leitura não usa
 * (imagens, tabelas, desenhos). Os valores e a posição de cada célula não mudam.
 */
export async function enxugarXlsx(dados: Uint8Array, abasDesejadas: string[]): Promise<ResultadoEnxugar> {
  const norm = (t: string) =>
    t
      .normalize("NFKD")
      .replace(/\p{M}/gu, "")
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, " ")
      .trim();
  const tabela = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let c = i;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    tabela[i] = c >>> 0;
  }
  const crc32 = (b: Uint8Array) => {
    let c = 0xffffffff;
    for (let i = 0; i < b.length; i++) c = tabela[(c ^ b[i]!) & 0xff]! ^ (c >>> 8);
    return (c ^ 0xffffffff) >>> 0;
  };
  const sem = (motivo: string): ResultadoEnxugar => ({ dados, enxugado: false, abasMantidas: [], motivo });

  const dv = new DataView(dados.buffer, dados.byteOffset, dados.byteLength);
  let eocd = dados.length - 22;
  while (eocd >= 0 && dv.getUint32(eocd, true) !== 0x06054b50) eocd--;
  if (eocd < 0) return sem("não é um arquivo xlsx");
  interface Entrada {
    nome: string;
    metodo: number;
    crc: number;
    comp: number;
    unc: number;
    dados: Uint8Array;
  }
  const entradas = new Map<string, Entrada>();
  const decod = new TextDecoder();
  let p = dv.getUint32(eocd + 16, true);
  const total = dv.getUint16(eocd + 10, true);
  for (let i = 0; i < total; i++) {
    if (dv.getUint32(p, true) !== 0x02014b50) return sem("zip inválido");
    const metodo = dv.getUint16(p + 10, true);
    const crc = dv.getUint32(p + 16, true);
    const comp = dv.getUint32(p + 20, true);
    const unc = dv.getUint32(p + 24, true);
    const ln = dv.getUint16(p + 28, true);
    const le = dv.getUint16(p + 30, true);
    const lc = dv.getUint16(p + 32, true);
    const local = dv.getUint32(p + 42, true);
    const nome = decod.decode(dados.subarray(p + 46, p + 46 + ln));
    const inicio = local + 30 + dv.getUint16(local + 26, true) + dv.getUint16(local + 28, true);
    entradas.set(nome, { nome, metodo, crc, comp, unc, dados: dados.subarray(inicio, inicio + comp) });
    p += 46 + ln + le + lc;
  }
  const ler = async (nome: string): Promise<string | null> => {
    const e = entradas.get(nome);
    if (!e) return null;
    if (e.metodo === 0) return decod.decode(e.dados);
    if (e.metodo !== 8) throw new Error(`compressão ${e.metodo} não suportada`);
    const fluxo = new Blob([e.dados as BlobPart]).stream().pipeThrough(new DecompressionStream("deflate-raw"));
    return new Response(fluxo).text();
  };
  const comprimir = async (nome: string, texto: string): Promise<Entrada> => {
    const bruto = new TextEncoder().encode(texto);
    const fluxo = new Blob([bruto as BlobPart]).stream().pipeThrough(new CompressionStream("deflate-raw"));
    const comp = new Uint8Array(await new Response(fluxo).arrayBuffer());
    return { nome, metodo: 8, crc: crc32(bruto), comp: comp.length, unc: bruto.length, dados: comp };
  };

  try {
    const workbook = await ler("xl/workbook.xml");
    const rels = await ler("xl/_rels/workbook.xml.rels");
    if (!workbook || !rels) return sem("sem xl/workbook.xml");
    const alvo = new Map<string, string>();
    for (const m of rels.matchAll(/<Relationship\b[^>]*>/g)) {
      const id = m[0].match(/\bId="([^"]+)"/)?.[1];
      const t = m[0].match(/\bTarget="([^"]+)"/)?.[1];
      if (id && t) alvo.set(id, t.startsWith("/") ? t.slice(1) : `xl/${t}`);
    }
    const abas = [...workbook.matchAll(/<sheet\b[^>]*\/>/g)].map((m) => ({
      tag: m[0],
      nome: (m[0].match(/\bname="([^"]+)"/)?.[1] ?? "")
        .replace(/&amp;/g, "&")
        .replace(/&lt;/g, "<")
        .replace(/&gt;/g, ">")
        .replace(/&quot;/g, '"')
        .replace(/&apos;/g, "'"),
      parte: alvo.get(m[0].match(/\br:id="([^"]+)"/)?.[1] ?? "") ?? "",
    }));
    if (abas.length === 0) return sem("nenhuma aba encontrada");
    const desejadas = new Set(abasDesejadas.map(norm).filter((x) => x));
    let mantidas = abas.filter((a) => desejadas.has(norm(a.nome)));
    if (mantidas.length === 0) mantidas = abas;

    const saida: Entrada[] = [];
    for (const nome of ["[Content_Types].xml", "_rels/.rels", "xl/_rels/workbook.xml.rels", "xl/styles.xml", "xl/sharedStrings.xml"]) {
      const e = entradas.get(nome);
      if (e) saida.push(e);
    }
    const manter = new Set(mantidas.map((a) => a.tag));
    const novoWorkbook = workbook
      .replace(/<sheet\b[^>]*\/>/g, (tag) => (manter.has(tag) ? tag : ""))
      .replace(/<definedNames>[\s\S]*?<\/definedNames>/, "");
    saida.push(await comprimir("xl/workbook.xml", novoWorkbook));

    for (const aba of mantidas) {
      const xml = await ler(aba.parte);
      if (xml === null) continue;
      const ini = xml.indexOf("<sheetData");
      const fimAbertura = ini < 0 ? -1 : xml.indexOf(">", ini);
      if (ini < 0 || xml[fimAbertura - 1] === "/") {
        saida.push(await comprimir(aba.parte, xml));
        continue;
      }
      const fim = xml.indexOf("</sheetData>", fimAbertura);
      const partes: string[] = [xml.slice(0, ini), "<sheetData>"];
      const corpo = xml.slice(fimAbertura + 1, fim);
      for (const linha of corpo.matchAll(/<row\b([^>]*?)(?:\/>|>([\s\S]*?)<\/row>)/g)) {
        const conteudo = (linha[2] ?? "").replace(/<f\b[^>]*\/>|<f\b[^>]*>[\s\S]*?<\/f>/g, "");
        const celulas = conteudo.match(/<c\b[^>]*?(?:\/>|>[\s\S]*?<\/c>)/g) ?? [];
        const comValor = celulas.filter((c) => /<v>[^<]+<\/v>/.test(c) || /<is>[\s\S]*?<t\b[^>]*>[^<]+<\/t>/.test(c));
        if (comValor.length > 0) partes.push(`<row${linha[1]}>`, ...comValor, "</row>");
      }
      partes.push("</sheetData></worksheet>");
      saida.push(await comprimir(aba.parte, partes.join("")));
    }

    // Monta o novo xlsx.
    const cod = new TextEncoder();
    const blocos: Uint8Array[] = [];
    const central: Uint8Array[] = [];
    let deslocamento = 0;
    for (const e of saida) {
      const nome = cod.encode(e.nome);
      const local = new DataView(new ArrayBuffer(30));
      local.setUint32(0, 0x04034b50, true);
      local.setUint16(4, 20, true);
      local.setUint16(6, 0x0800, true);
      local.setUint16(8, e.metodo, true);
      local.setUint16(12, 0x21, true);
      local.setUint32(14, e.crc, true);
      local.setUint32(18, e.comp, true);
      local.setUint32(22, e.unc, true);
      local.setUint16(26, nome.length, true);
      blocos.push(new Uint8Array(local.buffer), nome, e.dados);
      const dir = new DataView(new ArrayBuffer(46));
      dir.setUint32(0, 0x02014b50, true);
      dir.setUint16(4, 20, true);
      dir.setUint16(6, 20, true);
      dir.setUint16(8, 0x0800, true);
      dir.setUint16(10, e.metodo, true);
      dir.setUint16(14, 0x21, true);
      dir.setUint32(16, e.crc, true);
      dir.setUint32(20, e.comp, true);
      dir.setUint32(24, e.unc, true);
      dir.setUint16(28, nome.length, true);
      dir.setUint32(42, deslocamento, true);
      central.push(new Uint8Array(dir.buffer), nome);
      deslocamento += 30 + nome.length + e.comp;
    }
    const tamCentral = central.reduce((s, b) => s + b.length, 0);
    const fimZip = new DataView(new ArrayBuffer(22));
    fimZip.setUint32(0, 0x06054b50, true);
    fimZip.setUint16(8, saida.length, true);
    fimZip.setUint16(10, saida.length, true);
    fimZip.setUint32(12, tamCentral, true);
    fimZip.setUint32(16, deslocamento, true);
    const todos = [...blocos, ...central, new Uint8Array(fimZip.buffer)];
    const resultado = new Uint8Array(todos.reduce((s, b) => s + b.length, 0));
    let pos = 0;
    for (const b of todos) {
      resultado.set(b, pos);
      pos += b.length;
    }
    return { dados: resultado, enxugado: true, abasMantidas: mantidas.map((a) => a.nome) };
  } catch (erro) {
    return sem(erro instanceof Error ? erro.message : "falha ao enxugar");
  }
}

export function coletarSharePoint(config: ConfigColeta, enxugar: typeof enxugarXlsx): void {
  const EXTENSOES = /\.(xlsx|xlsm|xls|csv)$/i;
  const norm = (t: string) =>
    t
      .normalize("NFKD")
      .replace(/\p{M}/gu, "")
      .toLowerCase()
      .trim();
  const caixa = document.createElement("div");
  caixa.style.cssText =
    "position:fixed;z-index:2147483647;right:16px;bottom:16px;width:400px;padding:14px 16px;" +
    "background:#1f4e8c;color:#fff;font:14px/1.4 system-ui,sans-serif;border-radius:8px;" +
    "box-shadow:0 4px 18px rgba(0,0,0,.35);white-space:pre-wrap";
  document.body.appendChild(caixa);
  const mostrar = (texto: string) => {
    caixa.textContent = `Central de Planilhas — coleta\n${texto}`;
  };

  const crcTabela = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let c = i;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    crcTabela[i] = c >>> 0;
  }
  const crc32 = (dados: Uint8Array) => {
    let c = 0xffffffff;
    for (let i = 0; i < dados.length; i++) c = crcTabela[(c ^ dados[i]!) & 0xff]! ^ (c >>> 8);
    return (c ^ 0xffffffff) >>> 0;
  };

  /** Zip sem compressão (as planilhas já são comprimidas), nomes em UTF-8. */
  const montarZip = (entradas: Array<{ nome: string; dados: Uint8Array }>) => {
    const codificador = new TextEncoder();
    const partes: Uint8Array[] = [];
    const central: Uint8Array[] = [];
    let deslocamento = 0;
    for (const e of entradas) {
      const nome = codificador.encode(e.nome);
      const crc = crc32(e.dados);
      const local = new DataView(new ArrayBuffer(30));
      local.setUint32(0, 0x04034b50, true);
      local.setUint16(4, 20, true);
      local.setUint16(6, 0x0800, true);
      local.setUint16(12, 0x21, true);
      local.setUint32(14, crc, true);
      local.setUint32(18, e.dados.length, true);
      local.setUint32(22, e.dados.length, true);
      local.setUint16(26, nome.length, true);
      partes.push(new Uint8Array(local.buffer), nome, e.dados);
      const dir = new DataView(new ArrayBuffer(46));
      dir.setUint32(0, 0x02014b50, true);
      dir.setUint16(4, 20, true);
      dir.setUint16(6, 20, true);
      dir.setUint16(8, 0x0800, true);
      dir.setUint16(14, 0x21, true);
      dir.setUint32(16, crc, true);
      dir.setUint32(20, e.dados.length, true);
      dir.setUint32(24, e.dados.length, true);
      dir.setUint16(28, nome.length, true);
      dir.setUint32(42, deslocamento, true);
      central.push(new Uint8Array(dir.buffer), nome);
      deslocamento += 30 + nome.length + e.dados.length;
    }
    const tamanhoCentral = central.reduce((s, p) => s + p.length, 0);
    const fim = new DataView(new ArrayBuffer(22));
    fim.setUint32(0, 0x06054b50, true);
    fim.setUint16(8, entradas.length, true);
    fim.setUint16(10, entradas.length, true);
    fim.setUint32(12, tamanhoCentral, true);
    fim.setUint32(16, deslocamento, true);
    return new Blob([...partes, ...central, new Uint8Array(fim.buffer)] as BlobPart[], { type: "application/zip" });
  };

  const executar = async () => {
    const contexto = (window as unknown as { _spPageContextInfo?: { webAbsoluteUrl?: string } })._spPageContextInfo;
    const site =
      contexto?.webAbsoluteUrl ??
      location.origin + (location.pathname.match(/^\/(?:sites|teams)\/[^/]+/)?.[0] ?? "");
    const cabecalhos = { Accept: "application/json;odata=nometadata" };
    const json = async (url: string) => {
      const resposta = await fetch(url, { headers: cabecalhos, credentials: "include" });
      if (!resposta.ok) throw new Error(`O SharePoint respondeu ${resposta.status} em ${url}`);
      return resposta.json();
    };
    const ignorar = config.ignorarSubpastas ? new RegExp(config.ignorarSubpastas, "i") : null;
    const pasta = config.pasta.replace(/^\/+|\/+$/g, "");

    mostrar("Listando as bibliotecas de documentos…");
    const todas = (
      await json(
        `${site}/_api/web/lists?$filter=BaseTemplate eq 101 and Hidden eq false&$select=Id,Title,RootFolder/ServerRelativeUrl&$expand=RootFolder`,
      )
    ).value as Array<{ Id: string; Title: string; RootFolder: { ServerRelativeUrl: string } }>;
    const bibliotecas = config.biblioteca ? todas.filter((b) => norm(b.Title) === norm(config.biblioteca)) : todas;
    if (bibliotecas.length === 0) {
      mostrar(`Biblioteca "${config.biblioteca}" não encontrada. Existem: ${todas.map((b) => b.Title).join(", ")}.`);
      return;
    }

    const arquivos: Array<{ caminho: string; relativo: string; modificado: string }> = [];
    let pulados = 0;
    for (const b of bibliotecas) {
      const raiz = b.RootFolder.ServerRelativeUrl.replace(/\/$/, "");
      let url: string | undefined =
        `${site}/_api/web/lists(guid'${b.Id}')/items?$select=FileRef,FileLeafRef,FSObjType,Modified&$top=5000`;
      while (url) {
        mostrar(`Listando "${b.Title}"… ${arquivos.length} planilhas até agora.`);
        const pagina = await json(url);
        for (const item of pagina.value as Array<{ FileRef: string; FileLeafRef: string; FSObjType: number; Modified: string }>) {
          if (item.FSObjType !== 0 || !EXTENSOES.test(item.FileLeafRef)) continue;
          let relativo = item.FileRef.startsWith(`${raiz}/`) ? item.FileRef.slice(raiz.length + 1) : item.FileRef;
          if (pasta) {
            if (!relativo.startsWith(`${pasta}/`)) continue;
          }
          const subpastas = (pasta ? relativo.slice(pasta.length + 1) : relativo).split("/").slice(0, -1);
          if (ignorar && subpastas.some((s) => ignorar.test(s))) {
            pulados++;
            continue;
          }
          if (bibliotecas.length > 1) relativo = `${b.Title}/${relativo}`;
          arquivos.push({ caminho: item.FileRef, relativo, modificado: item.Modified });
        }
        url = pagina["odata.nextLink"];
      }
    }
    if (arquivos.length === 0) {
      mostrar("Nenhuma planilha encontrada com essa configuração.");
      return;
    }

    const entradas: Array<{ nome: string; dados: Uint8Array }> = [];
    const situacao = new Map<string, string>();
    let feitos = 0;
    let bytesOriginais = 0;
    let bytesFinais = 0;
    const fila = [...arquivos];
    const trabalhador = async () => {
      for (let a = fila.shift(); a; a = fila.shift()) {
        try {
          const resposta = await fetch(encodeURI(a.caminho).replace(/#/g, "%23"), { credentials: "include" });
          if (!resposta.ok) throw new Error(String(resposta.status));
          let dados: Uint8Array = new Uint8Array(await resposta.arrayBuffer());
          bytesOriginais += dados.length;
          let nota = "baixado";
          if (/\.(xlsx|xlsm)$/i.test(a.caminho)) {
            const r = await enxugar(dados, config.abas);
            if (r.enxugado) {
              dados = r.dados;
              nota = `enxugado (${r.abasMantidas.join(", ")})`;
            } else {
              nota = `original (${r.motivo ?? "não enxugado"})`;
            }
          }
          bytesFinais += dados.length;
          entradas.push({ nome: a.relativo, dados });
          situacao.set(a.relativo, nota);
        } catch (erro) {
          situacao.set(a.relativo, `falhou (${erro instanceof Error ? erro.message : "erro"})`);
        }
        feitos++;
        mostrar(
          `Baixando e enxugando: ${feitos} de ${arquivos.length}\n` +
            `${(bytesOriginais / 1e6).toFixed(0)} MB baixados → ${(bytesFinais / 1e6).toFixed(0)} MB no zip` +
            (pulados ? `\n${pulados} planilhas de subpastas ignoradas.` : ""),
        );
      }
    };
    await Promise.all([trabalhador(), trabalhador(), trabalhador()]);

    // Lista da coleta, lida pela tela Consolidar.
    const aspas = (t: string) => `"${t.replace(/"/g, '""')}"`;
    const linhas = ["caminho;modificado;situacao"];
    for (const a of arquivos) linhas.push([aspas(a.relativo), aspas(a.modificado), aspas(situacao.get(a.relativo) ?? "")].join(";"));
    entradas.push({ nome: "_coleta.csv", dados: new TextEncoder().encode(`\ufeff${linhas.join("\r\n")}\r\n`) });

    entradas.sort((x, y) => (x.nome < y.nome ? -1 : 1));
    const link = document.createElement("a");
    link.href = URL.createObjectURL(montarZip(entradas));
    link.download = `sharepoint-planilhas-${new Date().toISOString().slice(0, 10)}.zip`;
    document.body.appendChild(link);
    link.click();
    link.remove();
    const falhas = [...situacao.values()].filter((s) => s.startsWith("falhou")).length;
    mostrar(
      `Pronto: ${entradas.length - 1} planilhas no zip (${(bytesFinais / 1e6).toFixed(0)} MB).` +
        (falhas ? `\n${falhas} não baixaram (estão em _coleta.csv).` : "") +
        "\nAbra a tela Consolidar da Central e escolha o zip.",
    );
    setTimeout(() => caixa.remove(), 30000);
  };

  executar().catch((erro: unknown) => {
    mostrar(`Erro: ${erro instanceof Error ? erro.message : String(erro)}\nVerifique se está numa página do site do SharePoint.`);
  });
}

/** Texto do favorito, com a configuração embutida: arrastar para a barra de favoritos. */
export function enderecoFavorito(config: ConfigColeta = CONFIG_COLETA_PADRAO): string {
  const codigo = `(${coletarSharePoint.toString()})(${JSON.stringify(config)}, ${enxugarXlsx.toString()})`;
  return `javascript:${encodeURIComponent(codigo)}`;
}
