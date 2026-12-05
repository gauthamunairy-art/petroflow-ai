FROM python:3.12-slim

WORKDIR /app

RUN apt-get update && apt-get install -y --no-install-recommends \
    build-essential \
    libgomp1 \
    && rm -rf /var/lib/apt/lists/*

# Copy the whole backend so the editable install finds both pyproject.toml
# and the `app` package (backend/app).  Phase 0 has no durable persistence;
# PostgreSQL/SQLite checkpointering is deferred to a later phase.
COPY backend/ ./backend/
RUN pip install --no-cache-dir -e "backend/.[dev]"

ENV PYTHONPATH=/app/backend
ENV CELERY_TASK_ALWAYS_EAGER=true

EXPOSE 8000
CMD ["uvicorn", "app.main:app", "--host", "0.0.0.0", "--port", "8000"]
