# Central de Planilhas - CGPH

Ferramenta local para coleta periódica de planilhas Excel e CSV de patrimônio, centralização em banco SQLite, registro de alterações entre coletas e consulta e comparação via interface web local.

## Versão hospedada (Render + Neon)

Para uso sem instalar nada no computador do trabalho: https://central-planilhas-cgph.onrender.com

- **Como usar**: a consulta (busca, comparação, alterações, cadastro) é aberta. Para enviar uma planilha baixada do SharePoint, entrar com a senha e usar "Enviar planilha". A planilha é lida no próprio navegador; a prévia mostra o que mudou (incluídos, retirados e alterados, coluna a coluna) antes de publicar.
- **Arquitetura**: a interface TypeScript fica em [`cloudflare/src/app`](cloudflare/src/app) e o núcleo (leitura, normalização, diferença, consulta) em [`cloudflare/src/nucleo`](cloudflare/src/nucleo); o servidor Flask em [`render/`](render/) serve a página e a API, com PostgreSQL no Neon. Contratos em [`cloudflare/ESPECIFICACAO.md`](cloudflare/ESPECIFICACAO.md); instalação em [`render/README.md`](render/README.md).
- **Desenvolvimento da interface** (em `cloudflare/`): `npm ci`, `npm test`, `npm run typecheck`, `npm run build`.
- **Limitações**: `.xls` (Excel antigo) não é suportado; publicações com mais de 30 mil alterações pedem confirmação.

A pasta `cloudflare/` guarda apenas a interface e o núcleo: o antigo Worker Cloudflare (D1 + R2) foi removido em 2026-12-18 e permanece no histórico do Git.

A versão Python abaixo continua disponível para uso local.

## Finalidade

Consolidar em um único banco local dados patrimoniais distribuídos em planilhas de formatos e cabeçalhos distintos (por exemplo, uma planilha geral da CPAT de grande porte, lida apenas para consulta, e planilhas de controle do próprio setor), permitindo busca rápida, comparação entre fontes e rastreamento de mudanças ao longo do tempo.

## Como funciona

1. **Cópia**: a origem é copiada para um arquivo temporário antes da leitura. A coleta falha se o tamanho ou o horário de modificação da origem mudar durante a cópia. A planilha original é acessada somente para leitura.
2. **Detecção por hash**: a impressão combina o SHA-256 da cópia com o hash da configuração de aba, linha de cabeçalho e colunas. Uma impressão igual à da última coleta com situação `ok` resulta em `sem_mudanca`.
3. **Carga inicial e alterações**: na primeira coleta bem-sucedida de uma fonte (`Carga inicial`), todos os itens são gravados e as alterações passam a ser registradas a partir da coleta seguinte. Nas coletas posteriores, o sistema compara os itens e as colunas em comum com a coleta anterior, registrando inclusões (`incluido`), retiradas (`removido`) e mudanças de valor (`alterado`).
4. **Cruzamento pelo número de patrimônio**: `0012345`, `12345` e `12345.0` resultam na mesma chave de busca e comparação. Nos valores não numéricos, a chave preserva a pontuação e desconsidera acentos, caixa e espaços excedentes. `A-1` e `A/1` têm chaves distintas.

## Instalação

Requisitos: Python 3.11 ou superior.

```bash
python -m venv .venv
source .venv/bin/activate
pip install -e .
```

Para executar os testes ou verificações de código, instale também as dependências de desenvolvimento:

```bash
pip install -e ".[dev]"
```

Para instruções específicas de instalação, caminhos do OneDrive/SharePoint e agendamento no Windows, consulte [docs/windows.md](docs/windows.md).

## Experimentar com dados fictícios

O comando `exemplo` gera quatro planilhas fictícias (incluindo uma de 57.000 linhas) e um arquivo de configuração pronto em `exemplo/`:

```bash
central-planilhas exemplo --pasta exemplo
central-planilhas -c exemplo/config.toml coletar
central-planilhas -c exemplo/config.toml servir
```

Com o servidor em execução, acesse `http://127.0.0.1:8000` no navegador.

Para simular alterações em uma coleta seguinte na planilha fictícia da CPAT e observar o registro de diferenças:

```bash
central-planilhas exemplo --pasta exemplo --dia 1
central-planilhas -c exemplo/config.toml coletar
```

## Configurar as planilhas reais

1. Copie `config.exemplo.toml` para `config.toml`:
   ```bash
   cp config.exemplo.toml config.toml
   ```
2. Edite `config.toml` informando os caminhos reais de rede ou pastas sincronizadas e o mapeamento de colunas de cada seção `[[fonte]]`.
3. Antes de coletar, execute `verificar` para conferir a linha de cabeçalho detectada, o mapeamento das colunas, a contagem de itens e eventuais avisos:
   ```bash
   central-planilhas -c config.toml verificar
   ```

## Campos padrão e colunas preservadas

No bloco `[fonte.colunas]` de cada fonte, as colunas da planilha podem ser associadas aos seguintes campos padrão:

- `patrimonio` (obrigatório)
- `descricao`
- `localizacao`
- `unidade`
- `situacao`

Cada campo padrão pode receber apenas uma coluna. Todas as demais colunas presentes na planilha são preservadas integralmente em JSON na base de dados, participam da busca textual e entram na comparação de alterações entre coletas da mesma fonte.

## Interface web e exportação Excel

A interface web oferece cinco visualizações principais:

