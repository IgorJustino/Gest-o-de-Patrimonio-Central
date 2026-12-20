import { describe, expect, it } from "vitest";
import { consolidar, CONTA_ACERVO, OPCOES_CONSOLIDACAO_PADRAO, resumirConsolidacao, type ArquivoLido } from "../../src/nucleo/consolidacao.js";
import { casarColunas, contarBaixados, filtrarPorSituacao, montarListaAcervo } from "../../src/nucleo/lista-acervo.js";

const CAB = ["Número", "Grupo antigo", "Conta SIAFI", "Descrição", "Data de baixa"];
const arq = (caminho: string, linhas: unknown[][], cab = CAB): ArquivoLido => ({
  caminho,
  tamanho: 1,
  sha256: caminho,
  abas: [{ nome: "Inventário", linhas: [cab, ...linhas] }],
});
const ACERVO = { ...OPCOES_CONSOLIDACAO_PADRAO, soAtivos: false, contas: [CONTA_ACERVO] };

describe("correções dos números do acervo", () => {
  it("conta uma vez só a cópia com outro nome e o mesmo conteúdo", () => {
    const linhas = [
      [1, 44, 123110406, "Tela", null],
      [2, 44, 123110406, "Vaso", null],
    ];
    const r = consolidar(
      [
        arq("Postos/Estocolmo (E)/Patrim_Chancelaria.xlsx", linhas),
        arq("Postos/Estocolmo (E)/Patrim_Chancelaria - Copiar.xlsx", linhas),
        arq("Postos/Roma (E)/Patrim_Chancelaria.xlsx", linhas),
      ],
      ACERVO,
    );
    expect(r.tabelas[0]!.linhas).toHaveLength(4);
    const copia = r.arquivos.find((a) => a.caminho.includes("Copiar"))!;
    expect(copia.situacao).toBe("repetido");
    expect(copia.detalhe).toContain("Postos/Estocolmo (E)/Patrim_Chancelaria.xlsx");
    expect(r.verificacoes.every((v) => v.ok)).toBe(true);
  });

  it("inclui pelo Grupo antigo 44 a linha com Conta SIAFI #N/A", () => {
    const r = consolidar(
      [
        arq("Postos/Roma (E)/inv.xlsx", [
          [1, 44, 123110406, "Tela", null],
          [2, 44, null, "Vaso com conta #N/A", null],
          [3, 52, null, "Mesa com conta #N/A", null],
          [4, 52, 123110101, "Cadeira", null],
        ]),
      ],
      ACERVO,
    );
    expect(r.tabelas[0]!.linhas.map((l) => l.valores.get("descricao"))).toEqual(["Tela", "Vaso com conta #N/A"]);
    const resumo = resumirConsolidacao(r);
    expect(resumo.contaPeloGrupo).toBe(1);
    expect(resumo.outrasContas).toBe(2);
    expect(resumo.falhas).toEqual([]);
  });

  it("casa a coluna com título errado pela posição", () => {
    const col = (chave: string) => ({ chave, titulo: chave, variantes: new Map(), abas: 1 });
    const mapa = casarColunas(
      ["numero", "grupo antigo", "conta siafi", "descricao"].map(col),
      ["l", "grupo antigo", "conta siafi", "descricao", "extra"].map(col),
    );
    expect(mapa.get("l")).toBe("numero");
    expect(mapa.has("extra")).toBe(false);
  });

  it("junta à lista a tabela do mesmo modelo que a consolidação separou", () => {
    const outroCab = ["l", "Grupo antigo", "Conta SIAFI", "Descrição", "Data de baixa", "Obs 1", "Obs 2", "Obs 3", "Obs 4", "Obs 5"];
    const r = consolidar(
      [
        arq("Postos/Roma (E)/a.xlsx", [[1, 44, 123110406, "Tela", null]]),
        arq("Postos/Lima (E)/b.xlsx", [[7, 44, 123110406, "Gravura", null]]),
        arq("Postos/Nova York (CG)/c.xlsx", [[9, 44, 123110406, "Escultura", null, "x", "y", "z", "w", "k"]], outroCab),
      ],
      ACERVO,
    );
    expect(r.tabelas.map((t) => t.nome)).toEqual(["Inventário", "Inventário (2)"]);
    const lista = montarListaAcervo(r);
    expect(lista.itens).toHaveLength(3);
    expect(lista.outrasTabelas).toEqual([]);
    const iNum = lista.colunas.findIndex((c) => c.chave === "numero");
    const ny = lista.itens.find((i) => lista.arquivos[i.a]!.posto === "Nova York (CG)")!;
    expect(ny.v[iNum]).toBe(9);
    expect(lista.postos.find((p) => p.nome === "Nova York (CG)")!.itens).toBe(1);
  });

  it("separa ativos e baixados sem consolidar de novo", () => {
    const r = consolidar(
      [
        arq("Postos/Roma (E)/a.xlsx", [
          [1, 44, 123110406, "Tela", null],
          [2, 44, 123110406, "Vaso", "2020-01-01"],
        ]),
        arq("Postos/Lima (E)/b.xlsx", [[3, 44, 123110406, "Gravura", "2021-05-05"]]),
      ],
      ACERVO,
    );
    const lista = montarListaAcervo(r);
    expect(contarBaixados(lista)).toBe(2);
    const ativos = filtrarPorSituacao(lista, "ativos");
    expect(ativos.itens).toHaveLength(1);
    expect(ativos.postos.find((p) => p.nome === "Lima (E)")).toMatchObject({ itens: 0, situacao: "sem_itens" });
    expect(filtrarPorSituacao(lista, "baixados").itens).toHaveLength(2);
    expect(filtrarPorSituacao(lista, "todos")).toBe(lista);
  });
});

