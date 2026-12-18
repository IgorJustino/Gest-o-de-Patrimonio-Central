import writeXlsxFile from "write-excel-file/node";
import { describe, expect, it } from "vitest";
import { montarRetratoParaPublicacao } from "../../src/app/publicacao.js";
import { ErroLeitura, lerArquivo, removerSecoes } from "../../src/nucleo/leitura.js";
import type { Fonte } from "../../src/tipos.js";
import { leitorNode } from "../apoio/leitor-node.js";

type ValorCelula = string | number | boolean | Date | null;

async function criarXlsx(
  abas: Record<string, ValorCelula[][]>,
): Promise<Uint8Array> {
  const nomes = Object.keys(abas);
  const dados = nomes.map((nome) =>
    abas[nome]!.map((linha) =>
      linha.map((valor) => {
        if (valor === null) {
          return null;
        }
        if (typeof valor === "number") {
          return { value: valor, type: Number };
        }
        if (typeof valor === "boolean") {
          return { value: valor, type: Boolean };
        }
        if (valor instanceof Date) {
          return { value: valor, type: Date, format: "yyyy-mm-dd" };
        }
        return { value: valor, type: String };
      }),
    ),
  );

  const buffer = await writeXlsxFile(dados, { sheets: nomes, buffer: true });
  return new Uint8Array(buffer);
}

function encodeUtf16(texto: string, bigEndian: boolean): Uint8Array {
  const bom = bigEndian ? [0xfe, 0xff] : [0xff, 0xfe];
  const bytes = new Uint8Array(2 + texto.length * 2);
  bytes[0] = bom[0]!;
  bytes[1] = bom[1]!;
  for (let i = 0; i < texto.length; i++) {
    const code = texto.charCodeAt(i);
    if (bigEndian) {
      bytes[2 + i * 2] = code >> 8;
      bytes[2 + i * 2 + 1] = code & 0xff;
    } else {
      bytes[2 + i * 2] = code & 0xff;
      bytes[2 + i * 2 + 1] = code >> 8;
    }
  }
  return bytes;
}

function encodeCp1252(texto: string): Uint8Array {
  const mapa: Record<string, number> = {
    "–": 0x96,
    "á": 0xe1,
    "ã": 0xe3,
    "ç": 0xe7,
    "ó": 0xf3,
    "Ó": 0xd3,
    "ú": 0xfa,
  };
  const saida = new Uint8Array(texto.length);
  for (let i = 0; i < texto.length; i++) {
    const ch = texto[i]!;
    const code = ch.charCodeAt(0);
    if (code < 0x80) {
      saida[i] = code;
    } else if (mapa[ch] !== undefined) {
      saida[i] = mapa[ch]!;
    } else {
      saida[i] = 0x3f;
    }
  }
  return saida;
}

const fonteBase: Fonte = {
  id: "inventario",
  nome: "Inventário",
  abas: [],
  linhaCabecalho: null,
  colunas: {
    patrimonio: ["Número", "Numero"],
    descricao: ["Descrição", "Descricao"],
  },
};

