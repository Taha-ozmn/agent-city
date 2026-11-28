#!/bin/zsh
# Agent City — double-click to start (macOS). Keep this window open while you use it.
export NVM_DIR="$HOME/.nvm"; [ -s "$NVM_DIR/nvm.sh" ] && . "$NVM_DIR/nvm.sh"
export PATH="$PATH:/usr/local/bin:/opt/homebrew/bin:$HOME/.local/bin"
cd "$(dirname "$0")"
if ! command -v node >/dev/null; then
  echo "Node.js is required → https://nodejs.org (LTS). Install it, then double-click again."; read; exit 1
fi
[ -d node_modules/three ] || npm install --no-audit --no-fund
node bin/agent-city.js "$@"
