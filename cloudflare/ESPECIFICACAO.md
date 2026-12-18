# Central de Planilhas: especificação da interface, do núcleo e da API

Interface e núcleo TypeScript da versão hospedada, servidos pelo Flask de `../render/` (Render +
Neon). A versão Python em `../src/central_planilhas/` e seus testes em `../tests/` foram a
referência de comportamento original; o contrato atual da normalização está em
`../contrato/normalizacao.json`. Os contratos de dados estão em `src/tipos.ts`.

O antigo Worker Cloudflare (D1 + R2) foi removido em 2026-12-18 e está no histórico do Git; a
pasta mantém o nome `cloudflare/` por compatibilidade com o build.

## Arquitetura

```
Navegador (TypeScript, public/ + src/app + src/nucleo)       Servidor (render/app, Flask)   Armazenamento (Neon)
lê XLSX/CSV, normaliza, compara com o retrato anterior  ───►  autenticação, API       ───►  PostgreSQL: fonte, coleta, alteracao,
busca, comparação e exportação sobre os retratos         ◄───  serve retratos               retratos gzip (BYTEA), cadastro do acervo
```

Nenhuma planilha é lida no servidor: o navegador lê, normaliza e calcula as diferenças, e o
servidor guarda um retrato compactado por coleta, as alterações e o cadastro do acervo.

## Estrutura e responsabilidades

| Caminho | Conteúdo |
| --- | --- |
| `src/tipos.ts` | Contratos (lead). |
| `src/nucleo/normalizacao.ts` | `limpar`, `semAcento`, `chaveBusca`, `ehVago`. |
| `src/nucleo/leitura.ts` | `lerArquivo(nome, bytes, fonte, leitorXlsx): Promise<Leitura>` (CSV via `papaparse`; XLSX pelo `LeitorXlsx` injetado). |
| `test/apoio/leitor-node.ts`, `src/app/leitor-navegador.ts` | Implementações de `LeitorXlsx` com `read-excel-file/node` (testes) e `read-excel-file` (navegador). |
| `src/nucleo/diferenca.ts` | `compararRetrato(anterior: Retrato \| null, leitura: Leitura): Diferenca`. |
| `src/nucleo/consulta.ts` | `buscar`, `porPatrimonio`, `ausentes`, `divergencias` sobre retratos em memória. |
| `src/nucleo/exportacao.ts` | `gerarXlsx(cabecalho, linhas): Promise<Blob>` com todas as células como texto (`write-excel-file`). |
| `src/nucleo/impressao.ts` | `sha256Hex(bytes)`, `impressaoFonte(fonte)`, compactação gzip (CompressionStream). |
| `../render/app/*.py`, `../render/migrations/` | Servidor: rotas da API, autenticação e esquema PostgreSQL. |
| `src/app/*.ts`, `public/` | Interface (TypeScript puro + DOM, sem framework). Entrada `src/app/main.ts` → `public/app.js`. |
| `test/*.test.ts` | Vitest (ambiente node). |

O núcleo (`src/nucleo`) é puro: sem DOM, sem fetch, testável no Node 20+ (usa `crypto.subtle`,
`CompressionStream`, `TextEncoder`, disponíveis no Node e no navegador).

## Regras do núcleo (portadas do Python e do patrimonio-mre)

### Normalização (`normalizacao.ts`, ref. `normalizacao.py`)
- `limpar(v)`: NFC, remove invisíveis `[​-‏‪-‮⁠﻿]`, remove `_x000D_`
  e `\r`, colapsa espaços, `trim`. `null/undefined` → `""`.
- `semAcento(v)`: `limpar`, NFKD sem diacríticos, minúsculas, não alfanumérico → espaço, colapsa.
- `chaveBusca(v)`: se `limpar(v)` casa `^0*(\d+?)(?:\.0+)?$` → o grupo (sem zeros à esquerda,
  sem `.0`; `"0"` → `"0"`); senão casefold + sem acentos + espaços colapsados, **preservando
  pontuação** (`A-1` ≠ `A/1`); se vazio, `limpar(v)`.
- `ehVago(v)`: `semAcento(v)` igual a `vago` ou começando com `vago ` (número reservado sem bem).

### Leitura (`leitura.ts`, ref. `leitura.py`)
- Tudo vira **texto**: números inteiros sem `.0`; decimais com ponto (`1500.5`); datas como
  `AAAA-MM-DD` (ou `AAAA-MM-DD HH:MM:SS` se houver hora); booleanos `VERDADEIRO`/`FALSO`;
  células de erro ou vazias → `""`. Texto preserva zeros à esquerda.
- XLSX: `read-excel-file` (`readSheetNames`, leitura por aba, sem schema; obter valores brutos).
  Aba: a primeira de `fonte.abas` que existir; se `fonte.abas` vazio, a primeira aba que contém o
  cabeçalho; se nenhuma configurada existir → erro listando as abas. Formato `.xls` (antigo) →
  erro claro pedindo para salvar como `.xlsx`.