describe("leitura", () => {
  it("detecta cabeçalho após linhas de título e converte tipos nativos", async () => {
    const bytes = await criarXlsx({
      Inventário: [
        ["Relatório de bens"],
        ["Atualizado em janeiro"],
        [],
        ["NÚMERO", "Descrição", "Aquisição", "Ativo", "Valor"],
        ["0012345", "Armário", new Date(Date.UTC(2026, 0, 5)), true, 1500.5],
        [],
        [20, "Mesa", new Date(Date.UTC(2026, 0, 6)), false, 40],
      ],
      Controle: [["Número", "Descrição"], [40, "Estante"]],
    });

    const leitura = await lerArquivo("inventario.xlsx", bytes, fonteBase, leitorNode);

    expect(leitura.aba).toBe("Inventário");
    expect(leitura.linhaCabecalho).toBe(4);
    expect(leitura.colunas).toEqual(["NÚMERO", "Descrição", "Aquisição", "Ativo", "Valor"]);
    expect(leitura.mapa).toEqual({ patrimonio: "NÚMERO", descricao: "Descrição" });
    expect(leitura.avisos).toEqual([]);
    expect(leitura.itens.map((i) => ({ linha: i.linha, dados: i.dados }))).toEqual([
      {
        linha: 5,
        dados: {
          NÚMERO: "0012345",
          Descrição: "Armário",
          Aquisição: "2026-01-05",
          Ativo: "VERDADEIRO",
          Valor: "1500.5",
        },
      },
      {
        linha: 7,
        dados: {
          NÚMERO: "20",
          Descrição: "Mesa",
          Aquisição: "2026-01-06",
          Ativo: "FALSO",
          Valor: "40",
        },
      },
    ]);
  });

  it("escolhe linha com mais campos reconhecidos quando título tem nome da coluna-chave", async () => {
    const csv = new TextEncoder().encode(
      "Numero\nNumero,Descricao\nNumero,Descricao\n12,Mesa\n",
    );
    const leitura = await lerArquivo("bens.csv", csv, fonteBase, leitorNode);

    expect(leitura.aba).toBeNull();
    expect(leitura.linhaCabecalho).toBe(2);
    expect(leitura.mapa).toEqual({ patrimonio: "Numero", descricao: "Descricao" });
  });

  it("usa aba preferida e falha listando abas existentes quando não encontrada", async () => {
    const bytes = await criarXlsx({
      Inventário: [["Número", "Descrição"], ["1", "A"]],
      Controle: [["Número", "Descrição"], [40, "Estante"]],
    });

    const leitura = await lerArquivo(
      "inventario.xlsx",
      bytes,
      { ...fonteBase, abas: ["Inexistente", "Controle"] },
      leitorNode,
    );
    expect(leitura.aba).toBe("Controle");
    expect(leitura.itens[0]?.patrimonio).toBe("40");

    await expect(
      lerArquivo("inventario.xlsx", bytes, { ...fonteBase, abas: ["Faltante"] }, leitorNode),
    ).rejects.toThrow(/Inventário.*Controle/);
  });

  it("rejeita arquivo .xls pedindo .xlsx", async () => {
    await expect(
      lerArquivo("antigo.xls", new Uint8Array([1, 2, 3]), fonteBase, leitorNode),
    ).rejects.toThrow(/\.xlsx/);
  });

  it("lê CSV cp1252 com ponto e vírgula e linhas irregulares", async () => {
    const conteudo =
      "Inventário – março\n" +
      "Número;Descrição;Local\n" +
      "0007;Armário;Anexo\n" +
      "0008;Óleo\n";
    const leitura = await lerArquivo("dados.csv", encodeCp1252(conteudo), fonteBase, leitorNode);

    expect(leitura.linhaCabecalho).toBe(2);
    expect(leitura.itens.map((i) => ({ linha: i.linha, dados: i.dados }))).toEqual([
      { linha: 3, dados: { Número: "0007", Descrição: "Armário", Local: "Anexo" } },
      { linha: 4, dados: { Número: "0008", Descrição: "Óleo" } },
    ]);
  });

  it("lê CSV UTF-16 LE e BE com BOM", async () => {
    const texto = "Número;Descrição\n0003;Óleo\n";
    for (const bigEndian of [false, true]) {
      const leitura = await lerArquivo(
        "utf16.csv",
        encodeUtf16(texto, bigEndian),
        fonteBase,
        leitorNode,
      );
      expect(leitura.itens[0]?.dados["Descrição"]).toBe("Óleo");
    }
  });

  it("lê CSV separado por vírgula com linha de título e quebras entre aspas", async () => {
    const texto =
      "Inventário\n\nNúmero,Descrição,Local\n" +
      '0003,"Mesa\nde madeira",Sala 1\n' +
      "0004,Cadeira,Sala 2\n";
    const leitura = await lerArquivo(
      "virgula.csv",
      new TextEncoder().encode(texto),
      fonteBase,
      leitorNode,
    );

    expect(leitura.linhaCabecalho).toBe(3);
    expect(leitura.itens[0]?.linha).toBe(4);
    expect(leitura.itens[1]?.linha).toBe(6);
  });

  it("garante nomes únicos para colunas repetidas 'X', 'X', 'X (2)'", async () => {
    const bytes = await criarXlsx({
      Inventário: [
        ["Número", "X", "X", "X (2)"],
        ["0001", "x1", "x2", "x3"],
      ],
    });
    const leitura = await lerArquivo("rep.xlsx", bytes, fonteBase, leitorNode);

    expect(leitura.colunas).toEqual(["Número", "X", "X (3)", "X (2)"]);
    expect(leitura.itens[0]?.dados).toEqual({
      Número: "0001",
      X: "x1",
      "X (3)": "x2",
      "X (2)": "x3",
    });
  });

  it("reconhece sinônimos de coluna como Unidade Respósavel", async () => {
    const fonte: Fonte = {
      ...fonteBase,
      colunas: {
        patrimonio: ["Número"],
        unidade: ["Unidade responsável", "Unidade Respósavel", "Unidade Responsavel"],
      },
    };
    const csv = new TextEncoder().encode("Número;Unidade Respósavel\n10;CGPH\n");
    const leitura = await lerArquivo("sinonimos.csv", csv, fonte, leitorNode);

    expect(leitura.mapa.unidade).toBe("Unidade Respósavel");
    expect(leitura.itens[0]?.campos.unidade).toBe("CGPH");
  });

  it("trata VAGO, linhas sem número e repetições com literal '001#2'", async () => {
    const csv = new TextEncoder().encode(
      "Número;Descrição\n" +
        "001;Mesa 1\n" +
        ";Sem etiqueta\n" +
        "VAGO;Reservado\n" +
        "vago 10;Outro reservado\n" +
        "001#2;Literal\n" +
        "001;Mesa 2\n" +
        "001#3;Literal 2\n" +
        "001;Mesa 3\n",
    );
    const leitura = await lerArquivo("especiais.csv", csv, fonteBase, leitorNode);

    expect(leitura.semNumero).toBe(1);
    expect(leitura.vagos).toBe(2);
    expect(leitura.repetidos).toBe(2);
    expect(leitura.itens.map((i) => [i.chave, i.busca])).toEqual([
      ["001", "1"],
      ["001#2", "001#2"],
      ["001#3", "1"],
      ["001#3#2", "001#3"],
      ["001#4", "1"],
    ]);
    expect(leitura.avisos.some((a) => a.includes("sem número"))).toBe(true);
    expect(leitura.avisos.some((a) => a.includes("VAGO"))).toBe(true);
    expect(leitura.avisos.some((a) => a.includes("repetição"))).toBe(true);
  });

  it("gera erro quando coluna-chave falta e aviso quando opcional falta", async () => {
    const semChave = await criarXlsx({ Aba: [["Descrição"], ["Armário"]] });
    await expect(
      lerArquivo("sem-chave.xlsx", semChave, fonteBase, leitorNode),
    ).rejects.toBeInstanceOf(ErroLeitura);

    const semOpcional = await criarXlsx({ Aba: [["Número"], ["0012345"]] });
    const leitura = await lerArquivo("sem-op.xlsx", semOpcional, fonteBase, leitorNode);
    expect(leitura.mapa).toEqual({ patrimonio: "Número" });
    expect(leitura.avisos).toHaveLength(1);
  });

  it("preserva as linhas ignoradas do CSV com a numeração física e as colunas preenchidas", async () => {
    const csv = new TextEncoder().encode(
      "Inventário\nNúmero;Descrição;Local\n" +
        '01;"Mesa\nde madeira";Sala 1\n' +
        ";;\n" +
        "  ;Sem etiqueta;Sala 2\n" +
        " \u200bVAGO   10 ;Reservado;\n",
    );
    const leitura = await lerArquivo("ignoradas.csv", csv, fonteBase, leitorNode);

    expect(leitura.ignoradas).toEqual([
      { linha: 6, motivo: "sem_numero", patrimonio: "", dados: { Descrição: "Sem etiqueta", Local: "Sala 2" } },
      { linha: 7, motivo: "vago", patrimonio: "VAGO 10", dados: { Número: "VAGO 10", Descrição: "Reservado" } },
    ]);
    expect(leitura.avisos).toEqual([
      "1 linha(s) sem número de patrimônio ignorada(s).",
      "1 linha(s) com patrimônio VAGO ignorada(s).",
    ]);
  });

  it("preserva no retrato as linhas ignoradas do XLSX com os valores convertidos em texto", async () => {
    const bytes = await criarXlsx({
      Inventário: [
        ["Número", "Descrição", "Ativo", "Conta SIAFI"],
        [null, "Sem etiqueta", false, 123110406],
        [],
        [" vago ", "Reservado", true, null],
      ],
    });
    const leitura = await lerArquivo("inventario.xlsx", bytes, fonteBase, leitorNode);
    const retrato = montarRetratoParaPublicacao({
      fonte: fonteBase.id,
      coleta: 1,
      arquivoNome: "inventario.xlsx",
      tamanho: bytes.byteLength,
      sha256: "abc123",
      impressao: "abc123:def456",
      leitura,
    });

    expect(retrato.ignoradas).toEqual([
      {
        linha: 2, motivo: "sem_numero", patrimonio: "",
        dados: { Descrição: "Sem etiqueta", Ativo: "FALSO", "Conta SIAFI": "123110406" },
      },
      {
        linha: 4, motivo: "vago", patrimonio: "vago",
        dados: { Número: "vago", Descrição: "Reservado", Ativo: "VERDADEIRO" },
      },
    ]);
  });

  it("converte erros de planilha (#N/A, #ERROR_...) para vazio e conta patrimônio #N/A em semNumero", async () => {
    const csv = new TextEncoder().encode(
      "Número;Descrição\n" +
        "#N/A;Sem patrimônio\n" +
        "001;#REF!\n" +
        "002;#ERROR_DIV_0\n",
    );
    const leitura = await lerArquivo("erros.csv", csv, fonteBase, leitorNode);

    expect(leitura.semNumero).toBe(1);
    expect(leitura.itens).toHaveLength(2);
    expect(leitura.itens[0]?.campos.descricao).toBe("");
    expect(leitura.itens[1]?.campos.descricao).toBe("");
  });

  it("lança ErroLeitura quando CSV tem aspas sem fechamento", async () => {
    const csv = new TextEncoder().encode('Número;Descrição\n001;"Mesa sem fechar\n002;Cadeira\n');
    await expect(lerArquivo("aspas.csv", csv, fonteBase, leitorNode)).rejects.toThrow(
      /O CSV tem aspas sem fechamento perto da linha \d+; corrija o arquivo\./,
    );
  });

  it("lê arquivo grande (130 mil linhas) sem estourar a pilha com spread", async () => {
    const linhas = ["Número;Descrição"];
    for (let i = 1; i <= 130000; i++) {
      linhas.push(`${i};Item ${i}`);
    }
    const csv = new TextEncoder().encode(linhas.join("\n"));
    const leitura = await lerArquivo("grande.csv", csv, fonteBase, leitorNode);
    expect(leitura.itens).toHaveLength(130000);
  });
});

