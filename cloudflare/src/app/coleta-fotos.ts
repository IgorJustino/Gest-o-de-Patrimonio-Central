// Favorito (bookmarklet) que lista a pasta de fotos do relatório fotográfico do AHAR no
// SharePoint da CGPH. Só lê os nomes e as datas dos arquivos (nenhuma foto é baixada) e entrega
// uma lista .csv, que a tela "Fotos do AHAR" da Central transforma em "quem enviou / quem não".
//
// A função precisa ser autocontida (sem importar nada), porque vira o texto do favorito.

export interface ConfigFotos {
  /** Título da biblioteca das fotos (comparado sem acento e sem maiúsculas). */
  biblioteca: string;
}

export const CONFIG_FOTOS_PADRAO: ConfigFotos = {
  biblioteca: "Relatório Fotográfico - AHAR dos Postos no Exterior e ERs",
};

export function coletarFotosAhar(config: ConfigFotos): void {
  const norm = (t: string) =>
    t
      .normalize("NFKD")
      .replace(/\p{M}/gu, "")
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, " ")
      .trim();
  const caixa = document.createElement("div");
  caixa.style.cssText =
    "position:fixed;z-index:2147483647;right:16px;bottom:16px;width:380px;padding:14px 16px;" +
    "background:#1f4e8c;color:#fff;font:14px/1.4 system-ui,sans-serif;border-radius:8px;" +
    "box-shadow:0 4px 18px rgba(0,0,0,.35);white-space:pre-wrap";
  document.body.appendChild(caixa);
  const mostrar = (texto: string) => {
    caixa.textContent = `Central de Planilhas — fotos do AHAR\n${texto}`;
  };

  const executar = async () => {
    const contexto = (window as unknown as { _spPageContextInfo?: { webAbsoluteUrl?: string } })._spPageContextInfo;
    const site =
      contexto?.webAbsoluteUrl ??
      location.origin + (location.pathname.match(/^\/(?:sites|teams)\/[^/]+/)?.[0] ?? "");
    const json = async (url: string) => {
      const r = await fetch(url, { headers: { Accept: "application/json;odata=nometadata" }, credentials: "include" });
      if (!r.ok) throw new Error(`O SharePoint respondeu ${r.status}.`);
      return r.json();
    };
    mostrar("Procurando a biblioteca das fotos…");
    const listas = (
      await json(
        `${site}/_api/web/lists?$filter=BaseTemplate eq 101 and Hidden eq false&$select=Id,Title,RootFolder/ServerRelativeUrl&$expand=RootFolder`,
      )
    ).value as Array<{ Id: string; Title: string; RootFolder: { ServerRelativeUrl: string } }>;
    const alvo = norm(config.biblioteca);
    const lista = listas.find((l) => norm(l.Title) === alvo) ?? listas.find((l) => norm(l.Title).includes("fotograf"));
    if (!lista) {
      mostrar(`Biblioteca "${config.biblioteca}" não encontrada neste site. Abra o site da CGPH e clique de novo.`);
      return;
    }
    const raiz = lista.RootFolder.ServerRelativeUrl.replace(/\/$/, "");
    const linhas = ["tipo;caminho;criado;modificado;link"];
    const aspas = (t: string) => `"${t.replace(/"/g, '""')}"`;
    let url: string | undefined =
      `${site}/_api/web/lists(guid'${lista.Id}')/items?$select=FileRef,FSObjType,Created,Modified&$top=5000`;
    let total = 0;
    while (url) {
      mostrar(`Listando "${lista.Title}"… ${total} itens até agora.`);
      const pagina = await json(url);
      for (const item of pagina.value as Array<{ FileRef: string; FSObjType: number; Created: string; Modified: string }>) {
        if (!item.FileRef.startsWith(`${raiz}/`)) continue;
        const link = location.origin + encodeURI(item.FileRef).replace(/#/g, "%23");
        linhas.push(
          [item.FSObjType === 1 ? "pasta" : "arquivo", item.FileRef.slice(raiz.length + 1), item.Created, item.Modified, link]
            .map(aspas)
            .join(";"),
        );
        total++;
      }
      url = pagina["odata.nextLink"];
    }
    const a = document.createElement("a");
    a.href = URL.createObjectURL(new Blob([`\ufeff${linhas.join("\r\n")}\r\n`], { type: "text/csv" }));
    a.download = `fotos-ahar-${new Date().toISOString().slice(0, 10)}.csv`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    mostrar(`Pronto: ${total} itens listados (nenhuma foto foi baixada).\nAbra a tela "Fotos do AHAR" da Central e escolha o arquivo .csv.`);
    setTimeout(() => caixa.remove(), 30000);
  };

  executar().catch((erro: unknown) => {
    mostrar(`Erro: ${erro instanceof Error ? erro.message : String(erro)}\nVerifique se está no site da CGPH no SharePoint.`);
  });
}

export function enderecoFavoritoFotos(config: ConfigFotos = CONFIG_FOTOS_PADRAO): string {
  return `javascript:${encodeURIComponent(`(${coletarFotosAhar.toString()})(${JSON.stringify(config)})`)}`;
}
