import type { Alteracao, Diferenca, Item, Leitura, Retrato } from "../tipos.js";

const LIMITE_ALTERACOES_AVISO = 30000;

/** Compara uma nova leitura com o retrato anterior da mesma fonte. */
export function compararRetrato(anterior: Retrato | null, leitura: Leitura): Diferenca {
  if (anterior === null) {
    return {
      inicial: true,
      alteracoes: [],
      incluidos: 0,
      removidos: 0,
      alterados: 0,
      colunasNovas: [],
      colunasRetiradas: [],
      avisos: [
        "Carga inicial: alterações serão registradas a partir da próxima.",
        ...leitura.avisos,
      ],
      bloqueio: null,
    };
  }

  const avisos = [...leitura.avisos];
  const anterioresMap = new Map<string, Item>();
  for (const item of anterior.itens) {
    anterioresMap.set(item.chave, item);
  }

  const atuaisMap = new Map<string, Item>();
  for (const item of leitura.itens) {
    atuaisMap.set(item.chave, item);
  }

  const colunasAntes = new Set(anterior.colunas);
  const colunasAtuais = new Set(leitura.colunas);
  const comuns = leitura.colunas.filter((c) => colunasAntes.has(c));
  const colunasNovas = leitura.colunas.filter((c) => !colunasAntes.has(c));
  const colunasRetiradas = anterior.colunas.filter((c) => !colunasAtuais.has(c));

  if (colunasNovas.length > 0) {
    avisos.push(`Colunas novas na planilha: [${colunasNovas.join(", ")}].`);
  }
  if (colunasRetiradas.length > 0) {
    avisos.push(`Colunas retiradas da planilha: [${colunasRetiradas.join(", ")}].`);
  }
  if (anterior.itens.length > 0 && leitura.itens.length < anterior.itens.length / 2) {
    avisos.push(
      "A planilha tem menos da metade dos itens da coleta anterior. " +
        "Verifique se o arquivo foi salvo com filtro aplicado ou incompleto.",
    );
  }

  const alteracoes: Alteracao[] = [];
  let incluidos = 0;
  let removidos = 0;
  const alteradosSet = new Set<string>();

  for (const atual of leitura.itens) {
    const antigo = anterioresMap.get(atual.chave);
    if (antigo === undefined) {
      incluidos++;
      alteracoes.push({
        chave: atual.chave,
        busca: atual.busca,
        tipo: "incluido",
        campo: null,
        antes: null,
        depois: null,
      });
      continue;
    }

    for (const coluna of comuns) {
      const antes = antigo.dados[coluna] ?? "";
      const depois = atual.dados[coluna] ?? "";
      if (antes !== depois) {
        alteradosSet.add(atual.chave);
        alteracoes.push({
          chave: atual.chave,
          busca: atual.busca,
          tipo: "alterado",
          campo: coluna,
          antes,
          depois,
        });
      }
    }
  }

  for (const antigo of anterior.itens) {
    if (!atuaisMap.has(antigo.chave)) {
      removidos++;
      alteracoes.push({
        chave: antigo.chave,
        busca: antigo.busca,
        tipo: "removido",
        campo: null,
        antes: null,
        depois: null,
      });
    }
  }

  const totalAnterior = anterior.itens.length;
  const motivosBloqueio: string[] = [];
  if (removidos > 20 && removidos * 100 > totalAnterior * 30) {
    motivosBloqueio.push(
      `A coleta removeria ${removidos} dos ${totalAnterior} itens anteriores ` +
        "(mais de 30% e mais de 20 itens). Verifique a planilha antes de confirmar a publicação.",
    );
  }
  if (alteracoes.length > LIMITE_ALTERACOES_AVISO) {
    const avisoLimite =
      `A publicação registrará ${alteracoes.length} alterações, ` +
      "o que consome grande parte do limite diário de gravações do banco gratuito.";
    avisos.push(avisoLimite);
    motivosBloqueio.push(`${avisoLimite} Confirme para prosseguir com a publicação.`);
  }
  const bloqueio = motivosBloqueio.length > 0 ? motivosBloqueio.join(" ") : null;

  return {
    inicial: false,
    alteracoes,
    incluidos,
    removidos,
    alterados: alteradosSet.size,
    colunasNovas,
    colunasRetiradas,
    avisos,
    bloqueio,
  };
}
