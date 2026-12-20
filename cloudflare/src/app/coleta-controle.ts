// Favorito (bookmarklet) que lê, no site da CPAT no SharePoint, as listas de controle dos
// inventários: situação do inventário anual de cada posto, da SERE e dos escritórios regionais,
// o Histórico de Alterações das planilhas dos postos, os postos não siafizados e a lista de
// arquivos da Conciliação Contábil. Só lê; nada é alterado no SharePoint e nenhuma planilha é
// baixada. Entrega um .json pequeno, que a tela "Controle dos inventários" da Central abre.
// Quem alterou cada planilha não entra no arquivo: só posto, arquivo, versão e data.
//
// A função precisa ser autocontida (sem importar nada), porque vira o texto do favorito.

export interface ConfigControle {
  postos: string;
  sere: string;
  regionais: string;
  historico: string;
  naoSiafizados: string;
  conciliacao: string;
}

/** Títulos das listas no site da CPAT (comparados sem acento, maiúsculas e espaços extras). */
export const CONFIG_CONTROLE_PADRAO: ConfigControle = {
  postos: "ControleInventários_Postos",
  sere: "ControleInventários_SERE",
  regionais: "ControleInventário_EscritóriosRegionais",
  historico: "Histórico de Alterações",
  naoSiafizados: "Postos Não Siafizados - Exportação",
  conciliacao: "CONCILIAÇÃO CONTÁBIL",
};

