#!/usr/bin/env bash
set -euo pipefail

cd "$(dirname "$0")"

if [[ ! -d .venv ]]; then
  echo "Creating virtual environment..."
  if command -v python3.14 >/dev/null 2>&1; then
    python3.14 -m venv .venv
  else
    python3 -m venv .venv
  fi
  .venv/bin/pip install --upgrade pip
  .venv/bin/pip install -r requirements.txt
fi

PORT="${PORT:-8765}"
URL="http://127.0.0.1:${PORT}"

echo "Starting TikTok Recipe Studio at ${URL}"
echo "Press Ctrl+C to stop."

(
  sleep 1.2
  if command -v open >/dev/null 2>&1; then
    open "${URL}" >/dev/null 2>&1 || true
  elif command -v xdg-open >/dev/null 2>&1; then
    xdg-open "${URL}" >/dev/null 2>&1 || true
  fi
) &

exec .venv/bin/uvicorn app.main:app --host 127.0.0.1 --port "${PORT}"
