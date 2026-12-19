import { describe, expect, it } from "vitest";
import { analisarFotos, lerListaFotos, montarRelatorioFotos } from "../../src/nucleo/fotos-ahar.js";

const L = "https://x.sharepoint.com/sites/CGPH/Fotos";
const linhas = [
  ["tipo", "caminho", "criado", "modificado", "link"],
  ["pasta", "Roma (E)", "2025-11-01T10:00:00Z", "", `${L}/Roma%20(E)`],
  ["pasta", "Roma (E)/Chancelaria", "2025-11-01T10:00:00Z", "", ""],
  ["arquivo", "Roma (E)/Chancelaria/AHAR.Roma-E-CH.125.jpg", "2026-01-10T10:00:00Z", "", ""],
  ["arquivo", "Roma (E)/Chancelaria/AHAR.Roma-E-CH.125b.jpg", "2026-01-11T10:00:00Z", "", ""],
  ["arquivo", "Roma (E)/Residência/foto 1.jpeg.jpg", "2026-02-01T10:00:00Z", "", ""],
  ["pasta", "Lima (E)", "", "", `${L}/Lima%20(E)`],
  ["arquivo", "Lima (E)/Thumbs.db", "2026-01-01T10:00:00Z", "", ""],
  ["pasta", "Paris (E)", "", "", `${L}/Paris%20(E)`],
  ["arquivo", "Paris (E)/AHAR.Paris-E-CH.1.jpg", "2024-03-01T10:00:00Z", "", ""],
  ["pasta", "Tóquio (E)", "", "", `${L}/T%C3%B3quio%20(E)`],
  ["arquivo", "Tóquio (E)/fotos.zip", "2026-02-01T10:00:00Z", "", ""],
  ["arquivo", "Miami (CG)/AHAR.Miami-CG-CH-21.jpg", "2026-02-01T10:00:00Z", "", `${L}/Miami%20(CG)/AHAR.Miami-CG-CH-21.jpg`],
  ["arquivo", "leia-me.pdf", "2026-02-01T10:00:00Z", "", ""],
];

describe("fotos do AHAR", () => {
  it("classifica os postos pelo período e guarda o link da pasta", () => {
    const r = analisarFotos(lerListaFotos(linhas), "2025-12-01");
    const por = Object.fromEntries(r.postos.map((p) => [p.posto, p]));
    expect(por["Roma (E)"]).toMatchObject({ situacao: "enviou", fotosPeriodo: 3, foraDoPadrao: 1, link: `${L}/Roma%20(E)` });
    expect(por["Roma (E)"]!.dependencias).toEqual(["Chancelaria", "Residência"]);
    expect(por["Roma (E)"]!.ultima).toBe("2026-02-01T10:00:00Z");
    expect(por["Lima (E)"]!.situacao).toBe("nao_enviou");
    expect(por["Paris (E)"]).toMatchObject({ situacao: "so_antigas", fotosAntigas: 1 });
    expect(por["Tóquio (E)"]).toMatchObject({ situacao: "so_outros", outrosPeriodo: 1 });
    // Posto sem a linha da pasta: o link vem do arquivo.
    expect(por["Miami (CG)"]).toMatchObject({ situacao: "enviou", foraDoPadrao: 0, link: `${L}/Miami%20(CG)` });
    expect(r.soltos).toBe(1);
    // Pendentes primeiro.
    expect(r.postos.map((p) => p.situacao)).toEqual(["nao_enviou", "so_outros", "so_antigas", "enviou", "enviou"]);
  });

  it("sem data de início, toda foto conta", () => {
    const r = analisarFotos(lerListaFotos(linhas), "");
    expect(r.postos.find((p) => p.posto === "Paris (E)")!.situacao).toBe("enviou");
  });

  it("recusa um csv que não é a lista do favorito", () => {
    expect(() => lerListaFotos([["Nº", "Descrição"]])).toThrow(/Verificar fotos do AHAR/);
  });

  it("o Excel tem link para a pasta e as abas esperadas", () => {
    const abas = montarRelatorioFotos(analisarFotos(lerListaFotos(linhas)), "hoje");
    expect(abas.map((a) => a.nome)).toEqual(["Resumo", "Pendentes", "Todos os postos", "Metodologia"]);
    const pend = abas[1]!;
    expect(pend.linhas).toHaveLength(3);
    expect(pend.linhas[0]!.at(-1)).toEqual({ formula: `HYPERLINK("${L}/Lima%20(E)","Abrir pasta")` });
  });
});