describe("versão antiga da mesma planilha noutra pasta", () => {
  it("fica só a modificada por último", () => {
    const antiga: ArquivoLido = { ...arq("Postos/Manágua (E)/Imóveis/IMÓVEL 3/Patrim_managua_e_chancelaria.xlsx", [[1, 44, 123110406, "Tela antiga", null]]), modificado: "2026-08-31T00:00:00Z" };
    const nova: ArquivoLido = { ...arq("Postos/Manágua (E)/Patrim_managua_e_chancelaria.xlsx", [[1, 44, 123110406, "Tela", null], [2, 44, 123110406, "Vaso", null]]), modificado: "2026-12-10T00:00:00Z" };
    const outra: ArquivoLido = arq("Postos/Manágua (E)/Patrim_managua_e_residencia.xlsx", [[1, 44, 123110406, "Gravura", null]]);
    const roma = arq("Postos/Roma (E)/Patrim_roma_e_chancelaria.xlsx", [[5, 44, 123110406, "Busto", null]]);
    const r = consolidar([antiga, nova, outra, roma], ACERVO);
    expect(r.tabelas[0]!.linhas.map((l) => l.valores.get("descricao")).sort()).toEqual(["Busto", "Gravura", "Tela", "Vaso"]);
    const a = r.arquivos.find((x) => x.caminho.includes("IMÓVEL 3"))!;
    expect(a.situacao).toBe("repetido");
    expect(a.detalhe).toContain("2026-08-31");
    expect(r.verificacoes.every((v) => v.ok)).toBe(true);
  });
});

describe("pontos da revisão", () => {
  it("não conta duas vezes o Grupo 44 quando a redução roda de novo (fluxo do worker)", async () => {
    const { reduzirArquivo } = await import("../../src/nucleo/consolidacao.js");
    const a = reduzirArquivo(arq("Postos/Roma (E)/inv.xlsx", [[1, 44, null, "Vaso", null], [2, 44, "ABC", "Texto na conta", null], [3, "4A4", null, "Grupo estranho", null]]), ACERVO);
    const r = consolidar([a], ACERVO);
    expect(r.tabelas[0]!.linhas.map((l) => l.valores.get("descricao"))).toEqual(["Vaso"]);
    expect(resumirConsolidacao(r).contaPeloGrupo).toBe(1);
  });

  it("tira o (1) do nome e deixa as duas quando falta a data", () => {
    const um = (c: string, d: string, m?: string): ArquivoLido => ({ ...arq(c, [[1, 44, 123110406, d, null]]), modificado: m });
    const comData = consolidar(
      [um("Postos/Roma (E)/Inventário.xlsx", "A", "2026-12-01"), um("Postos/Roma (E)/Backup/Inventário (1).xlsx", "B", "2026-08-01"), um("Postos/Lima (E)/x.xlsx", "C")],
      ACERVO,
    );
    expect(comData.tabelas[0]!.linhas.map((l) => l.valores.get("descricao")).sort()).toEqual(["A", "C"]);
    const semData = consolidar(
      [um("Postos/Roma (E)/Inventário.xlsx", "A"), um("Postos/Roma (E)/Backup/Inventário (1).xlsx", "B"), um("Postos/Lima (E)/x.xlsx", "C")],
      ACERVO,
    );
    expect(semData.tabelas[0]!.linhas).toHaveLength(3);
  });

  it("a versão nova sem bens ativos substitui a antiga", () => {
    const so = { ...ACERVO, soAtivos: true };
    const r = consolidar(
      [
        { ...arq("Postos/Roma (E)/Patrim_roma.xlsx", [[1, 44, 123110406, "Tela", "2026-11-01"]]), modificado: "2026-12-01" },
        { ...arq("Postos/Roma (E)/Antigo/Patrim_roma.xlsx", [[1, 44, 123110406, "Tela", null]]), modificado: "2026-06-01" },
        arq("Postos/Lima (E)/x.xlsx", [[2, 44, 123110406, "Vaso", null]]),
      ],
      so,
    );
    expect(r.tabelas[0]!.linhas.map((l) => l.valores.get("descricao"))).toEqual(["Vaso"]);
  });

  it("não casa coluna pela posição quando há duas candidatas", () => {
    const col = (chave: string) => ({ chave, titulo: chave, variantes: new Map(), abas: 1 });
    const mapa = casarColunas(["descricao", "numero", "conta siafi"].map(col), ["descricao", "observacao", "l", "conta siafi"].map(col));
    expect(mapa.has("observacao")).toBe(false);
    expect(mapa.has("l")).toBe(false);
  });
});
