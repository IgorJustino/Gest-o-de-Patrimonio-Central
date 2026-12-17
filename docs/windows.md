# Uso no Windows

Este guia reúne orientações para instalar e utilizar a Central de Planilhas em um computador Windows de trabalho.

> **Observação:** a instalação de programas ou execução de scripts pode depender de autorização ou política da equipe de TI do órgão.

## 1. Instalar o Python

1. Baixe o instalador do Python 3.11 (ou superior) em [python.org](https://www.python.org/downloads/windows/).
2. Na primeira tela do instalador, marque a opção **Add python.exe to PATH** (ou **Add to PATH**).
3. Caso não possua permissão de administrador na máquina, desmarque a opção de instalar para todos os usuários (ou utilize a instalação padrão apenas para o usuário atual).

## 2. Criar o ambiente virtual e instalar

Abra o Prompt de Comando (`cmd`) ou PowerShell na pasta do projeto e execute:

```bat
python -m venv .venv
.venv\Scripts\activate
pip install -e .
```

## 3. Obter o caminho das planilhas

A aplicação lê as planilhas diretamente pelo sistema de arquivos.

### SharePoint / Teams / OneDrive

Para planilhas hospedadas no SharePoint ou Teams sem acesso via API:

1. Abra a biblioteca de documentos no navegador ou pelo Teams.
2. Clique em **Sincronizar** (para abrir no cliente do OneDrive) ou em **Adicionar atalho a Meus arquivos** no OneDrive.
3. Após a sincronização, localize o arquivo no Explorador de Arquivos dentro da pasta local do OneDrive (por exemplo, `C:\Users\SEU_USUARIO\OneDrive - Ministério\CGPH\planilha.xlsx`).

### Pasta de rede

Para pastas compartilhadas na rede interna, utilize a letra da unidade mapeada ou o caminho UNC:

- Unidade mapeada: `'S:\CPAT\Inventario.xlsx'`
- Caminho de rede (UNC): `'\\servidor\compartilhamento\CPAT\Inventario.xlsx'`

No arquivo `config.toml`, envolva caminhos Windows em aspas simples (`'...'`) para não precisar duplicar as barras invertidas.

## 4. Configurar, verificar e iniciar

1. Copie `config.exemplo.toml` para `config.toml` e preencha os caminhos e colunas.
2. Valide a leitura antes da primeira coleta:
   ```bat
   .venv\Scripts\central-planilhas.exe -c config.toml verificar
   ```
3. Inicie o servidor local:
   ```bat
   .venv\Scripts\central-planilhas.exe -c config.toml servir
   ```
4. Abra `http://127.0.0.1:8000` no navegador.

## 5. Atalho `.bat` para abrir a aplicação

Para iniciar a interface web com duplo clique, crie um arquivo `abrir_central.bat` na pasta do projeto com o seguinte conteúdo (ajustando o caminho da pasta):

```bat
@echo off
cd /d "C:\caminho\para\central-planilhas-cgph"
start "" "http://127.0.0.1:8000"
.venv\Scripts\central-planilhas.exe -c config.toml servir
```

Para encerrar o servidor, feche a janela do terminal ou pressione `Ctrl+C`.

## 6. Agendar coleta diária no Agendador de Tarefas

Como alternativa a manter o comando `servir` aberto continuamente, é possível agendar a execução diária do comando `coletar` pelo Agendador de Tarefas do Windows (`schtasks`).

Exemplo para coletar todos os dias às 07:00 (ajuste os caminhos completos conforme o local do projeto):

```bat
schtasks /create /tn "CentralPlanilhasCGPH" /tr "\"C:\caminho\para\central-planilhas-cgph\.venv\Scripts\central-planilhas.exe\" -c \"C:\caminho\para\central-planilhas-cgph\config.toml\" coletar" /sc daily /st 07:00
```

Quando quiser consultar os dados coletados sem iniciar novas coletas em segundo plano, utilize:

```bat
.venv\Scripts\central-planilhas.exe -c config.toml servir --sem-agendador
```
