import { afterEach, describe, expect, it, vi } from "vitest";
import { coletarFotosAhar, enderecoFavoritoFotos } from "../../src/app/coleta-fotos.js";
import { analisarFotos, lerListaFotos } from "../../src/nucleo/fotos-ahar.js";
import { lerCsvBruto } from "../../src/nucleo/leitura.js";

const SITE = "https://orgao.sharepoint.com/sites/CGPH";
const RAIZ = "/sites/CGPH/Relatrio Fotogrfico";

describe("favorito das fotos do AHAR", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("lista a biblioteca com paginação e gera o csv, sem baixar fotos", async () => {
    const pedidos: string[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string) => {
        pedidos.push(url);
        const json = (corpo: unknown) => ({ ok: true, status: 200, json: async () => corpo }) as Response;
        if (url.includes("/_api/web/lists?")) {
          return json({
            value: [
              { Id: "a", Title: "Documentos", RootFolder: { ServerRelativeUrl: "/sites/CGPH/Docs" } },
              { Id: "b", Title: "Relatório Fotográfico - AHAR dos Postos no Exterior e ERs", RootFolder: { ServerRelativeUrl: RAIZ } },
            ],
          });
        }
        if (url.includes("pagina2")) {
          return json({ value: [{ FileRef: `${RAIZ}/Lima (E)`, FSObjType: 1, Created: "2025-01-01T00:00:00Z", Modified: "" }] });
        }
        return json({
          value: [
            { FileRef: `${RAIZ}/Roma (E)`, FSObjType: 1, Created: "2025-01-01T00:00:00Z", Modified: "" },
            { FileRef: `${RAIZ}/Roma (E)/AHAR.Roma-E-CH.1.jpg`, FSObjType: 0, Created: "2026-01-05T00:00:00Z", Modified: "" },
          ],
          "odata.nextLink": `${SITE}/_api/web/lists(guid'b')/items?pagina2`,
        });
      }),
    );
    let blob: Blob | undefined;
    const elementos: Array<Record<string, unknown>> = [];
    vi.stubGlobal("window", { _spPageContextInfo: { webAbsoluteUrl: SITE } });
    vi.stubGlobal("location", { origin: "https://orgao.sharepoint.com", pathname: "/sites/CGPH" });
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
    coletarFotosAhar({ biblioteca: "Relatório Fotográfico - AHAR dos Postos no Exterior e ERs" });
    await vi.waitFor(() => expect(blob).toBeDefined(), { timeout: 2000 });
    vi.useRealTimers();

    expect(pedidos.some((u) => u.includes("guid'b'"))).toBe(true);
    expect(pedidos.some((u) => u.includes("guid'a'"))).toBe(false);
    expect(pedidos.some((u) => u.endsWith(".jpg"))).toBe(false);
    const itens = lerListaFotos(lerCsvBruto(new Uint8Array(await blob!.arrayBuffer())).map((l) => l.celulas));
    const r = analisarFotos(itens, "2025-12-01");
    expect(r.postos.map((p) => [p.posto, p.situacao, p.link])).toEqual([
      ["Lima (E)", "nao_enviou", "https://orgao.sharepoint.com/sites/CGPH/Relatrio%20Fotogrfico/Lima%20(E)"],
      ["Roma (E)", "enviou", "https://orgao.sharepoint.com/sites/CGPH/Relatrio%20Fotogrfico/Roma%20(E)"],
    ]);
    expect(elementos.find((e) => typeof e.download === "string")?.download).toMatch(/^fotos-ahar-\d{4}-\d{2}-\d{2}\.csv$/);
  });

  it("o favorito é um endereço javascript: autocontido", () => {
    const codigo = decodeURIComponent(enderecoFavoritoFotos().slice("javascript:".length));
    expect(() => new Function(codigo)).not.toThrow();
    expect(codigo).not.toMatch(/\bimport\b|\brequire\(/);
  });
});
