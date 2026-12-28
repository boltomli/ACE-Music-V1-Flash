#!/usr/bin/env python3
"""LAN entry for the local ACE Music service.

The service itself listens on 127.0.0.1 only, and the project's own answer for another
machine is to forward the port yourself (docs/API.md). This does that, and asks for a
password first, so the whole page works from another machine -- upload, library,
prompts, settings -- without leaving the service open to every device on the network.

The password lives in the file named by --password (default ~/.config/acemusic/lan-pass);
a random one is written there on first run. The cookie is derived from it, so it
survives a restart of this program.

    python3 lan-serve.py --listen auto:23767 --upstream 127.0.0.1:23765 \
        --tls-cert lan-cert.pem --tls-key lan-key.pem

Why TLS is not optional: the page plays its audio through an AudioWorklet, and the
browser only offers AudioWorklet in a secure context. A plain http://192.168.x.x page
is not one, so the player dies with "Cannot read properties of undefined" and the
page stays silent. https:// is a secure context, so the same page works.

The certificate is self-signed, so the browser asks once whether to trust it. The
certificate can also be fetched over plain http from the --plain-listen port
(/acemusic-lan.crt) and installed as a trusted root, which removes the question.

Each connection is served by one thread that does everything with it. A TLS socket
must not be used by two threads at once: the handshake, the reads and the writes all
belong to the same thread, and the two directions are told apart with select().

Note for launchd: a daemon cannot read files on a removable (exFAT) volume on macOS,
so the copy launchd runs lives on the system volume. This file is the source.
"""

import argparse
import hashlib
import hmac
import json
import os
import select
import socket
import ssl
import sys
import threading
import urllib.parse

CERT_ROUTE = "/acemusic-lan.crt"

LOGIN_PAGE = """<!doctype html>
<html lang="zh-CN"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>ACE Music · 局域网入口</title>
<style>
body{background:#14161a;color:#e8eaed;font:15px/1.6 -apple-system,BlinkMacSystemFont,"PingFang SC",sans-serif;
display:flex;min-height:100vh;align-items:center;justify-content:center;margin:0}
form{background:#1d2026;border:1px solid #2c313a;border-radius:14px;padding:32px 28px;width:320px}
h1{font-size:18px;margin:0 0 6px}
p{color:#9aa0a6;margin:0 0 18px;font-size:13px}
input{width:100%;box-sizing:border-box;padding:10px 12px;border-radius:8px;border:1px solid #343a44;
background:#111317;color:#e8eaed;font-size:14px}
button{width:100%;margin-top:14px;padding:10px 12px;border:0;border-radius:8px;background:#4c8dff;color:#fff;
font-size:14px;font-weight:600;cursor:pointer}
.err{color:#ff8a80;font-size:13px;margin-top:12px}
</style></head><body>
<form method="post" action="/login">
<h1>ACE Music</h1><p>局域网入口，请输入本机密码。</p>
<input type="password" name="password" placeholder="密码" autofocus>
<button type="submit">进入</button>
{error}
</form></body></html>
"""


def log(message: str) -> None:
    print(message, flush=True)


def read_or_create_password(path: str) -> str:
    """The password from the file, written with a random value the first time."""
    if os.path.exists(path):
        with open(path, "r", encoding="utf-8") as handle:
            value = handle.read().strip()
        if value:
            return value
    value = os.urandom(12).hex()
    os.makedirs(os.path.dirname(path), exist_ok=True)
    with open(os.path.join(os.path.dirname(path), ".keep"), "w", encoding="utf-8"):
        pass
    descriptor = os.open(path, os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600)
    with os.fdopen(descriptor, "w", encoding="utf-8") as handle:
        handle.write(value + "\n")
    log(f"password file {path} created; the password is {value}")
    return value


def token_for(password: str) -> str:
    return hashlib.sha256(("acemusic-lan:" + password).encode("utf-8")).hexdigest()[:32]


def read_head(sock: socket.socket) -> tuple:
    """The request head and whatever came after it in the same read."""
    data = b""
    while b"\r\n\r\n" not in data:
        chunk = sock.recv(65536)
        if not chunk:
            return b"", b""
        data += chunk
        if len(data) > 1024 * 1024:
            return b"", b""
    head, _, rest = data.partition(b"\r\n\r\n")
    return head, rest


def head_fields(head: bytes) -> dict:
    fields = {}
    for line in head.split(b"\r\n")[1:]:
        name, _, value = line.partition(b":")
        if value:
            fields[name.decode("latin-1").strip().lower()] = value.decode("latin-1").strip()
    return fields


