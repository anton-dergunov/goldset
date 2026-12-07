# goldset: the stdlib server, its web files, nothing to install.
FROM python:3.12-slim

# The user the container runs as: the owner of the task and label directories on the host.
ARG APP_UID=1000
ARG APP_GID=1000

ENV PYTHONUNBUFFERED=1 PYTHONDONTWRITEBYTECODE=1
WORKDIR /app
COPY server/ /app/server/
COPY web/ /app/web/

USER ${APP_UID}:${APP_GID}
EXPOSE 8000
HEALTHCHECK --interval=30s --timeout=5s --start-period=5s --retries=3 \
  CMD ["python", "-c", "import urllib.request; urllib.request.urlopen('http://127.0.0.1:8000/health', timeout=4)"]
CMD ["python", "/app/server/app.py", "--root", "/data", "--host", "0.0.0.0", "--port", "8000"]
