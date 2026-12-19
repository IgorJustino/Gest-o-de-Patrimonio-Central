# Comparar duas planilhas no Claude web (sem instalar nada)

Para o computador do trabalho, onde não é possível instalar Python. O Claude web (claude.ai)
executa o programa no próprio ambiente de código e devolve o Excel de divergências.

> **Mais simples**: se as duas planilhas já estão publicadas no site, abra **Comparar planilhas**
> e clique em **Baixar relatório completo (Excel)**. O arquivo sai com as mesmas abas.

> **Antes de usar com dados reais**: confirme com a chefia se as planilhas podem ser enviadas
> ao Claude web, porque os arquivos saem da rede interna.

## Passo a passo

1. Exporte a planilha da CGPH do Tainacan (Excel) e baixe a planilha da CPAT.
2. Abra uma conversa nova no claude.ai e anexe **três arquivos**:
   - [`src/central_planilhas/comparar.py`](../src/central_planilhas/comparar.py) (este programa);
   - a planilha da CGPH;
   - a planilha da CPAT.
3. Cole a mensagem abaixo, trocando os nomes dos arquivos:

```text
Execute o programa comparar.py que anexei, sem alterar o código, com este comando:

python comparar.py "<planilha da CGPH>.xlsx" "<planilha da CPAT>.xlsx" -o divergencias.xlsx

Depois me devolva o arquivo divergencias.xlsx para download e mostre a saída do comando.
```

4. Baixe o `divergencias.xlsx`.

## O que vem no Excel

| Aba | Conteúdo |
|---|---|
| Resumo | Arquivos, aba e linha do cabeçalho lidas, **qual coluna foi usada para cada campo**, totais e quantas divergências por campo. Confira as colunas antes de usar o resultado. |
| Divergências | Bens nas duas planilhas com localização, unidade ou situação diferentes. A coluna "Diverge em" diz o que difere, e as células diferentes ficam destacadas. |
| Só na CGPH | Bens que estão só na planilha da CGPH. |
| Só na CPAT | Bens que estão só na planilha da CPAT. |
| Avisos | Números repetidos (só a primeira linha entra na comparação), linhas sem número e linhas VAGO. |

## Regras

- O cruzamento é pelo número de patrimônio: `0012345`, `12345` e `12345.0` são o mesmo bem.
- Maiúsculas, acentos e pontuação não contam como diferença ("SALA 1" = "Sala 1").
- Um valor vazio de um dos lados não conta como divergência. Para contar, acrescente
  `--incluir-vazios` ao comando.
- As colunas são reconhecidas pelos nomes usados na exportação do Tainacan (`Nº Patrim. Atual`,
  `Localização`, `UORG Responsável`, `Conservação do Objeto`) e na planilha da CPAT (`Número`,
  `Localização`, `Unidade responsável`, `Estado`).

## Opções úteis

| Opção | Para quê |
|---|---|
| `--nome-a NOME --nome-b NOME` | Trocar os nomes das planilhas nas abas (padrão: CGPH e CPAT). |
| `--campos localizacao,unidade,situacao,descricao` | Comparar também a descrição. |
| `--incluir-vazios` | Contar valor vazio de um lado como divergência. |
| `--aba-a NOME`, `--aba-b NOME` | Escolher a aba, se a planilha tiver várias. |
| `--colunas-a "unidade=UORG;situacao=Estado"` | Dizer qual coluna usar para um campo, se o nome for outro. Campos: `patrimonio`, `descricao`, `localizacao`, `unidade`, `situacao`. |

Em um computador com Python e `openpyxl`, o mesmo comando funciona direto
(`python comparar.py ...`) ou, com a Central instalada, `central-planilhas comparar ...`.
