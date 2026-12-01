FROM mcr.m.daocloud.io/playwright/python:v1.65.2-noble@sha256:38dd67fc654b56b3cba611e4c8eb71cd33750e1cd29eea2a5dc00b484817a75f
ENV PYTHONDONTWRITEBYTECODE=1 PYTHONUNBUFFERED=1 VAULT_DATA=/data \
    PIP_INDEX_URL=https://mirrors.cloud.tencent.com/pypi/simple
WORKDIR /app
RUN set -eux; \
    for f in /etc/apt/sources.list.d/ubuntu.sources /etc/apt/sources.list; do \
      [ -f "$f" ] || continue; \
      sed -i -E \
        -e 's|https?://ports\.ubuntu\.com/ubuntu-ports|http://mirrors.tencentyun.com/ubuntu|g' \
        -e 's|https?://[^/ ]*ubuntu\.com/ubuntu|http://mirrors.tencentyun.com/ubuntu|g' \
        "$f"; \
    done; \
    apt-get update && apt-get install -y --no-install-recommends ffmpeg \
    && rm -rf /var/lib/apt/lists/*
COPY requirements.txt ./
RUN pip install --no-cache-dir --require-hashes --only-binary=:all: -r requirements.txt
COPY app ./app
COPY browser-extension ./browser-extension
COPY scripts/doctor.py ./scripts/doctor.py
RUN mkdir -p /data && chown pwuser:pwuser /data
USER pwuser
EXPOSE 8765
HEALTHCHECK --interval=30s --timeout=5s --start-period=30s --retries=3 \
    CMD python -c "import urllib.request; urllib.request.urlopen('http://127.0.0.1:8765/healthz',timeout=3)"
CMD ["python", "-m", "uvicorn", "app.main:app", "--host", "0.0.0.0", "--port", "8765", "--workers", "1", "--no-proxy-headers"]
