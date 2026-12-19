import { describe, expect, it } from "vitest";
import { consolidar, type ArquivoLido } from "../../src/nucleo/consolidacao.js";
import { chavePosto, linkPasta, linkPlanilha, montarListaAcervo, textoBuscaItem } from "../../src/nucleo/lista-acervo.js";

const CAB = ["Nº Patrimônio", "Descrição", "Localização"];
const BASE = "https://exemplo/sites/X/Shared Documents/";

function arquivo(caminho: string, linhas: unknown[][], modificado = ""): ArquivoLido {
  return { caminho, tamanho: 1, sha256: caminho, modificado, abas: [{ nome: "Inventário", linhas: [CAB, ...linhas] }] };
}

describe("lista do acervo", () => {
  const r = consolidar([
    arquivo("Postos/Roma (E)/Patrim Roma.xlsx", [["1", "Tela a óleo", "Salão"], ["2", "Escultura", "Hall"]], "2026-03-01T10:00:00Z"),
    arquivo("Postos/Lima (E)/Patrim Lima.xlsx", [], "2025-01-05T10:00:00Z"),
    arquivo("Postos/Paris (E)/Patrim Paris.xlsx", [["9", "Tapeçaria", "Residência"]], "2026-06-10T10:00:00Z"),
    arquivo("Postos/Paris (E)/Imóveis/imovel.xlsx", [], "2026-07-01T10:00:00Z"),
  ]);
  const lista = montarListaAcervo(r, BASE);

  it("conta os itens de cada posto e mostra quem não tem nenhum", () => {
    const porNome = Object.fromEntries(lista.postos.map((p) => [p.nome, p]));
    expect(porNome["Roma (E)"]).toMatchObject({ itens: 2, planilhas: 1, situacao: "com_itens" });
    expect(porNome["Lima (E)"]).toMatchObject({ itens: 0, situacao: "sem_itens" });
    expect(porNome["Paris (E)"]).toMatchObject({ itens: 1, planilhas: 2, atualizado: "2026-07-01T10:00:00Z" });
    expect(lista.itens).toHaveLength(3);
  });

  it("monta os links da planilha e da pasta do posto", () => {
    expect(linkPlanilha("Postos/Roma (E)/Patrim Roma.xlsx", BASE)).toBe(`${BASE}Postos/Roma%20(E)/Patrim%20Roma.xlsx?web=1`);
    expect(linkPasta("Postos/Paris (E)/Imóveis/imovel.xlsx", "Paris (E)", BASE)).toBe(`${BASE}Postos/Paris%20(E)`);
    expect(linkPlanilha("outra/pasta.xlsx", BASE)).toBeNull();
    const roma = lista.postos.find((p) => p.nome === "Roma (E)")!;
    expect(roma.pasta).toBe(`${BASE}Postos/Roma%20(E)`);
  });

  it("guarda a linha original e o texto de busca sem acento", () => {
    const tela = lista.itens.find((i) => i.v.includes("Tela a óleo"))!;
    expect(tela.l).toBe(2);
    expect(textoBuscaItem(lista, tela)).toContain("tela a oleo");
    expect(chavePosto("Roma (E)")).toBe(chavePosto("roma (e)"));
  });

  it("acima do limite guarda só a situação dos postos", () => {
    const grande = montarListaAcervo(r, BASE, 2);
    expect(grande.itens).toHaveLength(0);
    expect(grande.itensOmitidos).toBe(3);
    expect(grande.postos.find((p) => p.nome === "Roma (E)")?.itens).toBe(2);
  });
});