def with_connection_close(head: bytes) -> bytes:
    """The head with `Connection: close`, so the peer ends the connection when it is done.

    A browser keeps an idle keep-alive connection open, and it allows only a few per
    host. Relaying keep-alive would spend those slots on connections the browser never
    closes, and the page's audio requests would queue behind them.
    """
    lines = head.split(b"\r\n")
    kept = [lines[0]] + [
        line for line in lines[1:] if not line.lower().startswith(b"connection:")
    ]
    kept.append(b"Connection: close")
    return b"\r\n".join(kept)


def rewrite_request_head(head: bytes, upstream_host: str, upstream_port: int) -> bytes:
    """The request head as the service should see it.

    The service takes only loopback names in `Host`, so a reverse proxy has to say
    it is the loopback address it talks to. A request that changes something also
    needs an `Origin` that matches that name. (The service can be told to accept
    other names with ACEMUSIC_ALLOWED_HOSTS; naming the loopback address here
    works whoever started the service.)
    """
    authority = f"{upstream_host}:{upstream_port}"
    lines = head.split(b"\r\n")
    kept = [lines[0]]
    for line in lines[1:]:
        name = line.split(b":", 1)[0].strip().lower()
        if name == b"connection":
            continue
        if name == b"host":
            kept.append(f"Host: {authority}".encode("latin-1"))
            continue
        if name == b"origin":
            kept.append(f"Origin: http://{authority}".encode("latin-1"))
            continue
        kept.append(line)
    kept.append(b"Connection: close")
    return b"\r\n".join(kept)


def reply(sock: socket.socket, status: str, body: bytes, content_type: str, extra: str = "") -> None:
    head = (
        f"HTTP/1.1 {status}\r\n"
        f"Content-Type: {content_type}\r\n"
        f"Content-Length: {len(body)}\r\n"
        f"Cache-Control: no-store\r\n"
        f"Connection: close\r\n"
        f"{extra}\r\n"
    ).encode("latin-1")
    sock.sendall(head + body)


def close_socket(sock: socket.socket) -> None:
    """Close a connection, saying goodbye in TLS when that is what it is.

    A TLS connection that ends without a close_notify is read by the browser as a
    broken stream, so the goodbye is sent first.
    """
    if isinstance(sock, ssl.SSLSocket):
        try:
            sock.settimeout(5)
            sock.unwrap()
        except (OSError, ssl.SSLError, ValueError):
            pass
    try:
        sock.close()
    except OSError:
        pass


def login_page(sock: socket.socket, token: str, error: str = "") -> None:
    body = LOGIN_PAGE.replace("{error}", f'<p class="err">{error}</p>' if error else "").encode("utf-8")
    reply(sock, "200 OK", body, "text/html; charset=utf-8", f"Set-Cookie: acemusic_lan={token}; Path=/; HttpOnly; SameSite=Lax\r\n")


class ChunkedBody:
    """How much of a chunked request body is still to come."""

    def __init__(self) -> None:
        self.state = "size"
        self.buffer = b""
        self.remaining = 0

    def feed(self, data: bytes) -> None:
        self.buffer += data
        while True:
            if self.state == "size":
                index = self.buffer.find(b"\r\n")
                if index < 0:
                    return
                line = self.buffer[:index]
                self.buffer = self.buffer[index + 2:]
                try:
                    size = int(line.split(b";")[0].strip() or b"0", 16)
                except ValueError:
                    size = 0
                if size == 0:
                    self.state = "trailer"
                else:
                    self.remaining = size
                    self.state = "data"
            elif self.state == "data":
                if len(self.buffer) < self.remaining:
                    return
                self.buffer = self.buffer[self.remaining:]
                self.remaining = 0
                self.state = "crlf"
            elif self.state == "crlf":
                if len(self.buffer) < 2:
                    return
                self.buffer = self.buffer[2:]
                self.state = "size"
            elif self.state == "trailer":
                index = self.buffer.find(b"\r\n")
                if index < 0:
                    return
                line = self.buffer[:index]
                self.buffer = self.buffer[index + 2:]
                if not line:
                    self.state = "done"
                    return

    def done(self) -> bool:
        return self.state == "done"


def send_request(client: socket.socket, upstream: socket.socket, head: bytes, rest: bytes) -> bool:
    """The request, head and body, to the service. True when the body is done."""
    fields = head_fields(head)
    length = fields.get("content-length", "")
    chunked = "chunked" in fields.get("transfer-encoding", "").lower()
    upstream.sendall(head + b"\r\n\r\n" + rest)

    if not length and not chunked:
        return True
    wanted = int(length) if length else 0
    sent = len(rest)
    if length and sent >= wanted:
        return True
    tracker = ChunkedBody() if chunked else None
    if tracker is not None:
        tracker.feed(rest)
        if tracker.done():
            return True

    while True:
        # A TLS socket can hold decrypted bytes that select() knows nothing about.
        if getattr(client, "pending", lambda: 0)():
            ready = [client]
        else:
            ready, _, _ = select.select([client], [], [], 60)
            if not ready:
                return False
        data = client.recv(65536)
        if not data:
            return False
        upstream.sendall(data)
        if tracker is not None:
            tracker.feed(data)
            if tracker.done():
                return True
        sent += len(data)
        if length and sent >= wanted:
            return True