describe("datas que chegam como número (formato de data não reconhecido pela biblioteca)", () => {
  const fonte: Fonte = {
    id: "cpat",
    nome: "CPAT",
    abas: ["Inventário ATIVO"],
    linhaCabecalho: null,
    colunas: { patrimonio: ["Número"], descricao: ["Descrição"] },
  };
  // Imita a planilha real: a coluna de data usa "[$-416]d-mmm-yy", e a biblioteca devolve o serial.
  const leitorComSerial = {
    async nomesAbas() {
      return ["Inventário ATIVO"];
    },
    async linhas() {
      return [
        [" "],
        ["Número", "Descrição", "Data de incorporação", "Data da Baixa", "Valor inicial"],
        [13, "Mesa", 32782, null, 347],
        [25, "Estante", 32813.5, "sem data", 180],
        [43, "Cadeira", 59, null, 10],
      ];
    },
  };

  it("converte o serial do Excel em data só nas colunas 'Data…'", async () => {
    const r = await lerArquivo("inv.xlsx", new Uint8Array([1]), fonte, leitorComSerial);
    const [a, b, c] = r.itens;
    expect(a!.dados["Data de incorporação"]).toBe("1989-10-01");
    expect(a!.dados["Valor inicial"]).toBe("347");
    expect(b!.dados["Data de incorporação"]).toBe("1989-11-01 12:00:00");
    expect(b!.dados["Data da Baixa"]).toBe("sem data");
    expect(c!.dados["Data de incorporação"]).toBe("1900-02-28");
    expect(a!.patrimonio).toBe("13");
  });
});

