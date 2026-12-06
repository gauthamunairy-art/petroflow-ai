# PetroFlow AI — Single-Server Container with Optional OPM Flow (§13.2 & §19)
# Build locally with:
#   docker build -t petroflow-api:opm ./backend
# Run locally with:
#   docker run -p 8000:8000 -e ENGINE=local_flow -e MAX_SIM_RSS_MB=420 petroflow-api:opm
FROM ubuntu:24.04

ENV DEBIAN_FRONTEND=noninteractive \
    PYTHONUNBUFFERED=1 \
    MALLOC_ARENA_MAX=2 \
    OMP_NUM_THREADS=1 \
    OPENBLAS_NUM_THREADS=1 \
    NUMEXPR_NUM_THREADS=1 \
    WORKERS=1

# Install Python 3.12 + OPM Flow from official Ubuntu PPA
RUN apt-get update && apt-get install -y --no-install-recommends \
      software-properties-common ca-certificates curl gnupg \
      python3 python3-venv python3-pip \
    && add-apt-repository -y ppa:opm/ppa \
    && apt-get update \
    && apt-get install -y --no-install-recommends libopm-simulators-bin \
    && rm -rf /var/lib/apt/lists/*

# Create non-root user for safe execution
RUN useradd -m -u 10001 petroflow
WORKDIR /app

COPY requirements.txt /app/requirements.txt
RUN python3 -m venv /opt/venv \
    && /opt/venv/bin/pip install --no-cache-dir --upgrade pip \
    && /opt/venv/bin/pip install --no-cache-dir -r /app/requirements.txt

ENV PATH="/opt/venv/bin:${PATH}"

COPY . /app
RUN chown -R petroflow:petroflow /app
USER petroflow

EXPOSE 8000

HEALTHCHECK --interval=30s --timeout=5s --start-period=15s --retries=3 \
  CMD curl -fsS http://127.0.0.1:8000/healthz || exit 1

CMD ["uvicorn", "petroflow.api.app:app", "--host", "0.0.0.0", "--port", "8000", "--workers", "1", "--limit-concurrency", "8"]
