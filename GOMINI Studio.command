#!/bin/zsh
# Двойной клик: запускает GOMINI STUDIO и открывает её отдельным окном.
cd "$(dirname "$0")"
if [ -d "/Applications/GOMINI Studio.app" ]; then open -a "/Applications/GOMINI Studio.app"; exit 0; fi
mkdir -p data
URL="http://127.0.0.1:4745"
if ! curl -s -o /dev/null "$URL/api/health"; then
  [ -d web/dist ] || npm run build >/dev/null 2>&1
  nohup node server/index.mjs > data/server.log 2>&1 &
  for i in {1..30}; do curl -s -o /dev/null "$URL/api/health" && break; sleep 0.2; done
fi
if [ -d "/Applications/Google Chrome.app" ]; then
  open -na "Google Chrome" --args --app="$URL" --window-size=1440,920
else
  open "$URL"
fi
