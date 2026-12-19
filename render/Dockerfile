FROM node:22-alpine AS front
WORKDIR /build/cloudflare
COPY cloudflare/package*.json ./
RUN npm ci
COPY cloudflare/ ./
# Regras de equivalência versionadas, embutidas no relatório de conciliação.
COPY contrato/ ../contrato/
RUN npm run build

FROM python:3.12-slim
ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    DIR_PUBLICO=/app/public

WORKDIR /app

COPY render/requirements.txt ./requirements.txt
RUN pip install --no-cache-dir -r requirements.txt

COPY render/app ./app
COPY render/migrations ./migrations
COPY --from=front /build/cloudflare/public ./public

RUN adduser --disabled-password --gecos "" appuser \
    && chown -R appuser:appuser /app
USER appuser

EXPOSE 10000
CMD ["sh", "-c", "python -m app.migrar && exec gunicorn -w 2 --worker-class gthread --threads 4 --timeout 120 -b 0.0.0.0:${PORT:-10000} 'app:create_app()'"]