describe("CSV exportado do Tainacan (acervo.itamaraty.gov.br)", () => {
  it("limpa os metadados do título das colunas e mapeia pelos nomes", async () => {
    const csv =
      'special_item_id,Título|core_title|display_yes,Condição|text|display_no,"Forma de Aquisição|selectbox|required|display_no",A|B\n' +
      '212204,"Yutaka Toyota - O ritmo do espaço",Boa,,x\n';
    const fonte: Fonte = {
      id: "biblioteca", nome: "Biblioteca", abas: [], linhaCabecalho: null,
      colunas: { patrimonio: ["special_item_id"], descricao: ["Título"], situacao: ["Condição"] },
    };
    const r = await lerArquivo("acervo.csv", new TextEncoder().encode(csv), fonte, leitorNode);
    expect(r.colunas).toEqual(["special_item_id", "Título", "Condição", "Forma de Aquisição", "A|B"]);
    expect(r.itens[0]!.campos.descricao).toBe("Yutaka Toyota - O ritmo do espaço");
    expect(r.itens[0]!.campos.situacao).toBe("Boa");
  });
});

describe("removerSecoes (Tainacan com o nome da seção grudado no título)", () => {
  it("remove a seção grudada e preserva o resto", () => {
    expect(
      removerSecoes([
        "special_item_id",
        "Nº Patrim. Atual",
        "TítuloIdentificação do Objeto:",
        "AutoriaIdentificação do Objeto:",
        "DenominaçãoClassificação do Objeto:",
        "CategoriaClassificação do Objeto:",
        "DN Autor(a)Dados da pessoa autora:",
        "DM Autor(a)Dados da pessoa autora:",
        "Localização 2018 AIG-UNBLocalização e Responsável:",
        "LocalizaçãoLocalização e Responsável:",
        "Conservação do ObjetoConservação, Restauro e Segurança:",
        "Detalhamento da ConservaçãoConservação, Restauro e Segurança:",
        "Notas para ConservaçãoConservação, Restauro e Segurança:",
        "Obs:",
      ]),
    ).toEqual([
      "special_item_id",
      "Nº Patrim. Atual",
      "Título",
      "Autoria",
      "Denominação",
      "Categoria",
      "DN Autor(a)",
      "DM Autor(a)",
      "Localização 2018 AIG-UNB",
      "Localização",
      "Conservação do Objeto",
      "Detalhamento da Conservação",
      "Notas para Conservação",
      "Obs:",
    ]);
  });

  it("não mexe em planilhas comuns", () => {
    expect(removerSecoes(["Número", "Data início:", "Data fim:"])).toEqual(["Número", "Data início:", "Data fim:"]);
  });
});
