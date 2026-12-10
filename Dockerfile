# Один контейнер: Python-сервер отдаёт и API, и собранный фронт.
# Сначала собираем React-клиент в отдельном слое с Node, потом берём только папку dist
FROM node:22-slim AS client
WORKDIR /app
COPY package.json package-lock.json ./
COPY client/package.json client/
RUN npm ci
COPY client/ client/
RUN npm run build -w client

FROM python:3.12-slim
COPY --from=ghcr.io/astral-sh/uv:0.13.5 /uv /bin/uv
ENV UV_COMPILE_BYTECODE=1
WORKDIR /app/server
COPY server/pyproject.toml server/uv.lock ./
RUN uv sync --frozen --no-dev
COPY server/ ./
COPY --from=client /app/client/dist /app/client/dist

ENV APP_ENV=production PATH="/app/server/.venv/bin:$PATH"
# сервер не должен работать от root
RUN useradd --system --no-create-home app
USER app
# миграции и сид → админ из переменных (если его ещё нет) → сервер.
# --no-proxy-headers: X-Forwarded-For разбирает наш код по TRUST_PROXY.
# exec — чтобы SIGTERM от Render дошёл до uvicorn и тот закрыл пул соединений
CMD python -m app.migrate \
    && python -m scripts.create_admin --if-missing \
    && exec uvicorn app.main:asgi --host 0.0.0.0 --port ${PORT:-4000} --no-proxy-headers
