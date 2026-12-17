# Servidor Python (Render + Neon)

Substituto em Python/Flask do Cloudflare Worker para hospedagem no Render com PostgreSQL (Neon).

## Rodar localmente

1. Crie e ative o ambiente virtual e instale as dependências:

```bash
cd render
python3 -m venv .venv
source .venv/bin/activate
pip install -r requirements-dev.txt
```

2. Defina as variáveis de ambiente e aplique as migrações:

```bash
export DATABASE_URL="postgresql://usuario:senha@localhost:5432/central"
export SENHA="sua-senha-local"
export SEGREDO_SESSAO="segredo-aleatorio-de-32-bytes"
python -m app.migrar
```

3. Inicie o servidor (com o front em `../cloudflare/public` já compilado via `cd ../cloudflare && npm ci && npm run build`):

```bash
flask --app 'app:create_app()' run --port 10000
```

## Testes

Execute a suíte contra um banco PostgreSQL descartável de testes:

```bash
cd render
TEST_DATABASE_URL="postgresql://postgres:teste@127.0.0.1:55432/central_teste" .venv/bin/pytest -q
```

## Deploy no Render + Neon

1. Crie um projeto no **Neon** e copie a connection string PostgreSQL do **endpoint direto** (sem `-pooler` no host) com `?sslmode=require` — o `pg_advisory_lock` de sessão usado nas migrações exige conexão direta.
2. No **Render**, crie um Blueprint apontando para este repositório (lê `render.yaml` na raiz) ou um Web Service Docker com `render/Dockerfile` e contexto na raiz do repositório (`dockerContext: .`).
3. Configure as variáveis de ambiente no painel do Render:
   - `DATABASE_URL`: connection string do endpoint direto do Neon com `sslmode=require`
   - `SENHA`: senha de acesso à aplicação
   - `SEGREDO_SESSAO`: gerada automaticamente pelo `render.yaml` (`generateValue: true`) ou configurada manualmente (32+ bytes aleatórios)
   - `PROXIES_CONFIAVEIS` (opcional, padrão `1`): número de proxies reversos confiáveis à frente da aplicação para o `ProxyFix` (`x_for` e `x_proto`). Após o 1º deploy, confira o IP efetivamente visto pela aplicação (via `remote_addr` / comportamento do limitador de login) e ajuste se necessário.
   - `RETRATOS_MANTIDOS` (opcional, padrão `3`): quantidade de retratos mais recentes mantidos por fonte após concluir uma coleta (o retrato da coleta atual e o da base usada nunca são removidos).
4. O container executa `python -m app.migrar` automaticamente antes de iniciar o `gunicorn`.
