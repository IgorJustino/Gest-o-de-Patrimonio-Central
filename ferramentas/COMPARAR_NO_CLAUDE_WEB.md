# Comparar duas planilhas no Claude web (sem instalar nada)

Para o computador do trabalho, onde não é possível instalar Python. O Claude web (claude.ai)
executa o programa no próprio ambiente de código e devolve o relatório de conciliação.

> **Mais simples**: se as duas planilhas já estão publicadas no site, abra **Comparar planilhas**
> e clique em **Baixar relatório de conciliação (Excel)**. O arquivo sai com as mesmas abas.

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

python comparar.py "<planilha da CGPH>.xlsx" "<planilha da CPAT>.xlsx" -o conciliacao.xlsx

Depois me devolva o arquivo conciliacao.xlsx para download e mostre a saída do comando.
```

4. Baixe o `conciliacao.xlsx`.

## O que vem no Excel

O mesmo relatório de conciliação do site, descrito em [9.3. Conciliação de planilhas](../docs/Dados/9.3.Conciliacao.md):

| Aba | Conteúdo |
|---|---|
| Painel | Indicadores (cobertura, unicidade, completude, ambiguidade, equivalência, sugestões, precisão e revocação pela amostra), situação dos bens, classes por campo e verificações dos totais. |
| Divergências | Bens com diferença que nenhuma regra explica, com colunas para registrar a decisão. |
| Sugestões | Diferenças que parecem a mesma informação (espaços, ordem, valor contido no outro, sigla de 2 a 6 letras). Precisam de validação. |
| Incompletos | Sem divergência, mas com campo vazio. |
| Ambíguos e Repetições | Números repetidos, separados em idênticos e conflitantes. |
| Iguais | Bens iguais ou equivalentes. |
| Só em CGPH, Só em CPAT | Bens sem correspondente na outra planilha. |
| Amostra | Itens sorteados para conferir à mão (Correto ou Incorreto). |
| Metodologia | Arquivos com SHA-256, colunas usadas, versão das regras, definições e ressalvas. |

A saída do comando mostra a **impressão do resultado** (SHA-256). Com as mesmas planilhas, o site
e o programa geram a mesma impressão.

## Regras

- O cruzamento é pelo número de patrimônio: `0012345`, `12345` e `12345.0` são o mesmo bem.
- Maiúsculas, acentos e pontuação não contam como diferença ("SALA 1" = "Sala 1").
- Valor vazio é "falta informação", não divergência.
- Sugestões nunca viram equivalência sozinhas: só regras aprovadas (`--equivalencias`).
- As colunas são reconhecidas pelos nomes usados na exportação do Tainacan (`Nº Patrim. Atual`,
  `Localização`, `UORG Responsável`, `Conservação do Objeto`) e na planilha da CPAT (`Número`,
  `Localização`, `Unidade responsável`, `Estado`).

## Opções úteis

| Opção | Para quê |
|---|---|
| `--nome-a NOME --nome-b NOME` | Trocar os nomes das planilhas nas abas (padrão: CGPH e CPAT). |
| `--campos localizacao,unidade,situacao,descricao` | Comparar também a descrição. |
| `--equivalencias regras.json` | Usar outro arquivo de regras de equivalência aprovadas (formato de `contrato/equivalencias.json`). |
| `--amostra 50` | Itens sorteados por estrato (padrão: 30). |
| `--aba-a NOME`, `--aba-b NOME` | Escolher a aba, se a planilha tiver várias. |
| `--colunas-a "unidade=UORG;situacao=Estado"` | Dizer qual coluna usar para um campo, se o nome for outro. Campos: `patrimonio`, `descricao`, `localizacao`, `unidade`, `situacao`. |

Em um computador com Python e `openpyxl`, o mesmo comando funciona direto
(`python comparar.py ...`) ou, com a Central instalada, `central-planilhas comparar ...`.
