FROM node:22-bookworm-slim AS frontend-build

WORKDIR /workspace
COPY package.json package-lock.json ./
RUN npm ci
COPY . .
RUN npm run build

FROM python:3.12-slim

WORKDIR /app
COPY backend/requirements.txt /app/backend/requirements.txt
RUN pip install --no-cache-dir -r /app/backend/requirements.txt
COPY backend/app /app/backend/app
COPY --from=frontend-build /workspace/dist /app/dist

ENV APP_ENV=production \
    AUTH_DATABASE_PATH=/tmp/kshitij-auth.sqlite3 \
    MEDIA_STORAGE_PATH=/tmp/kshitij-media \
    JWT_TTL_SECONDS=3600

EXPOSE 10000
CMD ["sh", "-c", "uvicorn backend.app.main:app --host 0.0.0.0 --port ${PORT:-10000}"]
