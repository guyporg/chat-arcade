#!/bin/sh
# Makes the dependencies available. Safe to run again.
set -e
cd "$(dirname "$0")/.."

ready() { node -e "import('@modelcontextprotocol/server').then(() => import('@modelcontextprotocol/client')).catch(() => process.exit(1))" 2>/dev/null; }

if ready; then
  echo "Dependencies are ready."
  exit 0
fi
# Claude's workspace has these packages built in, and often cannot reach npm.
shared=/opt/node-tools/node_modules
if [ ! -e node_modules ] && [ -d "$shared/@modelcontextprotocol/server" ]; then
  ln -s "$shared" node_modules
  if ready; then
    echo "Dependencies are ready (using the workspace copies)."
    exit 0
  fi
  rm node_modules
fi
npm install
