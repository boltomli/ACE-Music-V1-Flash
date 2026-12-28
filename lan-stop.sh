#!/bin/bash
# Stop the network entry and the service.
set -e
cd "$(dirname "$0")"

if pgrep -f "lan-serve.py" > /dev/null 2>&1; then
  pkill -f "lan-serve.py" || true
  echo "the network entry stopped"
else
  echo "the network entry was not running"
fi

./target/release/acemusic service stop 2>&1 | tail -2 || true