- CSV: detectar BOM UTF-16 (FF FE / FE FF) → `utf-16le/be`; senão tentar `utf-8` estrito
  (`TextDecoder('utf-8', {fatal:true})` no arquivo inteiro), senão `windows-1252`. Delimitador:
  `papaparse` com `delimitersToGuess: [";", ",", "\t", "|"]`; linhas de larguras diferentes são
  aceitas (preencher com `""`). Linha real de cada registro considera quebras dentro de aspas.
- Cabeçalho automático: nas primeiras 50 linhas, entre as que contêm um nome aceito para
  `patrimonio`, escolher a que reconhece **mais campos configurados** (empate: a primeira).
  Comparação de nomes: primeiro igualdade após `limpar`, depois `semAcento`.
  `fonte.linhaCabecalho` definido ignora a detecção. Não encontrado → erro com a primeira linha
  preenchida.
- Nomes de coluna: `limpar`; vazio → `Coluna N`; repetidos → `Nome (2)`, `(3)`... garantindo
  unicidade mesmo se `Nome (2)` já existir. Colunas `Coluna N` totalmente vazias são descartadas.
- Linhas totalmente vazias são ignoradas. Patrimônio vazio → `semNumero++`. `ehVago` → `vagos++`.
- Repetições: a primeira ocorrência usa `chave = patrimonio`; as seguintes `patrimonio#2`,
  `#3`..., pulando sufixos já usados (inclusive literais como `001#2`). `repetidos++` por
  ocorrência extra. Aviso quando `repetidos > 0`, listando até 10 números.
- Campo opcional configurado e não encontrado → aviso. Patrimônio não encontrado → erro.

### Diferença (`diferenca.ts`, ref. `coleta.py`)
- Sem retrato anterior: `inicial=true`, nenhuma alteração; aviso "Carga inicial".
- Compara por `chave`, apenas nas colunas presentes nos dois retratos (`dados[coluna] ?? ""`).
  Colunas novas/retiradas → avisos, sem alterações por item.
- `incluido` (chave nova), `removido` (chave ausente), `alterado` (uma entrada por coluna).
- **Trava de segurança**: se não inicial e `removidos > 20` e `removidos > 30%` dos itens
  anteriores → `bloqueio` com a explicação; a interface só publica com confirmação explícita.
- **Limite de gravações**: se `alteracoes.length > 30000` → aviso de que a publicação consome
  grande parte do limite diário de gravações do banco gratuito e `bloqueio` exigindo confirmação
  explícita.
- Aviso se a nova leitura tem menos da metade dos itens anteriores.

### Consulta (`consulta.ts`, ref. `consulta.py`)
- `buscar(retratos, texto, {fonte?, pagina, porPagina=50})`: termos por espaço, aspas agrupam;
  todos os termos (E) devem aparecer em `semAcento` de todos os valores do item; texto
  numérico isolado também casa `item.busca === chaveBusca(texto)` e esses vêm primeiro. Ordem:
  correspondência exata, tamanho de `busca`, `busca`, fonte. Pré-calcular o texto de busca por
  item uma única vez (índice em memória), para ~61 mil itens responder em < 100 ms.
- `porPatrimonio(retratos, busca)`: o item em cada fonte (com repetições).
- `ausentes(a, b)`: itens de A cuja `busca` não existe em B. Se B não tem retrato → indicar
  "fonte B sem coleta" em vez de listar tudo.
- `divergencias(a, b, campo, {ignorarVazios=true})`: pares com mesma `busca` e `semAcento`
  diferente no campo.
- Paginação sempre limitada a `[1, totalPaginas]`.

### Exportação
- `.xlsx` com todas as células como texto (zeros à esquerda preservados, `=`/`+`/`-`/`@` nunca
  viram fórmula); remover caracteres de controle `[\x00-\x08\x0b\x0c\x0e-\x1f]`; truncar 32767.

## API (servidor `render/app`)

Todas as respostas em JSON (UTF-8), exceto retratos (`application/gzip`). Erros: `{erro: string}`
com status adequado (400, 401, 404, 409, 413, 429).

### Autenticação (senha única)
- Segredos: `SENHA` (senha de acesso) e `SEGREDO_SESSAO` (chave HMAC), variáveis de ambiente do Render.
- `POST /api/login {senha}`: comparação em tempo constante (HMAC das duas e `timingSafeEqual`
  ou comparação de digests). Sucesso → cookie `sessao=<expira>.<hmac>`; `HttpOnly; Secure;
  SameSite=Strict; Path=/; Max-Age=43200`. Limite: 5 falhas por IP (`remote_addr`) em 15 min
  na tabela `tentativa_login` → 429.
- `POST /api/logout` apaga o cookie. Consultas (`GET`) são abertas (RN84); requisições que alteram
  dados exigem sessão válida → 401.
- Arquivos estáticos (`public/`) são servidos sem sessão; `/api/estado` informa `autenticado` e a
  interface pede a senha só nas telas de alteração.
