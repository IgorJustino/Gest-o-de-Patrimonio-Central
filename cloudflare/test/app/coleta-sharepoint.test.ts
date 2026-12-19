import { strFromU8, unzipSync } from "fflate";
import { afterEach, describe, expect, it, vi } from "vitest";
import { coletarSharePoint, enderecoFavorito, enxugarXlsx } from "../../src/app/coleta-sharepoint.js";

const SITE = "https://orgao.sharepoint.com/sites/Postos";

function simularSharePoint() {
  const arquivos: Record<string, string> = {
    "/sites/Postos/Documentos/Embaixada em Roma/Inventário.xlsx": "ROMA",
    "/sites/Postos/Documentos/Consulado #2/bens.xlsx": "CONSULADO",
    "/sites/Postos/Documentos/Leia-me.docx": "X",
  };
  const pedidos: string[] = [];
  const fetchSimulado = vi.fn(async (url: string) => {
    pedidos.push(url);
    const json = (corpo: unknown) => ({ ok: true, status: 200, json: async () => corpo }) as Response;
    if (url.includes("/_api/web/lists?")) {
      return json({
        value: [
          { Id: "abc", Title: "Documentos", RootFolder: { ServerRelativeUrl: "/sites/Postos/Documentos" } },
          { Id: "def", Title: "Outra", RootFolder: { ServerRelativeUrl: "/sites/Postos/Outra" } },
        ],
      });
    }
    if (url.includes("/items?") && !url.includes("pagina2")) {
      return json({
        value: [
          { FSObjType: 1, FileLeafRef: "Embaixada em Roma", FileRef: "/sites/Postos/Documentos/Embaixada em Roma", Modified: "" },
          {
            FSObjType: 0,
            FileLeafRef: "Inventário.xlsx",
            FileRef: "/sites/Postos/Documentos/Embaixada em Roma/Inventário.xlsx",
            Modified: "2026-10-01T10:00:00Z",
          },
          { FSObjType: 0, FileLeafRef: "Leia-me.docx", FileRef: "/sites/Postos/Documentos/Leia-me.docx", Modified: "" },
        ],
        "odata.nextLink": `${SITE}/_api/web/lists(guid'abc')/items?pagina2`,
      });
    }
    if (url.includes("pagina2")) {
      return json({
        value: [
          {
            FSObjType: 0,
            FileLeafRef: "bens.xlsx",
            FileRef: "/sites/Postos/Documentos/Consulado #2/bens.xlsx",
            Modified: "2026-11-02T10:00:00Z",
          },
          {
            FSObjType: 0,
            FileLeafRef: "antigo.xlsx",
            FileRef: "/sites/Postos/Documentos/Consulado #2/Histórico/antigo.xlsx",
            Modified: "2025-01-01T10:00:00Z",
          },
        ],
      });
    }
    const caminho = decodeURI(url.replace(/%23/g, "#"));
    const conteudo = arquivos[caminho];
    if (conteudo === undefined) return { ok: false, status: 404 } as Response;
    return { ok: true, status: 200, arrayBuffer: async () => new TextEncoder().encode(conteudo).buffer } as Response;
  });
  return { fetchSimulado, pedidos };
}

describe("coleta do SharePoint", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("lista as bibliotecas com paginação, baixa só planilhas e monta um zip válido", async () => {
    const { fetchSimulado } = simularSharePoint();
    let blob: Blob | undefined;
    const elementos: Array<Record<string, unknown>> = [];
    vi.stubGlobal("fetch", fetchSimulado);
    vi.stubGlobal("window", { _spPageContextInfo: { webAbsoluteUrl: SITE } });
    vi.stubGlobal("location", { origin: "https://orgao.sharepoint.com", pathname: "/sites/Postos/Documentos" });
    vi.stubGlobal("document", {
      createElement: () => {
        const e: Record<string, unknown> = { style: {}, click: () => undefined, remove: () => undefined };
        elementos.push(e);
        return e;
      },
      body: { appendChild: () => undefined },
    });
    vi.stubGlobal("URL", Object.assign(globalThis.URL, { createObjectURL: (b: Blob) => ((blob = b), "blob:x") }));
    vi.useFakeTimers({ toFake: ["setTimeout"] });

    coletarSharePoint({ biblioteca: "Documentos", pasta: "", ignorarSubpastas: "^hist", abas: ["Inventário"] }, enxugarXlsx);
    await vi.waitFor(() => expect(blob).toBeDefined(), { timeout: 2000 });
    vi.useRealTimers();

    const zip = unzipSync(new Uint8Array(await blob!.arrayBuffer()));
    // Só a biblioteca pedida, sem a pasta de histórico.
    expect(Object.keys(zip).sort()).toEqual(["Consulado #2/bens.xlsx", "Embaixada em Roma/Inventário.xlsx", "_coleta.csv"]);
    // Conteúdo que não é xlsx de verdade vai como veio.
    expect(strFromU8(zip["Embaixada em Roma/Inventário.xlsx"]!)).toBe("ROMA");
    const manifesto = strFromU8(zip["_coleta.csv"]!);
    expect(manifesto).toContain('"Embaixada em Roma/Inventário.xlsx";"2026-10-01T10:00:00Z";"original (não é um arquivo xlsx)"');
    expect(manifesto).not.toContain("antigo.xlsx");
    expect(fetchSimulado).not.toHaveBeenCalledWith(expect.stringContaining("guid'def'"), expect.anything());
    // O "#" do nome da pasta é codificado na URL de download.
    expect(fetchSimulado).toHaveBeenCalledWith(expect.stringContaining("Consulado%20%232"), expect.anything());
    const link = elementos.find((e) => typeof e.download === "string");
    expect(link?.download).toMatch(/^sharepoint-planilhas-\d{4}-\d{2}-\d{2}\.zip$/);
  });

  it("o favorito é um endereço javascript: autocontido", () => {
    const endereco = enderecoFavorito();
    expect(endereco.startsWith("javascript:")).toBe(true);
    const codigo = decodeURIComponent(endereco.slice("javascript:".length));
    expect(() => new Function(codigo)).not.toThrow();
    expect(codigo).not.toMatch(/\bimport\b|\brequire\(/);
  });
});