def send_response(client: socket.socket, upstream: socket.socket) -> None:
    """The answer of the service, back to the browser."""
    upstream.settimeout(120)
    response_head, response_rest = read_head(upstream)
    if not response_head:
        return
    # A "100 Continue" is not the answer; the answer follows it.
    while response_head.split(b"\r\n")[0].split(b" ")[1:2] == [b"100"]:
        response_head, response_rest = read_head(upstream)
        if not response_head:
            return
    client.sendall(with_connection_close(response_head) + b"\r\n\r\n" + response_rest)

    fields = head_fields(response_head)
    length = fields.get("content-length", "")
    wanted = int(length) if length else 0
    sent = len(response_rest)
    upstream.settimeout(None)
    while True:
        if wanted and sent >= wanted:
            return
        data = upstream.recv(65536)
        if not data:
            return
        client.sendall(data)
        sent += len(data)


def handle(client: socket.socket, upstream_host: str, upstream_port: int, token: str, password: str) -> None:
    try:
        client.settimeout(60)
        head, rest = read_head(client)
        if not head:
            close_socket(client)
            return
        fields = head_fields(head)
        first_line = head.split(b"\r\n")[0].decode("latin-1", "replace")
        request = first_line.split()
        method = request[0] if request else ""
        path = request[1] if len(request) > 1 else "/"
        cookie = fields.get("cookie", "")
        signed = any(part.strip() == f"acemusic_lan={token}" for part in cookie.split(";"))

        if path.split("?", 1)[0] == "/login":
            body = rest
            length = int(fields.get("content-length", "0") or 0)
            while len(body) < length:
                chunk = client.recv(65536)
                if not chunk:
                    break
                body += chunk
            form = urllib.parse.parse_qs(body.decode("latin-1", "replace"))
            given = (form.get("password") or [""])[0]
            if hmac.compare_digest(given, password):
                reply(client, "303 See Other", b"", "text/html; charset=utf-8",
                      f"Set-Cookie: acemusic_lan={token}; Path=/; HttpOnly; SameSite=Lax\r\nLocation: /\r\n")
            else:
                login_page(client, token, "密码不正确")
            close_socket(client)
            return

        route = path.split("?", 1)[0]
        if not signed and route.startswith("/api/"):
            reply(client, "401 Unauthorized", b'{"error":"login required"}', "application/json; charset=utf-8")
            close_socket(client)
            return
        if not signed and method == "GET" and route in ("/", "/index.html"):
            login_page(client, token)
            close_socket(client)
            return
        # The page's own files -- the player, the worklet, the styles -- hold no user
        # data, and a browser does not always send cookies for a module script, so they
        # are served without a password.
        forward(client, upstream_host, upstream_port, head, rest)
    except OSError:
        close_socket(client)


def forward(client: socket.socket, upstream_host: str, upstream_port: int, head: bytes, rest: bytes) -> None:
    """The request to the service, and its answer back, byte for byte."""
    try:
        upstream = socket.create_connection((upstream_host, upstream_port), timeout=10)
    except OSError as error:
        reply(client, "502 Bad Gateway", str(error).encode("utf-8"), "text/plain; charset=utf-8")
        close_socket(client)
        return
    upstream.settimeout(None)
    client.settimeout(None)
    try:
        send_request(client, upstream, rewrite_request_head(head, upstream_host, upstream_port), rest)
        send_response(client, upstream)
    except OSError:
        pass
    close_socket(client)
    close_socket(upstream)


def serve(client: socket.socket, context, upstream_host: str, upstream_port: int,
         token: str, password: str) -> None:
    """One connection: the TLS handshake first, then the request itself.

    The handshake belongs here and not in the accept loop. A browser opens spare
    connections to a host and leaves them waiting; if the server shook hands with
    them in the accept loop, one of those would hold up every later connection.
    """
    try:
        client.settimeout(15)
        if context is not None:
            client = context.wrap_socket(client, server_side=True)
        host, port = service_address(upstream_host, upstream_port)
        handle(client, host, port, token, password)
    except ssl.SSLError as error:
        log(f"tls handshake failed: {error}")
        close_socket(client)
    except OSError as error:
        log(f"connection failed: {error}")
        close_socket(client)


