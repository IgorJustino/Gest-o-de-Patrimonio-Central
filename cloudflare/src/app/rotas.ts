export type NomeTela =
  | "inicio"
  | "cgph"
  | "cpat"
  | "entrar"
  | "buscar"
  | "patrimonio"
  | "comparar"
  | "alteracoes"
  | "enviar"
  | "coletas"
  | "cadastro"
  | "bem"
  | "carga"
  | "ocorrencias"
  | "planilhas"
  | "postos"
  | "postos-fotos"
  | "postos-acervo"
  | "postos-painel"
  | "postos-versoes"
  | "postos-mudancas"
  | "cpat-controle"
  | "postos-consolidar";

export interface FiltroAcervo {
  posto?: string;
  q?: string;
  /** Onde procurar o texto: tudo, numero, descricao, local, posto ou pais. */
  campo?: string;
  pais?: string;
  /** Chancelaria, Residência, Centro cultural ou Outras. */
  dep?: string;
}

export type Rota =
  | { tela: "inicio" }
  | { tela: "cgph" }
  | { tela: "cpat" }
  | { tela: "entrar" }
  | { tela: "buscar" }
  | { tela: "patrimonio"; busca: string }
  | {
      tela: "comparar";
      a?: string;
      b?: string;
      status?: string;
      campo?: string;
      campos?: string[];
      q?: string;
      pagina?: number;
    }
  | { tela: "alteracoes"; fonte?: string; tipo?: string; coleta?: number; pagina?: number }
  | { tela: "enviar"; fonte?: string; substituir?: number }
  | { tela: "coletas" }
  | { tela: "cadastro"; q?: string; filtro?: string; pagina?: number }
  | { tela: "bem"; numero: string }
  | { tela: "carga" }
  | { tela: "ocorrencias"; tipo?: string; fonte?: string; pagina?: number }
  | { tela: "planilhas" }
  | { tela: "postos" }
  | { tela: "postos-fotos"; filtro?: string }
  | ({ tela: "postos-acervo" } & FiltroAcervo)
  | { tela: "postos-painel" }
  | { tela: "postos-versoes" }
  | { tela: "postos-mudancas"; posto?: string }
  | { tela: "cpat-controle"; aba?: string; desde?: string }
  | { tela: "postos-consolidar" };

function inteiroPositivo(valor: string | null): number | undefined {
  if (!valor || !/^\d+$/.test(valor.trim())) return;
  const numero = Number(valor);
  if (Number.isSafeInteger(numero) && numero >= 1) return numero;
}

function decodificarSegmento(codificado: string): string {
  try {
    return decodeURIComponent(codificado);
  } catch {
    return codificado;
  }
}

