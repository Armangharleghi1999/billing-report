# Backend for the live pots iPhone app, plus the web app served at /.
# Build:  docker compose build      Run: docker compose up -d

# 1. Build the web app
FROM node:22-slim AS web
WORKDIR /app/frontend
COPY frontend/package.json frontend/package-lock.json ./
RUN npm ci --no-audit --no-fund
COPY frontend/ ./
RUN npm run build

# 2. API
FROM python:3.12-slim

ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    APP_ENV=production \
    DATABASE_URL=sqlite+aiosqlite:////data/spending.db

WORKDIR /app/backend
COPY backend/ /app/backend/
RUN pip install --no-cache-dir /app/backend && mkdir -p /data
COPY --from=web /app/frontend/dist /app/frontend/dist

VOLUME ["/data"]
EXPOSE 8000
# Run from source (cwd is first on sys.path) so data files next to the code resolve.
CMD ["python", "-m", "uvicorn", "app.main:app", "--host", "0.0.0.0", "--port", "8000"]
