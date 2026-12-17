export type NomeTela =
  | "entrar"
  | "buscar"
  | "patrimonio"
  | "comparar"
  | "alteracoes"
  | "enviar"
  | "coletas"
  | "planilhas";

export type Rota =
  | { tela: "entrar" }
  | { tela: "buscar" }
  | { tela: "patrimonio"; busca: string }
  | { tela: "comparar" }
  | { tela: "alteracoes"; fonte?: string; tipo?: string; coleta?: number; pagina?: number }
  | { tela: "enviar" }
  | { tela: "coletas" }
  | { tela: "planilhas" };

export function analisarHash(hashBruto: string): Rota {
  const semSustenido = hashBruto.startsWith("#") ? hashBruto.slice(1) : hashBruto;
  const idxQuery = semSustenido.indexOf("?");
  const caminhoBruto = idxQuery >= 0 ? semSustenido.slice(0, idxQuery) : semSustenido;
  const queryBruta = idxQuery >= 0 ? semSustenido.slice(idxQuery + 1) : "";
  const caminho = caminhoBruto.replace(/\/+$/, "") || "/";

  if (caminho === "/entrar") return { tela: "entrar" };
  if (caminho === "/" || caminho === "") return { tela: "buscar" };
  if (caminho === "/comparar") return { tela: "comparar" };
  if (caminho === "/enviar") return { tela: "enviar" };
  if (caminho === "/coletas") return { tela: "coletas" };
  if (caminho === "/planilhas") return { tela: "planilhas" };

  if (caminho === "/alteracoes") {
    const params = new URLSearchParams(queryBruta);
    const rota: Rota = { tela: "alteracoes" };
    const fonte = params.get("fonte")?.trim();
    const tipo = params.get("tipo")?.trim();
    const coletaStr = params.get("coleta")?.trim();
    const paginaStr = params.get("pagina")?.trim();
    if (fonte) rota.fonte = fonte;
    if (tipo) rota.tipo = tipo;
    if (coletaStr && /^\d+$/.test(coletaStr)) {
      const n = Number(coletaStr);
      if (Number.isSafeInteger(n) && n >= 1) rota.coleta = n;
    }
    if (paginaStr && /^\d+$/.test(paginaStr)) {
      const p = Number(paginaStr);
      if (Number.isSafeInteger(p) && p >= 1) rota.pagina = p;
    }
    return rota;
  }

  if (caminho.startsWith("/patrimonio/")) {
    const codificado = caminho.slice("/patrimonio/".length);
    let busca = codificado;
    try {
      busca = decodeURIComponent(codificado);
    } catch {
      busca = codificado;
    }
    return { tela: "patrimonio", busca };
  }

  return { tela: "buscar" };
}

export function linkPatrimonio(busca: string): string {
  return `#/patrimonio/${encodeURIComponent(busca)}`;
}

export function linkAlteracoes(filtro: {
  fonte?: string;
  tipo?: string;
  coleta?: number | null;
  pagina?: number;
} = {}): string {
  const params = new URLSearchParams();
  if (filtro.fonte) params.set("fonte", filtro.fonte);
  if (filtro.tipo) params.set("tipo", filtro.tipo);
  if (filtro.coleta) params.set("coleta", String(filtro.coleta));
  if (filtro.pagina && filtro.pagina > 1) params.set("pagina", String(filtro.pagina));
  const qs = params.toString();
  return qs ? `#/alteracoes?${qs}` : "#/alteracoes";
}