export function analisarHash(hashBruto: string): Rota {
  const semSustenido = hashBruto.startsWith("#") ? hashBruto.slice(1) : hashBruto;
  const idxQuery = semSustenido.indexOf("?");
  const caminhoBruto = idxQuery >= 0 ? semSustenido.slice(0, idxQuery) : semSustenido;
  const queryBruta = idxQuery >= 0 ? semSustenido.slice(idxQuery + 1) : "";
  const caminho = caminhoBruto.replace(/\/+$/, "") || "/";

  if (caminho === "/entrar") return { tela: "entrar" };
  if (caminho === "/" || caminho === "") return { tela: "inicio" };
  if (caminho === "/buscar") return { tela: "buscar" };
  if (caminho === "/cgph") return { tela: "cgph" };
  if (caminho === "/cpat") return { tela: "cpat" };
  if (caminho === "/postos/painel") return { tela: "postos-painel" };
  if (caminho === "/postos/versoes") return { tela: "postos-versoes" };
  if (caminho === "/cpat/controle") {
    const p = new URLSearchParams(queryBruta);
    const rota: Rota = { tela: "cpat-controle" };
    const aba = p.get("aba")?.trim();
    const desde = p.get("desde")?.trim();
    if (aba) rota.aba = aba;
    if (desde) rota.desde = desde;
    return rota;
  }
  if (caminho === "/postos/mudancas") {
    const posto = new URLSearchParams(queryBruta).get("posto")?.trim();
    return posto ? { tela: "postos-mudancas", posto } : { tela: "postos-mudancas" };
  }
  if (caminho === "/comparar") {
    const params = new URLSearchParams(queryBruta);
    const rota: Rota = { tela: "comparar" };
    const a = params.get("a")?.trim();
    const b = params.get("b")?.trim();
    const status = params.get("status")?.trim();
    const campo = params.get("campo")?.trim();
    const camposStr = params.get("campos")?.trim();
    const q = params.get("q")?.trim();
    const pagina = inteiroPositivo(params.get("pagina"));
    if (a) rota.a = a;
    if (b) rota.b = b;
    if (status) rota.status = status;
    if (campo) rota.campo = campo;
    if (camposStr) {
      const lista = camposStr.split(",").map((s) => s.trim()).filter(Boolean);
      if (lista.length > 0) rota.campos = lista;
    }
    if (q) rota.q = q;
    if (pagina !== undefined) rota.pagina = pagina;
    return rota;
  }
  if (caminho === "/enviar") {
    const params = new URLSearchParams(queryBruta);
    const rota: Rota = { tela: "enviar" };
    const fonte = params.get("fonte")?.trim();
    const substituir = inteiroPositivo(params.get("substituir"));
    if (fonte) rota.fonte = fonte;
    if (substituir !== undefined) rota.substituir = substituir;
    return rota;
  }
  if (caminho === "/coletas") return { tela: "coletas" };
  if (caminho === "/planilhas") return { tela: "planilhas" };
  if (caminho === "/postos") return { tela: "postos" };
  // "/consolidar" e "/fotos" eram os endereços antigos destas telas.
  if (caminho === "/postos/consolidar" || caminho === "/consolidar") return { tela: "postos-consolidar" };
  if (caminho === "/postos/fotos" || caminho === "/fotos") {
    const filtro = new URLSearchParams(queryBruta).get("filtro")?.trim();
    return filtro ? { tela: "postos-fotos", filtro } : { tela: "postos-fotos" };
  }
  if (caminho === "/postos/acervo") {
    const params = new URLSearchParams(queryBruta);
    const rota: { tela: "postos-acervo" } & FiltroAcervo = { tela: "postos-acervo" };
    for (const k of ["posto", "q", "campo", "pais", "dep"] as const) {
      const v = params.get(k)?.trim();
      if (v) rota[k] = v;
    }
    return rota;
  }
  if (caminho === "/carga") return { tela: "carga" };

  if (caminho === "/cadastro") {
    const params = new URLSearchParams(queryBruta);
    const rota: Rota = { tela: "cadastro" };
    const q = params.get("q")?.trim();
    const filtro = params.get("filtro")?.trim();
    const pagina = inteiroPositivo(params.get("pagina"));
    if (q) rota.q = q;
    if (filtro) rota.filtro = filtro;
    if (pagina !== undefined) rota.pagina = pagina;
    return rota;
  }

  if (caminho === "/ocorrencias") {
    const params = new URLSearchParams(queryBruta);
    const rota: Rota = { tela: "ocorrencias" };
    const tipo = params.get("tipo")?.trim();
    const fonte = params.get("fonte")?.trim();
    const pagina = inteiroPositivo(params.get("pagina"));
    if (tipo) rota.tipo = tipo;
    if (fonte) rota.fonte = fonte;
    if (pagina !== undefined) rota.pagina = pagina;
    return rota;
  }

  if (caminho === "/alteracoes") {
    const params = new URLSearchParams(queryBruta);
    const rota: Rota = { tela: "alteracoes" };
    const fonte = params.get("fonte")?.trim();
    const tipo = params.get("tipo")?.trim();
    const coleta = inteiroPositivo(params.get("coleta"));
    const pagina = inteiroPositivo(params.get("pagina"));
    if (fonte) rota.fonte = fonte;
    if (tipo) rota.tipo = tipo;
    if (coleta !== undefined) rota.coleta = coleta;
    if (pagina !== undefined) rota.pagina = pagina;
    return rota;
  }

  if (caminho.startsWith("/patrimonio/")) {
    return { tela: "patrimonio", busca: decodificarSegmento(caminho.slice("/patrimonio/".length)) };
  }

  if (caminho.startsWith("/bem/")) {
    return { tela: "bem", numero: decodificarSegmento(caminho.slice("/bem/".length)) };
  }

  return { tela: "buscar" };
}

export function linkAcervo(f: FiltroAcervo = {}): string {
  const params = new URLSearchParams();
  for (const k of ["posto", "q", "campo", "pais", "dep"] as const) if (f[k]) params.set(k, f[k]!);
  return params.size ? `#/postos/acervo?${params}` : "#/postos/acervo";
}

export function linkPatrimonio(busca: string): string {
  return `#/patrimonio/${encodeURIComponent(busca)}`;
}

export function linkSubstituir(fonte: string, coleta: number): string {
  return `#/enviar?${new URLSearchParams({ fonte, substituir: String(coleta) }).toString()}`;
}

export function linkBem(numero: string): string {
  return `#/bem/${encodeURIComponent(numero)}`;
}

export function linkCadastro(filtro: { q?: string; filtro?: string; pagina?: number } = {}): string {
  const params = new URLSearchParams();
  if (filtro.q) params.set("q", filtro.q);
  if (filtro.filtro) params.set("filtro", filtro.filtro);
  if (filtro.pagina && filtro.pagina > 1) params.set("pagina", String(filtro.pagina));
  return params.size ? `#/cadastro?${params}` : "#/cadastro";
}

export function linkOcorrencias(filtro: { tipo?: string; fonte?: string; pagina?: number } = {}): string {
  const params = new URLSearchParams();
  if (filtro.tipo) params.set("tipo", filtro.tipo);
  if (filtro.fonte) params.set("fonte", filtro.fonte);
  if (filtro.pagina && filtro.pagina > 1) params.set("pagina", String(filtro.pagina));
  return params.size ? `#/ocorrencias?${params}` : "#/ocorrencias";
}

export function linkComparar(filtro: {
  a?: string;
  b?: string;
  status?: string;
  campo?: string;
  campos?: string[];
  q?: string;
  pagina?: number;
} = {}): string {
  const params = new URLSearchParams();
  if (filtro.a) params.set("a", filtro.a);
  if (filtro.b) params.set("b", filtro.b);
  if (filtro.status) params.set("status", filtro.status);
  if (filtro.campo) params.set("campo", filtro.campo);
  if (filtro.campos && filtro.campos.length > 0) {
    params.set("campos", filtro.campos.join(","));
  }
  if (filtro.q) params.set("q", filtro.q);
  if (filtro.pagina && filtro.pagina > 1) params.set("pagina", String(filtro.pagina));
  const qs = params.toString();
  return qs ? `#/comparar?${qs}` : "#/comparar";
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
