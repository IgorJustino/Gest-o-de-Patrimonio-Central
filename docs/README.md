# Central de Planilhas CGPH

## Introdução

Documentação do protótipo da **Coordenação-Geral de Patrimônio Histórico (CGPH)**, destinado à apresentação e à aprovação do projeto. A Central permite consultar e comparar planilhas de patrimônio e acompanhar as diferenças registradas entre envios.

> [!NOTE]
> A hospedagem em uso é Render com Flask e PostgreSQL no Neon. A interface é compartilhada com a versão Cloudflare e lê os arquivos no navegador.

## Conteúdo

### Em números

| Fonte cadastrada | Formato | Itens e observações |
|---|---|---|
| CPAT – Inventário ATIVO | XLSX | Cerca de 57.384 itens, para consulta. |
| CGPH – Acervo AHAR | CSV do Tainacan | 3.829 itens. A conta 123110406 é a referência informada para o acervo. O Documenta-o estima 3.855 bens nessa conta. |
| CGPH – Biblioteca | CSV do Tainacan | 80 linhas em uma exportação de teste. O total da coleção depende da exportação completa. |

<p class="legenda">Fonte: informações do projeto para as três fontes e estimativa do Documenta-o para a conta 123110406.</p>

### Como ler esta documentação

| Interesse | Página |
|---|---|
| Problema, objetivos e vocabulário | [Contexto](/VisaoGeral/1.Contexto.md) e [Glossário](/VisaoGeral/1.1.Glossario.md) |
| Comportamento do protótipo e suas evidências | [Requisitos funcionais](/Requisitos/2.1.RequisitosFuncionais.md), [Regras de negócio](/RegrasDeNegocio/3.RegrasDeNegocio.md) e [Matriz de rastreabilidade](/Requisitos/2.4.MatrizDeRastreabilidade.md) |
| Rotinas de uso | [Publicação de coleta](/Processos/5.1.PublicacaoDeColeta.md) e [Consulta e comparação](/Processos/5.2.ConsultaEComparacao.md) |
| Fontes, limites e evolução | [Fontes e qualidade](/Dados/9.2.FontesEQualidade.md), [Análise funcional](/Qualidade/10.2.AnaliseFuncional.md) e [Roadmap](/Qualidade/10.3.Roadmap.md) |
| Execução local e hospedagem | [Instalação](/Operacao/11.1.Instalacao.md) e [Implantação](/Arquitetura/8.2.Implantacao.md) |

Use a busca e a barra lateral para chegar aos capítulos. As convenções de identificadores e atualização estão em [Como contribuir](/CONTRIBUTING.md).

## Pendências

- Obter a exportação completa da Biblioteca e confirmar os critérios de identificação do acervo.
- Apresentar o protótipo para aprovação. A evolução proposta está no [Roadmap](/Qualidade/10.3.Roadmap.md).

## Fontes

- Informações fornecidas para o projeto sobre hospedagem e fontes reais.
- `README.md` e `render/README.md` do repositório da Central.
- [Documenta-o — contexto e estimativa dos bens de acervo](https://github.com/IgorJustino/Documenta-o/blob/main/docs/VisaoGeral/1.Contexto.md).

## Histórico de versões

| Versão | Data | Descrição | Autor | Revisor |
|---|---|---|---|---|
| 1.0 | 18/12/2026 | Versão inicial. | — | — |
