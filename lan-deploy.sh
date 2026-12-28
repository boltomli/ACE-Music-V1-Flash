#!/bin/bash
# Refresh the parts of the local setup that live outside the repository.
#
# launchd cannot use the files on the removable (exFAT) volume: a process it
# starts there is killed with SIGTERM right after it starts, so the LAN entry
# runs a copy of its script on the system volume. The service itself reads the
# models from the volume, so it is started from a terminal:
#
#   ./target/release/acemusic service start --models "$PWD/models" --out "$PWD/outputs"
#
# The entry follows the service by itself: it reads the address the service
# announces in ~/.config/acemusic/service.json, so it keeps working when the
# service takes another port.
set -e
cd "$(dirname "$0")"

cp lan-serve.py ~/.local/share/acemusic/lan-serve.py
cp target/release/acemusic ~/.local/share/acemusic/acemusic
chmod 755 ~/.local/share/acemusic/acemusic

launchctl kickstart -k "gui/$(id -u)/com.acemusic.lan"

echo "the LAN entry on 23767 restarted"
