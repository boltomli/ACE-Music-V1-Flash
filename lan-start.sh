#!/bin/bash
# Start ACE Music for this machine and for the network.
#
# Two things run: the service, which holds the models and serves the page on
# the loopback address, and the network entry in front of it, which asks for a
# password and speaks https so the browser lets the page stream its audio.
#
# The entry runs in the foreground: stop it with Ctrl-C, or run lan-stop.sh.
# The service keeps the models in memory after the entry stops; stop it with
# lan-stop.sh, or "acemusic service stop".
set -e
cd "$(dirname "$0")"

CONFIG="$HOME/.local/share/acemusic"
mkdir -p "$CONFIG"

# The certificate for the network entry. A self-signed one: the browser asks
# once whether to trust it, and the plain port beside it hands the file out so
# a device can install it as a trusted root.
if [ ! -f "$CONFIG/lan-cert.pem" ]; then
  HOST_IP=$(ipconfig getifaddr en0 2>/dev/null || ipconfig getifaddr en1 2>/dev/null || echo 127.0.0.1)
  HOST_NAME=$(hostname -s)
  cat > "$CONFIG/lan-openssl.cnf" <<EOF
[req]
distinguished_name = dn
x509_extensions = v3
prompt = no
[dn]
CN = ACE Music LAN
[v3]
subjectAltName = @alt
basicConstraints = CA:FALSE
keyUsage = digitalSignature,keyEncipherment
extendedKeyUsage = serverAuth
[alt]
IP.1 = $HOST_IP
DNS.1 = localhost
DNS.2 = $HOST_NAME.local
EOF
  openssl req -x509 -newkey rsa:2048 -sha256 -days 825 -nodes \
    -keyout "$CONFIG/lan-key.pem" -out "$CONFIG/lan-cert.pem" \
    -config "$CONFIG/lan-openssl.cnf" 2>/dev/null
  chmod 600 "$CONFIG/lan-key.pem"
  rm -f "$CONFIG/lan-openssl.cnf"
  echo "a new certificate was made for $HOST_IP"
fi

echo "starting the service (this takes about a minute and a half)..."
./target/release/acemusic service start --models "$PWD/models" --out "$PWD/outputs"

HOST_IP=$(ipconfig getifaddr en0 2>/dev/null || ipconfig getifaddr en1 2>/dev/null || echo 127.0.0.1)
echo
echo "  on this machine   http://127.0.0.1:23765/"
echo "  on the network    https://$HOST_IP:23767/   (the password is in $CONFIG/lan-pass)"
echo "  the certificate   http://$HOST_IP:23768/acemusic-lan.crt"
echo

exec /usr/bin/python3 lan-serve.py \
  --listen auto:23767 \
  --upstream 127.0.0.1:23765 \
  --tls-cert "$CONFIG/lan-cert.pem" \
  --tls-key "$CONFIG/lan-key.pem" \
  --plain-listen auto:23768 \
  --cert-path "$CONFIG/lan-cert.pem"
