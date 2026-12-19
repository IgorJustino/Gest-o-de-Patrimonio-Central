import { describe, expect, it } from "vitest";
import { zipSync, strToU8 } from "fflate";
import { gerarXlsxAbas } from "../../src/nucleo/exportacao.js";
import { lerXlsxRapido } from "../../src/nucleo/xlsx-rapido.js";
import { leitorNode } from "../apoio/leitor-node.js";

const semFimVazio = (linhas: unknown[][]) =>
  linhas.map((l) => {
    const c = [...l];
    while (c.length && (c.at(-1) === null || c.at(-1) === undefined)) c.pop();
    return c.map((v) => (v === undefined ? null : v));
  });

describe("leitor rápido de xlsx", () => {
  it("lê como o read-excel-file: textos, números, datas e linhas vazias", async () => {
    const blob = await gerarXlsxAbas([
      {
        nome: "Inventário",
        cabecalho: ["Número", "Descrição", "Valor", "Aquisição"],
        linhas: [
          [{ numero: 1 }, "Tela a óleo & moldura <dourada>", { numero: 1500.5 }, { numero: 45292, formato: "dd/mm/yyyy" }],
          [],
          [{ numero: 2 }, "  Escultura  ", "", ""],
        ],
      },
      { nome: "Outra", cabecalho: ["x"], linhas: [["y"]] },
    ]);
    const dados = new Uint8Array(await blob.arrayBuffer());
    const rapido = lerXlsxRapido(dados);
    expect(rapido.map((a) => a.nome)).toEqual(["Inventário", "Outra"]);
    const esperado = await leitorNode.linhas(dados, "Inventário");
    expect(semFimVazio(rapido[0]!.linhas)).toEqual(semFimVazio(esperado));
    expect(rapido[0]!.linhas[1]![3]).toBeInstanceOf(Date);
  });

  it("lê só as abas pedidas e ignora fórmula sem valor", () => {
    const xml = (corpo: string) =>
      `<?xml version="1.0"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData>${corpo}</sheetData></worksheet>`;
    const dados = zipSync({
      "xl/workbook.xml": strToU8(
        '<workbook xmlns:r="r"><sheets><sheet name="Inventário" sheetId="1" r:id="rId1"/><sheet name="Calc" sheetId="2" r:id="rId2"/></sheets></workbook>',
      ),
      "xl/_rels/workbook.xml.rels": strToU8(
        '<Relationships><Relationship Id="rId1" Target="worksheets/sheet1.xml"/><Relationship Id="rId2" Target="worksheets/sheet2.xml"/></Relationships>',
      ),
      "xl/sharedStrings.xml": strToU8("<sst><si><t>Vaso</t></si><si><r><t>Linha</t></r><r><t> 1_x000D_\r\n2</t></r></si></sst>"),
      "xl/worksheets/sheet1.xml": strToU8(
        xml('<row r="1"><c r="A1" t="s"><v>0</v></c><c r="C1" t="str"><f>A1</f></c></row><row r="3"><c r="B3" t="s"><v>1</v></c><c r="C3" t="b"><v>1</v></c></row>'),
      ),
      "xl/worksheets/sheet2.xml": strToU8(xml('<row r="1"><c r="A1"><v>9</v></c></row>')),
    });
    const abas = lerXlsxRapido(dados, ["Inventário"]);
    expect(abas[0]!.linhas).toEqual([["Vaso"], [], [null, "Linha 1\n2", true]]);
    expect(abas[1]).toEqual({ nome: "Calc", linhas: [] });
  });

  it("aceita formato com atributos em outra ordem, caminho com ./, aba sem acento e <v> vazio", () => {
    const dados = zipSync({
      "xl/workbook.xml": strToU8('<workbook><sheets><sheet name="Inventario" r:id="rId1"/><sheet name="Registro Imóveis" r:id="rId2"/></sheets></workbook>'),
      "xl/_rels/workbook.xml.rels": strToU8(
        '<Relationships><Relationship Target="./worksheets/a.xml" Id="rId1"/><Relationship Id="rId2" Target="/xl/worksheets/b.xml"/></Relationships>',
      ),
      "xl/styles.xml": strToU8('<styleSheet><numFmts><numFmt formatCode="dd/mm/yyyy" numFmtId="164"/></numFmts><cellXfs><xf numFmtId="0"/><xf numFmtId="164"/></cellXfs></styleSheet>'),
      "xl/worksheets/a.xml": strToU8('<worksheet><sheetData><row r="1"><c r="A1" s="1"><v>45292</v></c><c r="B1" s="1"><f>X</f><v></v></c></row></sheetData></worksheet>'),
      "xl/worksheets/b.xml": strToU8('<worksheet><sheetData><row r="1"><c r="A1"><v>1</v></c></row></sheetData></worksheet>'),
    });
    const [inv, imo] = lerXlsxRapido(dados, ["Inventário", "Registro Imóveis"]);
    expect(inv!.linhas[0]).toEqual([new Date(Date.UTC(2024, 0, 1))]);
    expect(imo!.linhas).toEqual([[1]]);
  });

  it("acusa erro quando a aba pedida não existe dentro do arquivo", () => {
    const dados = zipSync({
      "xl/workbook.xml": strToU8('<workbook><sheets><sheet name="Inventário" r:id="rId1"/></sheets></workbook>'),
      "xl/_rels/workbook.xml.rels": strToU8('<Relationships><Relationship Id="rId1" Target="worksheets/sumiu.xml"/></Relationships>'),
    });
    expect(() => lerXlsxRapido(dados)).toThrow(/não foi encontrada/);
  });
});
