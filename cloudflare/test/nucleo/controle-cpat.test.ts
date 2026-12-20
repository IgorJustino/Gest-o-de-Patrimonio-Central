import { describe, expect, it } from "vitest";
import {
  alteracoesDoControle,
  anoAtual,
  chaveNomePosto,
  contarSituacoes,
  limparSituacao,
  lerControle,
  linkAlteracao,
  postosDoControle,
  resumoAlteracoes,
  tomSituacao,
} from "../../src/nucleo/controle-cpat.js";

const controle = {
  tipo: "controle-cpat",
  versao: 1,
  geradoEm: "2026-12-20T12:00:00Z",
  site: "https://exemplo/sites/CPAT",
  postos: {
    titulo: "ControleInventários_Postos",
    colunas: ["Title", "Título", "Continente", "País", "2025", "2026", "Pagina do Posto"],
    linhas: [
      { Title: "Abidjã (E)", "Título": "Embaixada do Brasil em Abidjã (E)", Continente: "Africa ", "País": "Costa do Marfim ", "2025": "Não Recebido", "2026": null },
      { Title: "Roma (E)", "Título": "Embaixada em Roma", Continente: "Europa", "País": "Itália", "2025": "Recebido", "2026": "Recebido" },
      { Title: "Lima (E)", "Título": "Embaixada em Lima", Continente: "America do Sul", "País": "Peru", "2025": '["Falta Assinatura","Falta Dependência"]', "2026": null },
      { Title: "Caracas (E)", "Título": "", Continente: "America do Sul", "País": "Venezuela", "2025": "*", "2026": null },
    ],
  },
  sere: null,
  regionais: null,
  historico: {
    titulo: "Histórico de Alterações",
    colunas: ["DataModificação", "Versao", "Dependencia", "Posto", "Arquivos"],
    linhas: [
      { "DataModificação": "2026-12-18T10:00:00Z", Versao: "62.0", Dependencia: "Shared Documents/Postos/Roma (E)/Patrim_roma.xlsx", Posto: "Roma (E)", Arquivos: "Patrim_roma.xlsx" },
      { "DataModificação": "2026-11-02T10:00:00Z", Versao: "61.0", Dependencia: "Shared Documents/Postos/Roma (E)/Patrim_roma.xlsx", Posto: "Roma (E)", Arquivos: "Patrim_roma.xlsx" },
      { "DataModificação": "2026-12-19T10:00:00Z", Versao: "3.0", Dependencia: "Shared Documents/Postos/Lima (E)/Histórico/2025_Patrim.xlsx", Posto: "Lima (E)", Arquivos: "2025_Patrim.xlsx" },
    ],
  },
  naoSiafizados: { titulo: "x", colunas: ["Título"], linhas: [{ "Título": "Abidja (E)" }] },
  conciliacao: [],
  faltando: [],
};

describe("controle dos inventários da CPAT", () => {
  const c = lerControle(JSON.stringify(controle));

  it("recusa arquivo que não é do favorito", () => {
    expect(() => lerControle("{}")).toThrow(/favorito/);
    expect(() => lerControle("não é json")).toThrow(/json/);
  });

  it("lê os postos, limpa a situação e marca os não siafizados", () => {
    const p = postosDoControle(c);
    expect(p.map((x) => [x.posto, x.anos["2025"] ?? "", x.siafizado])).toEqual([
      ["Abidjã (E)", "Não Recebido", false],
      ["Roma (E)", "Recebido", true],
      ["Lima (E)", "Falta Assinatura + Falta Dependência", true],
      ["Caracas (E)", "", true],
    ]);
    expect(p[0]).toMatchObject({ continente: "Africa", pais: "Costa do Marfim", nome: "Embaixada do Brasil em Abidjã (E)" });
    expect(p[3]!.nome).toBe("Caracas (E)");
  });

  it("escolhe o ano que já tem respostas suficientes", () => {
    expect(anoAtual(c.postos)).toBe("2025");
  });

  it("resume as alterações por posto, sem contar as cópias da pasta Histórico", () => {
    const alt = alteracoesDoControle(c);
    expect(alt[0]!.copiaHistorico).toBe(true);
    const r = resumoAlteracoes(alt, "2026-12-01");
    expect(r.get(chaveNomePosto("Roma (E)"))).toMatchObject({ ultima: "2026-12-18T10:00:00.000Z", vezes: 1, arquivos: ["Patrim_roma.xlsx"] });
    expect(r.has(chaveNomePosto("Lima (E)"))).toBe(false);
    expect(linkAlteracao(c.site, alt[1]!)).toBe("https://exemplo/sites/CPAT/Shared%20Documents/Postos/Roma%20(E)/Patrim_roma.xlsx?web=1");
  });

  it("conta e colore as situações", () => {
    expect(limparSituacao("falta dependência")).toBe("Falta Dependência");
    expect(limparSituacao("Extinto ")).toBe("Extinto");
    expect(contarSituacoes(["Recebido", "Recebido", ""])).toEqual([["Recebido", 2], ["Sem informação", 1]]);
    expect(["Recebido", "Não Recebido", "Falta Assinatura", "Extinto", "", "Entregue", "Não Entregue"].map(tomSituacao)).toEqual([
      "ok",
      "pendente",
      "parcial",
      "fora",
      "vazio",
      "ok",
      "pendente",
    ]);
  });
});

describe("pontos da revisão do controle", () => {
  it("valida links, datas e o formato do arquivo", async () => {
    const m = await import("../../src/nucleo/controle-cpat.js");
    expect(m.linkSeguro("javascript:alert(1)")).toBe("");
    expect(m.linkSeguro("https://x.sharepoint.com/a b.xlsx")).toBe("https://x.sharepoint.com/a%20b.xlsx");
    expect(m.dataIso("2026-12-18T10:00:00Z")).toBe("2026-12-18T10:00:00.000Z");
    expect(m.dataIso("2026-12-18T10:00:00Z") < "2026-12-18T10:00:00.500Z").toBe(true);
    expect(() => m.lerControle(JSON.stringify({ tipo: "controle-cpat", geradoEm: "x", conciliacao: {} }))).toThrow(/incompleto/);
  });
});
