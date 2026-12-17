import { criarIndice, type IndiceConsulta } from "../nucleo/consulta.js";
import { descompactar } from "../nucleo/impressao.js";
import type { Estado, Retrato } from "../tipos.js";
import { baixarRetratoBytes, type FetchFn } from "./api.js";

export class GerenciadorRetratos {
  private readonly cache = new Map<string, Retrato>();
  private indiceAtual: IndiceConsulta = criarIndice([]);

  get indice(): IndiceConsulta {
    return this.indiceAtual;
  }

  obterRetrato(fonte: string, coletaId: number): Retrato | null {
    return this.cache.get(`${fonte}:${coletaId}`) ?? null;
  }

  async carregarParaEstado(
    estado: Estado,
    fetchFn: FetchFn = globalThis.fetch,
  ): Promise<IndiceConsulta> {
    const pendentes: Array<Promise<Retrato>> = [];

    for (const fonte of estado.fontes) {
      if (!fonte.atual) continue;
      const chave = `${fonte.id}:${fonte.atual.id}`;
      const versao = `${fonte.atual.impressao}-${fonte.atual.concluidaEm ?? ""}`;
      const existente = this.cache.get(chave);
      if (existente && existente.impressao === fonte.atual.impressao) {
        pendentes.push(Promise.resolve(existente));
      } else {
        pendentes.push(
          baixarRetratoBytes(fonte.id, fonte.atual.id, versao, fetchFn)
            .then((bytes) => descompactar(bytes))
            .then((texto) => {
              const retrato = JSON.parse(texto) as Retrato;
              this.cache.set(chave, retrato);
              return retrato;
            }),
        );
      }
    }

    const retratos = await Promise.all(pendentes);
    this.indiceAtual = criarIndice(retratos);
    return this.indiceAtual;
  }

  limpar(): void {
    this.cache.clear();
    this.indiceAtual = criarIndice([]);
  }
}
