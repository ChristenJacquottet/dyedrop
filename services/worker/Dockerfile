FROM ghcr.io/astral-sh/uv:0.13.7@sha256:96f40d3904aad8d0bd010539001d36c8e2188b981e1334471a90c4a1d93bb490 AS uv
FROM nvidia/cuda:12.8.1-runtime-ubuntu24.04@sha256:ebef3c171eeef0298e4eb2e4be843105edf3b8b0ac45e0b43acee358e8046867
COPY --from=uv /uv /usr/local/bin/uv
RUN apt-get update && apt-get install -y --no-install-recommends python3.12 ca-certificates ffmpeg \
    && rm -rf /var/lib/apt/lists/*
WORKDIR /app
COPY services/worker/pyproject.toml services/worker/uv.lock ./
COPY services/worker/dyedrop_worker dyedrop_worker
COPY services/worker/LICENSE LICENSE
RUN uv sync --frozen --no-dev --python /usr/bin/python3.12 \
    && useradd --create-home --uid 10001 worker && mkdir /models \
    && chown -R worker:worker /app /models
USER worker
ENV PATH="/app/.venv/bin:$PATH"
EXPOSE 8090
CMD ["dyedrop-worker", "serve"]