export function coletarControleCpat(config: ConfigControle): void {
  const norm = (t: string) =>
    String(t ?? "")
      .normalize("NFKD")
      .replace(/\p{M}/gu, "")
      .toLowerCase()
      .replace(/\s+/g, " ")
      .trim();
  const caixa = document.createElement("div");
  caixa.style.cssText =
    "position:fixed;z-index:2147483647;right:16px;bottom:16px;width:400px;padding:14px 16px;" +
    "background:#1f4e8c;color:#fff;font:14px/1.4 system-ui,sans-serif;border-radius:8px;" +
    "box-shadow:0 4px 18px rgba(0,0,0,.35);white-space:pre-wrap";
  document.body.appendChild(caixa);
  const mostrar = (texto: string) => {
    caixa.textContent = `Central de Planilhas — controle da CPAT\n${texto}`;
  };

  type Lista = { Id: string; Title: string; BaseTemplate: number; RootFolder: { ServerRelativeUrl: string } };
  type Campo = { Title: string; InternalName: string; TypeAsString: string };

  const executar = async () => {
    const contexto = (window as unknown as { _spPageContextInfo?: { webAbsoluteUrl?: string } })._spPageContextInfo;
    const site =
      contexto?.webAbsoluteUrl ?? location.origin + (location.pathname.match(/^\/(?:sites|teams)\/[^/]+/)?.[0] ?? "");
    const json = async (url: string) => {
      const r = await fetch(url, { headers: { Accept: "application/json;odata=nometadata" }, credentials: "include" });
      if (!r.ok) throw new Error(`O SharePoint respondeu ${r.status}.`);
      return r.json();
    };
    mostrar("Procurando as listas de controle…");
    const listas = (
      await json(`${site}/_api/web/lists?$filter=Hidden eq false&$select=Id,Title,BaseTemplate,RootFolder/ServerRelativeUrl&$expand=RootFolder`)
    ).value as Lista[];
    const achar = (titulo: string) => listas.find((l) => norm(l.Title) === norm(titulo)) ?? null;
    const faltando: string[] = [];

    /** Itens de uma lista, com as colunas pelo título que aparece na tela (sem "Modificado por"). */
    const lerLista = async (titulo: string, manter?: RegExp) => {
      // Nada que identifique pessoas: quem alterou, autor, e-mail, responsável.
      const proibidas = /modificad.*por|autor|editor|e-?mail|usuario|responsavel|servidor|nome do/;
      const lista = achar(titulo);
      if (!lista) {
        faltando.push(titulo);
        return null;
      }
      const campos = (
        await json(`${site}/_api/web/lists(guid'${lista.Id}')/fields?$filter=Hidden eq false&$select=Title,InternalName,TypeAsString`)
      ).value as Campo[];
      const uteis = campos.filter(
        (c) =>
          // "_x0032_025" é a coluna "2025": nomes internos que começam com "_x00" são de colunas comuns.
          (c.InternalName === "Title" ||
            !/^(_(?!x00)|ContentType|Attachments|Edit|DocIcon|LinkTitle|SelectTitle|ItemChildCount|FolderChildCount|AppAuthor|AppEditor|ComplianceAsset)/.test(c.InternalName)) &&
          !["Created", "Modified", "Author", "Editor", "ID"].includes(c.InternalName) &&
          !proibidas.test(norm(c.Title)) &&
          (!manter || manter.test(norm(c.Title))) &&
          !/^(Computed|Lookup|User|UserMulti)$/.test(c.TypeAsString),
      );
      // Na API, o nome interno que começa com "_" (como "_x0032_026") vem com o prefixo "OData_".
      const rest = (n: string) => (n.startsWith("_") ? `OData_${n}` : n);
      const colunas = uteis.map((c) => c.Title.trim());
      const linhas: Array<Record<string, string | null>> = [];
      let url: string | undefined = `${site}/_api/web/lists(guid'${lista.Id}')/items?$top=5000&$select=Id,Modified,${uteis.map((c) => rest(c.InternalName)).join(",")}`;
      while (url) {
        mostrar(`Lendo "${lista.Title}"… ${linhas.length} itens.`);
        const pagina = await json(url);
        for (const item of pagina.value as Array<Record<string, unknown>>) {
          const linha: Record<string, string | null> = { _modificado: String(item.Modified ?? "") };
          uteis.forEach((c, i) => {
            if (colunas[i] === "_modificado") return;
            const v = item[rest(c.InternalName)];
            // Múltipla escolha vem como lista ("Falta Assinatura" + "Falta Dependência"); link, como objeto.
            linha[colunas[i]!] =
              v === null || v === undefined
                ? null
                : Array.isArray(v)
                  ? v.map((x) => String(x).trim()).join(" + ")
                  : typeof v === "object"
                    ? String((v as { Url?: string }).Url ?? JSON.stringify(v))
                    : String(v).trim();
          });
          linhas.push(linha);
        }
        url = pagina["odata.nextLink"];
      }
      return { titulo: lista.Title, colunas, linhas };
    };

    const postos = await lerLista(config.postos);
    const sere = await lerLista(config.sere);
    const regionais = await lerLista(config.regionais);
    // Do histórico, só o necessário (o link sai do caminho, em "Dependencia").
    const historico = await lerLista(config.historico, /^(datamodificacao|versao|dependencia|posto|arquivos)$/);
    const naoSiafizados = await lerLista(config.naoSiafizados);

    let conciliacao: Array<{ arquivo: string; modificado: string; link: string }> | null = null;
    const biblioteca = achar(config.conciliacao);
    if (biblioteca && biblioteca.BaseTemplate === 101) {
      mostrar(`Lendo "${biblioteca.Title}"…`);
      const raiz = biblioteca.RootFolder.ServerRelativeUrl.replace(/\/$/, "");
      const itens: Array<{ FileRef: string; FSObjType: number; Modified: string }> = [];
      let url: string | undefined = `${site}/_api/web/lists(guid'${biblioteca.Id}')/items?$top=5000&$select=FileRef,FSObjType,Modified`;
      while (url) {
        const pagina = await json(url);
        itens.push(...(pagina.value as typeof itens));
        url = pagina["odata.nextLink"];
      }
      // Cada parte do caminho codificada: "#" e "?" no nome do arquivo não quebram o link.
      const link = (ref: string) => location.origin + ref.split("/").map(encodeURIComponent).join("/") + "?web=1";
      conciliacao = itens
        .filter((i) => i.FSObjType === 0 && i.FileRef.startsWith(`${raiz}/`))
        .map((i) => ({ arquivo: i.FileRef.slice(raiz.length + 1), modificado: i.Modified, link: link(i.FileRef) }));
    } else {
      faltando.push(config.conciliacao);
    }

    const dados = { tipo: "controle-cpat", versao: 1, geradoEm: new Date().toISOString(), site, postos, sere, regionais, historico, naoSiafizados, conciliacao, faltando };
    const a = document.createElement("a");
    a.href = URL.createObjectURL(new Blob([JSON.stringify(dados)], { type: "application/json" }));
    a.download = `controle-cpat-${new Date().toISOString().slice(0, 10)}.json`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    mostrar(
      `Pronto: ${postos?.linhas.length ?? 0} postos, ${historico?.linhas.length ?? 0} registros do histórico.` +
        (faltando.length ? `\nNão encontrei: ${faltando.join("; ")}.` : "") +
        '\nAbra a tela "Controle dos inventários" da Central e escolha o arquivo .json.',
    );
    setTimeout(() => caixa.remove(), 30000);
  };

  executar().catch((erro: unknown) => {
    mostrar(`Erro: ${erro instanceof Error ? erro.message : String(erro)}\nVerifique se está no site da CPAT no SharePoint.`);
  });
}

export function enderecoFavoritoControle(config: ConfigControle = CONFIG_CONTROLE_PADRAO): string {
  return `javascript:${encodeURIComponent(`(${coletarControleCpat.toString()})(${JSON.stringify(config)})`)}`;
}
