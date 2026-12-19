// Coletor do SharePoint, usado como favorito (bookmarklet). Roda DENTRO da página do SharePoint,
// com a sessão de quem já está logado: lista as bibliotecas de documentos do site, baixa todas as
// planilhas e entrega um único .zip, mantendo as pastas (uma por posto). Nada é enviado a outro
// lugar: o zip é montado no próprio navegador e baixado no computador.
//
// A função precisa ser autocontida (sem importar nada), porque vira o texto do favorito.

export function coletarSharePoint(): void {
  const EXTENSOES = /\.(xlsx|xlsm|xls|csv)$/i;
  const caixa = document.createElement("div");
  caixa.style.cssText =
    "position:fixed;z-index:2147483647;right:16px;bottom:16px;width:380px;padding:14px 16px;" +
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

  /** Zip sem compressão (xlsx já é comprimido), nomes em UTF-8. */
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
    const caminhoSite = new URL(site).pathname.replace(/\/$/, "");
    const cabecalhos = { Accept: "application/json;odata=nometadata" };
    const json = async (url: string) => {
      const resposta = await fetch(url, { headers: cabecalhos, credentials: "include" });
      if (!resposta.ok) throw new Error(`O SharePoint respondeu ${resposta.status} em ${url}`);
      return resposta.json();
    };

    mostrar("Listando as bibliotecas de documentos…");
    const bibliotecas = (
      await json(`${site}/_api/web/lists?$filter=BaseTemplate eq 101 and Hidden eq false&$select=Id,Title`)
    ).value as Array<{ Id: string; Title: string }>;

    const arquivos: Array<{ caminho: string; modificado: string }> = [];
    for (const b of bibliotecas) {
      let url: string | undefined =
        `${site}/_api/web/lists(guid'${b.Id}')/items?$select=FileRef,FileLeafRef,FSObjType,Modified&$top=5000`;
      while (url) {
        mostrar(`Listando "${b.Title}"… ${arquivos.length} planilhas até agora.`);
        const pagina = await json(url);
        for (const item of pagina.value as Array<{ FileRef: string; FileLeafRef: string; FSObjType: number; Modified: string }>) {
          if (item.FSObjType === 0 && EXTENSOES.test(item.FileLeafRef)) {
            arquivos.push({ caminho: item.FileRef, modificado: item.Modified });
          }
        }
        url = pagina["odata.nextLink"];
      }
    }
    if (arquivos.length === 0) {
      mostrar("Nenhuma planilha encontrada neste site.");
      return;
    }

    const entradas: Array<{ nome: string; dados: Uint8Array }> = [];
    const falhas: string[] = [];
    let feitos = 0;
    const fila = [...arquivos];
    const trabalhador = async () => {
      for (let a = fila.shift(); a; a = fila.shift()) {
        try {
          const resposta = await fetch(encodeURI(a.caminho).replace(/#/g, "%23"), { credentials: "include" });
          if (!resposta.ok) throw new Error(String(resposta.status));
          const relativo = a.caminho.startsWith(`${caminhoSite}/`) ? a.caminho.slice(caminhoSite.length + 1) : a.caminho.replace(/^\//, "");
          entradas.push({ nome: relativo, dados: new Uint8Array(await resposta.arrayBuffer()) });
        } catch (erro) {
          falhas.push(`${a.caminho} (${erro instanceof Error ? erro.message : "erro"})`);
        }
        feitos++;
        mostrar(`Baixando planilhas: ${feitos} de ${arquivos.length}…${falhas.length ? `\n${falhas.length} falharam.` : ""}`);
      }
    };
    await Promise.all([trabalhador(), trabalhador(), trabalhador(), trabalhador()]);

    // Lista da coleta, lida pela tela Consolidar (data de modificação de cada arquivo).
    const aspas = (t: string) => `"${t.replace(/"/g, '""')}"`;
    const linhas = ["caminho;modificado;baixado"];
    for (const a of arquivos) {
      const relativo = a.caminho.startsWith(`${caminhoSite}/`) ? a.caminho.slice(caminhoSite.length + 1) : a.caminho;
      const ok = !falhas.some((f) => f.startsWith(`${a.caminho} (`));
      linhas.push([aspas(relativo), aspas(a.modificado), ok ? "sim" : "não"].join(";"));
    }
    entradas.push({ nome: "_coleta.csv", dados: new TextEncoder().encode(`\ufeff${linhas.join("\r\n")}\r\n`) });

    entradas.sort((x, y) => (x.nome < y.nome ? -1 : 1));
    const link = document.createElement("a");
    link.href = URL.createObjectURL(montarZip(entradas));
    link.download = `sharepoint-planilhas-${new Date().toISOString().slice(0, 10)}.zip`;
    document.body.appendChild(link);
    link.click();
    link.remove();
    mostrar(
      `Pronto: ${entradas.length - 1} planilhas no zip.` +
        (falhas.length ? `\n${falhas.length} não baixaram (estão em _coleta.csv).` : "") +
        "\nAbra a tela Consolidar da Central e escolha o zip.",
    );
    setTimeout(() => caixa.remove(), 20000);
  };

  executar().catch((erro: unknown) => {
    mostrar(`Erro: ${erro instanceof Error ? erro.message : String(erro)}\nVerifique se está numa página do site do SharePoint.`);
  });
}

/** Texto do favorito: arrastar para a barra de favoritos. */
export function enderecoFavorito(): string {
  return `javascript:${encodeURIComponent(`(${coletarSharePoint.toString()})()`)}`;
}
