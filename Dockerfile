# Backend for the live pots iPhone app (and the existing web dashboards' API).
# Build:  docker compose build      Run: docker compose up -d
FROM python:3.12-slim

ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    APP_ENV=production \
    DATABASE_URL=sqlite+aiosqlite:////data/spending.db

WORKDIR /app/backend
COPY backend/ /app/backend/
RUN pip install --no-cache-dir /app/backend && mkdir -p /data

VOLUME ["/data"]
EXPOSE 8000
# Run from source (cwd is first on sys.path) so data files next to the code resolve.
CMD ["python", "-m", "uvicorn", "app.main:app", "--host", "0.0.0.0", "--port", "8000"]