- Requisições que alteram dados (POST/PUT/DELETE) exigem cabeçalho `X-Requested-With: central`
  (proteção CSRF adicional ao SameSite).

### Rotas
| Rota | Função |
| --- | --- |
| `GET /api/estado` | `Estado`: fontes com a coleta atual (`ok` mais recente). |
| `PUT /api/fontes/:id` | Cria/atualiza `Fonte` (validação: id, nome, colunas com `patrimonio`, campos conhecidos, linhaCabecalho inteiro ≥ 1 ou null, ids reservados do Windows). |
| `DELETE /api/fontes/:id` | Remove a fonte se não tiver coletas; senão 409. |
| `GET /api/retratos/:fonte/:coleta` | Retrato gzip guardado no PostgreSQL, `Cache-Control: private, max-age=31536000, immutable`. |
| `POST /api/coletas` | `{fonte, base, arquivoNome, impressao, linhas, incluidos, removidos, alterados, avisos}` → cria coleta `pendente`, retorna `{id}`. Se `base` ≠ coleta atual da fonte → 409 (outra publicação aconteceu; recalcular). |
| `PUT /api/coletas/:id/retrato` | Corpo gzip (≤ 50 MB), guardado em `BYTEA`. Só para coleta `pendente`. |
| `POST /api/coletas/:id/alteracoes` | `{alteracoes: Alteracao[]}` até 500 por chamada; inserção em lote. Só para `pendente`. |
| `POST /api/coletas/:id/concluir` | Confere que o retrato existe e que `base` ainda é a atual (senão 409); marca `ok` e `concluidaEm` numa transação; poda retratos antigos (mantém 3). |
| `POST /api/coletas/:id/descartar` | Marca `descartada` e apaga o retrato. |
| `DELETE /api/coletas/:id` | Apaga uma coleta enviada por engano: alterações, retrato e o registro. Se `ok`, só a mais recente da fonte (senão 409) e só se o retrato da anterior existir; a anterior volta a ser a atual. Pendentes com `base` igual a ela são descartadas. |
| `POST /api/coletas` com `substitui` | `substitui` = coleta `ok` mais recente da fonte e `base` = a coleta `ok` anterior a ela (ou `null`); senão 409. Ao concluir, a substituída é apagada na mesma transação, como no `DELETE`. |
| `GET /api/coletas?fonte=&limite=` | Histórico (mais recentes primeiro, limite ≤ 200). |
| `GET /api/alteracoes?fonte=&tipo=&coleta=&busca=&pagina=` | Alterações **apenas de coletas `ok`**, com a data da coleta; paginação 50, limitada ao intervalo válido; total. |
| `GET /api/alteracoes/exportar?fonte=&tipo=&coleta=&busca=` | Exportação de alterações de coletas `ok` em uma única consulta com `LIMIT 20000` (cabeçalho `X-Truncado: 1` se atingido). |

Coletas `pendente` com mais de 24 h podem ser descartadas na próxima `POST /api/coletas` da mesma
fonte (limpeza oportunista). Alterações de coletas não `ok` nunca aparecem nas consultas.

### Esquema
Migrações PostgreSQL em `../render/migrations/` (aplicadas por `python -m app.migrar` na subida do serviço).

## Interface

Telas (rota por `location.hash`): **Entrar**, **Buscar** (cartões por fonte com itens e data da
coleta atual; busca; filtro por fonte), **Patrimônio** (lado a lado por fonte, todas as colunas,
histórico de alterações), **Comparar** (ausentes / valores diferentes, campo, incluir vazios),
**Alterações** (filtros fonte, tipo, coleta), **Enviar planilha** (escolher fonte, arrastar
arquivo → leitura no navegador com indicação de progresso → **prévia**: aba, linha do cabeçalho,
mapeamento, contagens, avisos, bloqueio, amostra de incluídos/removidos/alterados → **Publicar** /
**Cancelar**), **Coletas** (histórico), **Planilhas** (cadastro de fontes: nome, abas, linha do
cabeçalho, nomes de coluna por campo, com sinônimos separados por `|`). Exportar Excel em Buscar,
Comparar e Alterações. Português formal e conciso, sem adjetivação. Todo texto vindo de planilha
é inserido com `textContent` (nunca `innerHTML`).

Publicação: `POST /api/coletas` → `PUT .../retrato` → `POST .../alteracoes` em lotes de 500 →
`POST .../concluir`. Em erro após criar a coleta, chamar `descartar`. Retratos baixados ficam no
cache do navegador (rota imutável).

## Fonte CPAT sugerida (do estudo do patrimonio-mre)

```json
{ "id": "cpat", "nome": "CPAT - SERE", "abas": ["Inventário ATIVO", "Inventário"], "linhaCabecalho": null,
  "colunas": { "patrimonio": ["Número"], "descricao": ["Descrição"], "localizacao": ["Localização"],
               "unidade": ["Unidade responsável", "Unidade Respósavel", "Unidade Responsavel"],
               "situacao": ["Estado"] } }
```