def lan_address() -> str:
    """The address this machine uses to reach the network, without sending anything."""
    probe = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
    try:
        probe.connect(("192.0.2.1", 80))
        return probe.getsockname()[0]
    except OSError:
        return "127.0.0.1"
    finally:
        probe.close()


def service_address(default_host: str, default_port: int) -> tuple:
    """The address of the running service, as it announces it.

    The service writes the address it took to service.json, and it takes the next free
    port when another program holds the first one. Following that file keeps the entry
    working when the service moves.
    """
    path = os.path.expanduser("~/.config/acemusic/service.json")
    try:
        with open(path, "r", encoding="utf-8") as handle:
            state = json.load(handle)
        port = int(state.get("port", 0))
        if port:
            return "127.0.0.1", port
    except (OSError, ValueError, TypeError):
        pass
    return default_host, default_port


def tls_context(cert_path: str, key_path: str):
    context = ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER)
    context.load_cert_chain(cert_path, key_path)
    return context


def handle_plain(client: socket.socket, https_host: str, https_port: int, cert_path: str) -> None:
    """The plain port: send every page to the secure one, and hand out the certificate."""
    try:
        client.settimeout(30)
        head, _ = read_head(client)
        if not head:
            return
        first_line = head.split(b"\r\n")[0].decode("latin-1", "replace")
        request = first_line.split()
        path = request[1] if len(request) > 1 else "/"
        route = path.split("?", 1)[0]
        if route == CERT_ROUTE and cert_path and os.path.exists(cert_path):
            with open(cert_path, "rb") as handle:
                body = handle.read()
            reply(client, "200 OK", body, "application/x-x509-ca-cert")
        else:
            target = f"https://{https_host}:{https_port}{path}"
            reply(client, "301 Moved Permanently", b"", "text/html; charset=utf-8", f"Location: {target}\r\n")
    except OSError:
        pass
    finally:
        client.close()


def run_plain_redirect(host: str, port: int, https_host: str, https_port: int, cert_path: str) -> None:
    server = socket.socket(socket.AF_INET, socket.SOCK_STREAM)
    server.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
    server.bind((host, port))
    server.listen(16)
    log(f"plain {host}:{port} -> https://{https_host}:{https_port}{CERT_ROUTE} serves the certificate")
    while True:
        try:
            client, _ = server.accept()
        except OSError as error:
            log(f"accept failed: {error}")
            continue
        threading.Thread(target=handle_plain, args=(client, https_host, https_port, cert_path),
                         daemon=True).start()


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--listen", default="auto:23767", help="LAN address:port, or auto:port")
    parser.add_argument("--upstream", default="127.0.0.1:23765", help="loopback address:port")
    parser.add_argument("--password", default=os.path.expanduser("~/.config/acemusic/lan-pass"),
                        help="file holding the password")
    parser.add_argument("--tls-cert", default="", help="certificate for the secure entry")
    parser.add_argument("--tls-key", default="", help="key for the secure entry")
    parser.add_argument("--plain-listen", default="", help="address:port that redirects to the secure entry")
    parser.add_argument("--cert-path", default="", help="certificate handed out by the plain port")
    arguments = parser.parse_args()

    listen_host, listen_port = arguments.listen.rsplit(":", 1)
    upstream_host, upstream_port = arguments.upstream.rsplit(":", 1)
    listen_port = int(listen_port)
    upstream_port = int(upstream_port)
    if listen_host == "auto":
        listen_host = lan_address()
        log(f"LAN address: {listen_host}")

    password = read_or_create_password(arguments.password)
    token = token_for(password)

    context = None
    if arguments.tls_cert and arguments.tls_key:
        context = tls_context(arguments.tls_cert, arguments.tls_key)

    server = socket.socket(socket.AF_INET, socket.SOCK_STREAM)
    server.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
    server.bind((listen_host, listen_port))
    server.listen(64)
    if context is not None:
        log(f"LAN {listen_host}:{listen_port} (https) -> {upstream_host}:{upstream_port}")
    else:
        log(f"LAN {listen_host}:{listen_port} (http) -> {upstream_host}:{upstream_port}")

    if arguments.plain_listen:
        plain_host, plain_port = arguments.plain_listen.rsplit(":", 1)
        if plain_host == "auto":
            plain_host = listen_host
        threading.Thread(target=run_plain_redirect,
                         args=(plain_host, int(plain_port), listen_host, listen_port, arguments.cert_path),
                         daemon=True).start()

    while True:
        try:
            client, _ = server.accept()
        except OSError as error:
            log(f"accept failed: {error}")
            continue
        threading.Thread(target=serve,
                         args=(client, context, upstream_host, upstream_port, token, password),
                         daemon=True).start()


if __name__ == "__main__":
    main()
