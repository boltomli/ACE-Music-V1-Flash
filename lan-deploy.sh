#!/bin/bash
# Refresh the parts of the local setup that live outside the repository.
#
# launchd cannot use the binary on the removable (exFAT) volume: a process it
# starts there is killed with SIGTERM right after it starts, so the proxy job
# runs a copy on the system volume instead. The LAN entry is a Python script
# and has the same problem, so it runs a copy too.
#
# Run this after every rebuild of target/release/acemusic.
set -e
cd "$(dirname "$0")"

cp lan-serve.py ~/.local/share/acemusic/lan-serve.py
cp target/release/acemusic ~/.local/share/acemusic/acemusic
chmod 755 ~/.local/share/acemusic/acemusic

launchctl kickstart -k "gui/$(id -u)/com.acemusic.proxy"
launchctl kickstart -k "gui/$(id -u)/com.acemusic.lan"

echo "proxy on 23766 and the LAN entry on 23767 restarted"