- **Buscar** (`/`): pesquisa sem distinção de acentos em todas as colunas, com filtro opcional por fonte e cartões com a situação da última coleta de cada fonte.
- **Patrimônio** (`/patrimonio/<numero>`): exibe os registros do patrimônio em todas as fontes onde aparece (com todas as colunas preservadas), indica em quais fontes está ausente e lista o histórico de alterações.
- **Comparar** (`/comparar`): compara duas fontes no modo **ausentes** (itens presentes na primeira fonte e ausentes na segunda) ou **divergentes** (itens presentes em ambas com valores diferentes em `descricao`, `localizacao`, `unidade` ou `situacao`, com opção de ignorar ou incluir campos vazios).
- **Alterações** (`/alteracoes`): lista inclusões, retiradas e alterações de colunas registradas entre coletas, com filtros por fonte, tipo e coleta.
- **Coletas** (`/coletas`): exibe a situação atual de cada fonte, o histórico de execuções e o botão para disparar uma coleta manual em segundo plano.

O botão **Exportar Excel** nas telas **Buscar**, **Comparar** e **Alterações** gera um arquivo `.xlsx` com células de texto. Os zeros à esquerda são preservados e os valores são abertos como texto, inclusive os que começam com `=`, `+`, `-` ou `@`. O parâmetro `?formato=csv` redireciona para `?formato=xlsx`.

## Comandos

Uso geral:

```text
central-planilhas [-c CONFIG] {coletar,verificar,servir,exemplo,comparar}
```

- `-c`, `--config`: caminho do arquivo de configuração TOML (padrão: `config.toml` ou a variável de ambiente `CENTRAL_CONFIG`).
- `coletar`: coleta todas as fontes configuradas uma vez e encerra (indicado para execução agendada).
  - `--forcar` permite aplicar remoções acima do limite da trava de segurança.
- `verificar`: lê as planilhas sem gravar no banco e exibe cabeçalho, mapeamento, contagem de itens, linhas sem número, repetições e avisos.
- `servir`: inicia a interface web local com coleta automática periódica. Opções:
  - `--host`: sobrescreve o endereço de escuta configurado.
  - `--porta`: sobrescreve a porta configurada.
  - `--sem-agendador`: inicia a interface web sem coleta automática em segundo plano.
- `exemplo`: gera planilhas fictícias e um `config.toml` de teste. Opções:
  - `--pasta`: diretório de saída (padrão: `exemplo`).
  - `--linhas`: quantidade de linhas da planilha fictícia da CPAT (padrão: `57000`).
  - `--dia`: simula `N` dias de alterações na planilha da CPAT (padrão: `0`).
- `comparar A B -o conciliacao.xlsx`: concilia duas planilhas diretamente, sem banco nem `config.toml`, e gera o mesmo relatório de conciliação do site (Painel de indicadores, Divergências, Sugestões, Incompletos, Ambíguos, Repetições, Iguais, Só em A, Só em B, Amostra e Metodologia; método em [docs/Dados/9.3](docs/Dados/9.3.Conciliacao.md)). O programa é um arquivo único (`src/central_planilhas/comparar.py`) que depende só do `openpyxl` e segue o contrato `contrato/conciliacao.json`; para usá-lo no computador do trabalho pelo Claude web, sem instalar nada, siga [`ferramentas/COMPARAR_NO_CLAUDE_WEB.md`](ferramentas/COMPARAR_NO_CLAUDE_WEB.md). Opções: `--nome-a`/`--nome-b`, `--campos`, `--equivalencias`, `--amostra`, `--semente`, `--aba-a`/`--aba-b`, `--colunas-a`/`--colunas-b`.

## Onde ficam os dados

Os arquivos gerados ficam no diretório definido por `pasta_dados` na seção `[geral]` (padrão: `dados`, relativo ao arquivo de configuração):

- `central.sqlite3`: banco SQLite com itens atuais, histórico de coletas e registro de alterações.
- `coletas/<fonte>/`: cópias datadas dos arquivos coletados, mantidas até o limite configurado em `manter_coletas` (padrão: `30`).

## Limitações

- A atualização não ocorre em tempo real; depende do intervalo configurado em `servir` ou de execuções periódicas de `coletar`.
- Alterações feitas em uma planilha aberta no Excel ou Calc que ainda não tenham sido salvas em disco não são vistas durante a coleta.
- As chaves de armazenamento são atribuídas na ordem das linhas. Se uma chave já estiver em uso, a coleta procura o próximo sufixo livre, começando por `#2`.
- O formato numérico do Excel, como `000123`, não é aplicado. O valor gravado é o número `123`. Zeros à esquerda são preservados quando a origem contém texto.
- Colunas novas ou retiradas aparecem como aviso na coleta e não geram alteração por item.
- Células mescladas na coluna-chave só preenchem a primeira linha.
- Fórmulas sem valor calculado salvo aparecem vazias.
- Depois da carga inicial, a trava de segurança recusa a coleta se ela remover mais de 30% dos itens anteriores e mais de 20 itens. O comando `central-planilhas -c config.toml coletar --forcar` ignora esse limite.
- CLI, agendador e botão **Coletar agora** compartilham a trava `.coleta.lock` de `pasta_dados`. Outra execução é recusada enquanto a trava tiver menos de duas horas. A partir desse prazo, a próxima coleta substitui a trava. O arquivo auxiliar `.coleta.lock.guard` permanece na pasta para coordenar essa substituição.
- O servidor web escuta apenas em `127.0.0.1` por padrão, restringindo o acesso à própria máquina salvo alteração explícita de `host`.

## Testes

Com as dependências de desenvolvimento instaladas:

```bash
.venv/bin/pytest
```
