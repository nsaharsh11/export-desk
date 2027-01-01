FROM node:24-bookworm-slim AS dashboard
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --no-audit --no-fund
COPY index.html vite.config.ts tsconfig.json ./
COPY src ./src
COPY functions ./functions
COPY shared ./shared
COPY render ./render
RUN npm run build && ./node_modules/.bin/esbuild render/start.mjs --bundle --platform=node --format=esm --target=node24 --outfile=render-start.mjs

FROM python:3.12-slim-bookworm AS search
RUN apt-get update && apt-get install -y --no-install-recommends git build-essential libffi-dev libssl-dev libxslt1-dev zlib1g-dev && rm -rf /var/lib/apt/lists/*
WORKDIR /opt/searxng
RUN git init src && git -C src remote add origin https://github.com/searxng/searxng.git && git -C src fetch --depth 1 origin 66aa12c6f5fa1a76d4be1918c6c1cd296f18a749 && git -C src checkout --detach FETCH_HEAD
RUN python -m venv venv && venv/bin/python -m pip install --no-cache-dir --index-url https://pypi.org/simple --upgrade pip setuptools wheel pyyaml msgspec typing-extensions pybind11 && venv/bin/python -m pip install --no-cache-dir --index-url https://pypi.org/simple --no-build-isolation --editable ./src && venv/bin/python -m pip check
RUN cd src && ../venv/bin/python -m searx.version freeze

FROM python:3.12-slim-bookworm
WORKDIR /app
RUN useradd --system --uid 10001 --home-dir /opt/searxng --shell /usr/sbin/nologin searxng
COPY --from=dashboard /usr/local/bin/node /usr/local/bin/node
COPY --from=dashboard /app/dist ./dist
COPY --from=dashboard /app/render-start.mjs ./
COPY --from=search --chown=10001:10001 /opt/searxng /opt/searxng
USER 10001:10001
RUN /opt/searxng/venv/bin/python -I -c "from searx.version import VERSION_STRING; print(VERSION_STRING)"
CMD ["node", "render-start.mjs"]
