# Como contribuir

## Introdução

Estas convenções orientam a manutenção da documentação da Central de Planilhas CGPH.

## Conteúdo

### Páginas e identificadores

1. Use o [modelo de página](/_modelo.md) e registre data, descrição, autor e revisor no histórico. Numere as figuras em Mermaid e indique sua fonte.
2. Mantenha os identificadores estáveis. Use `RF` para requisito funcional, `RNF` para requisito não funcional, `RN` para regra de negócio, `UC` para caso de uso, `ADR` para decisão de arquitetura e `AF` para achado funcional. Reserve novos números para novos itens e marque itens retirados como descontinuados.
3. Ao alterar um comportamento, atualize o [catálogo de regras](/RegrasDeNegocio/3.RegrasDeNegocio.md), os [requisitos funcionais](/Requisitos/2.1.RequisitosFuncionais.md), os [casos de uso](/CasosDeUso/7.1.CasosDeUso.md) e as linhas afetadas da [matriz](/Requisitos/2.4.MatrizDeRastreabilidade.md). Cite a implementação como `caminho › função` e o teste correspondente. Use `—` quando faltar cobertura identificada.
4. Use o selo de proposta para regras ainda em avaliação. O responsável pelo projeto decide as regras do acervo. Registre as perguntas em Pendências.
5. Use links internos desde a raiz do site, como `/Pasta/Arquivo.md`. Atualize a barra lateral ao incluir uma página e confira os destinos e os identificadores da matriz.

### Visualização local

Na raiz do repositório, execute um dos comandos abaixo.

```bash
npx docsify-cli serve docs
```

```bash
python3 -m http.server -d docs
```

Abra o endereço informado pelo servidor. O tema, a busca, a paginação e os diagramas dependem dos recursos de CDN referenciados em `docs/index.html`.

### Publicação da documentação

Nas configurações do repositório no GitHub, abra **Settings → Pages**. Em **Build and deployment**, escolha **Deploy from a branch**, selecione `main` e `/docs` e salve. O arquivo `.nojekyll` acompanha a publicação estática com Docsify. A configuração usa a branch como origem e dispensa workflow próprio. [GitHub Pages — configuração da origem de publicação](https://docs.github.com/en/pages/getting-started-with-github-pages/configuring-a-publishing-source-for-your-github-pages-site)

## Pendências

- Configurar a origem do GitHub Pages e verificar a URL publicada quando a documentação estiver na branch `main`.

## Fontes

- [Documenta-o — convenções de contribuição](https://github.com/IgorJustino/Documenta-o/blob/main/CONTRIBUTING.md).
- [GitHub Docs — publicação do GitHub Pages](https://docs.github.com/en/pages/getting-started-with-github-pages/configuring-a-publishing-source-for-your-github-pages-site).

## Histórico de versões

| Versão | Data | Descrição | Autor | Revisor |
|---|---|---|---|---|
| 1.0 | 18/12/2026 | Versão inicial. | — | — |
