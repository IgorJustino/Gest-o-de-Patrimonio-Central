import { strFromU8, strToU8, unzipSync, zipSync } from "fflate";
import { describe, expect, it } from "vitest";
import { enxugarXlsx } from "../../src/app/coleta-sharepoint.js";
import { consolidar, type ArquivoLido } from "../../src/nucleo/consolidacao.js";
import { gerarXlsxAbas } from "../../src/nucleo/exportacao.js";
import { leitorNode } from "../apoio/leitor-node.js";

const n = (numero: number) => ({ numero });

/** Planilha no formato do modelo dos postos: título, parâmetros, cabeçalho na linha 10. */
async function modeloPosto(comFormulas = true): Promise<Uint8Array> {
  const vazio = () => [];
  const blob = await gerarXlsxAbas([
    {
      nome: "Inventário",
      cabecalho: ["Relatório de bens móveis"],
      linhas: [
        vazio(),
        vazio(),
        vazio(),
        ["", "", "", "Total ativos", n(2)],
        vazio(),
        ["", "", "", "Unidade Gestora Responsável", "Berlim - Chancelaria"],
        vazio(),
        ["Número", "Descrição", "Situação", "Data de baixa", "Localização", "coluna vazia", "depr_calc"],
        [n(1), "Mesa", "", "", "Sala 1", "", n(10)],
        [n(2), "Cadeira", "", "01/02/2025", "Sala 2", "", n(20)],
        [n(3), "Sofá", "", "", "Hall", "", n(30)],
        [n(3), "Sofá", "", "", "Hall", "", n(30)],
      ],
      congelar: false,
    },
    { nome: "Configurações", cabecalho: ["Parâmetro", "Valor"], linhas: [["s_ativo", "Ativo"]] },
  ]);
  if (!comFormulas) return new Uint8Array(await blob.arrayBuffer());
  // Acrescenta, como no modelo real, milhares de linhas só com fórmulas sem valor calculado.
  const zip = unzipSync(new Uint8Array(await blob.arrayBuffer()));
  const nome = Object.keys(zip).find((k) => /worksheets\/sheet1\.xml$/.test(k))!;
  const linhasFormula = Array.from(
    { length: 3000 },
    (_, i) => `<row r="${14 + i}"><c r="C${14 + i}" t="str"><f>IF(D${14 + i}="","","Baixado")</f></c></row>`,
  ).join("");
  zip[nome] = strToU8(strFromU8(zip[nome]!).replace("</sheetData>", `${linhasFormula}</sheetData>`));
  return zipSync(zip);
}

describe("enxugar xlsx", () => {
  it("mantém só a aba pedida, tira linhas de fórmula vazias e preserva valores e posições", async () => {
    const original = await modeloPosto();
    const r = await enxugarXlsx(original, ["Inventário", "Registro Imóveis"]);
    expect(r.enxugado).toBe(true);
    expect(r.abasMantidas).toEqual(["Inventário"]);
    expect(r.dados.length).toBeLessThan(original.length);
    expect(await leitorNode.nomesAbas(r.dados)).toEqual(["Inventário"]);
    // O original nem é legível: o leitor quebra nas fórmulas sem valor calculado.
    await expect(leitorNode.linhas(original, "Inventário")).rejects.toThrow();
    const antes = await leitorNode.linhas(await modeloPosto(false), "Inventário");
    const depois = await leitorNode.linhas(r.dados, "Inventário");
    expect(depois.slice(0, 13)).toEqual(antes.slice(0, 13));
    expect(depois.length).toBe(13);
    // Aplicar de novo não muda nada.
    const outra = await enxugarXlsx(r.dados, ["Inventário"]);
    expect(await leitorNode.linhas(outra.dados, "Inventário")).toEqual(depois);
  });

  it("arquivo sem a aba pedida fica com todas; arquivo que não é xlsx volta igual", async () => {
    const r = await enxugarXlsx(await modeloPosto(), ["Outra"]);
    expect(r.abasMantidas).toEqual(["Inventário", "Configurações"]);
    const lixo = new TextEncoder().encode("não é zip");
    const s = await enxugarXlsx(lixo, ["Inventário"]);
    expect(s.enxugado).toBe(false);
    expect(s.dados).toBe(lixo);
  });

  it("do modelo dos postos à tabela: só ativos, sem colunas de cálculo, com a unidade gestora", async () => {
    const enxuto = await enxugarXlsx(await modeloPosto(), ["Inventário"]);
    const arq: ArquivoLido = {
      caminho: "Postos/Berlim (E)/Patrim_berlim.xlsx",
      tamanho: enxuto.dados.length,
      sha256: "x",
      abas: [{ nome: "Inventário", linhas: await leitorNode.linhas(enxuto.dados, "Inventário") }],
    };
    const r = consolidar([arq]);
    expect(r.tabelas).toHaveLength(1);
    const t = r.tabelas[0]!;
    expect(t.nome).toBe("Inventário");
    expect(t.colunas.map((c) => c.titulo)).toEqual(["Unidade Gestora Responsável", "Número", "Descrição", "Situação", "Data de baixa", "Localização"]);
    expect(t.linhas.map((l) => l.valores.get("descricao"))).toEqual(["Mesa", "Sofá", "Sofá"]);
    expect(t.linhas.map((l) => l.linha)).toEqual([10, 12, 13]);
    expect(t.linhas[0]!.valores.get("(campo) unidade gestora responsavel")).toBe("Berlim - Chancelaria");
    const aba = r.abas[0]!;
    expect([aba.lidas, aba.incluidas, aba.baixadas, aba.colunasCortadas]).toEqual([4, 3, 1, 2]);
    expect(r.verificacoes.every((v) => v.ok)).toBe(true);
    // "Número" é numeração da própria planilha: o 3 repetido no mesmo arquivo é repetição.
    expect(r.repeticoes.map((x) => [x.patrimonio, x.tipo])).toEqual([["3", "identica"]]);
  });
});
