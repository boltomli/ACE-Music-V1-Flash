#!/usr/bin/env python3
"""Integration tests for capability-mcp.py, the gateway's MCP server.

A fake gateway stands in for the running one; the MCP server is started as a
subprocess and spoken to over stdio the way any MCP client does. No models.

    python -m unittest discover -s src/tests -t src
"""

import json
import os
import socket
import subprocess
import sys
import tempfile
import threading
import unittest
import urllib.request
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
SCRIPT = ROOT / "capability-mcp.py"
TOKEN = "mcp-test-token"
JOB = "abcdef0123456789abcdef0123456789"


def free_port():
    with socket.socket() as sock:
        sock.bind(("127.0.0.1", 0))
        return sock.getsockname()[1]


class FakeGateway:
    """The routes capability-mcp.py calls, and nothing else."""

    def __init__(self):
        self.polls = 0
        self.submitted = []
        self.token = TOKEN
        self.server = ThreadingHTTPServer(("127.0.0.1", 0), self.handler_factory())
        self.port = self.server.server_address[1]
        threading.Thread(target=self.server.serve_forever, daemon=True).start()

    def stop(self):
        self.server.shutdown()
        self.server.server_close()

    def handler_factory(self):
        fake = self

        class Handler(BaseHTTPRequestHandler):
            protocol_version = "HTTP/1.1"

            def log_message(self, fmt, *args):
                pass

            def send(self, status, value):
                body = json.dumps(value).encode("utf-8")
                self.send_response(status)
                self.send_header("Content-Type", "application/json")
                self.send_header("Content-Length", str(len(body)))
                self.end_headers()
                self.wfile.write(body)

            def raw(self, status, data):
                self.send_response(status)
                self.send_header("Content-Type", "audio/flac")
                self.send_header("Content-Length", str(len(data)))
                self.end_headers()
                self.wfile.write(data)

            def gate(self):
                header = self.headers.get("Authorization") or ""
                if header != f"Bearer {fake.token}":
                    self.send(401, {"error": "token required"})
                    return False
                return True

            def do_GET(self):
                if not self.gate():
                    return
                path, _, query = self.path.partition("?")
                if path == "/api/capabilities":
                    return self.send(200, {"kinds": {"speech": [], "music": {}},
                                           "billed": False,
                                           "queue": {"queued": 0, "making": 0}})
                if path == f"/api/capabilities/jobs/{JOB}":
                    fake.polls += 1
                    if fake.polls == 1:
                        return self.send(200, {"id": JOB, "status": "making",
                                               "progress": 0.4})
                    return self.send(200, {"id": JOB, "status": "done",
                                           "result": {"files": [{"name": "song.flac"}]}})
                if path == f"/api/capabilities/jobs/{JOB}/events":
                    return self.send(200, {"events": [{"seq": 1, "event": "status",
                                                       "status": "queued"}],
                                           "status": "done"})
                if path == f"/api/capabilities/jobs/{JOB}/file":
                    from urllib.parse import parse_qs
                    name = (parse_qs(query).get("name") or [""])[0]
                    if name != "song.flac":
                        return self.send(400, {"error": f"'{name}' is not one of these"})
                    return self.raw(200, b"MCP-FLAC-BYTES")
                return self.send(404, {"error": "not found"})

            def do_POST(self):
                if not self.gate():
                    return
                path, _, _ = self.path.partition("?")
                length = int(self.headers.get("Content-Length") or 0)
                body = json.loads(self.rfile.read(length) or b"{}")
                if path == "/api/capabilities/jobs":
                    fake.submitted.append(body)
                    return self.send(202, {"id": JOB, "status": "queued"})
                if path == f"/api/capabilities/jobs/{JOB}/cancel":
                    return self.send(409, {"error": "only a queued job can be "
                                                    "cancelled; this one is making"})
                return self.send(404, {"error": "not found"})

        return Handler


class Mcp:
    """One MCP client: the server as a subprocess, newline-delimited JSON-RPC."""

    def __init__(self, url, token=TOKEN):
        env = os.environ.copy()
        env["ACEMUSIC_CAP_URL"] = url
        env["ACEMUSIC_CAP_TOKEN"] = token
        self.proc = subprocess.Popen(
            [sys.executable, str(SCRIPT)], stdin=subprocess.PIPE,
            stdout=subprocess.PIPE, stderr=subprocess.DEVNULL, env=env,
            text=True, encoding="utf-8")
        self.next_id = 0

    def send(self, method, params=None, notify=False):
        self.next_id += 1
        message = {"jsonrpc": "2.0", "method": method}
        if params is not None:
            message["params"] = params
        if not notify:
            message["id"] = self.next_id
        self.proc.stdin.write(json.dumps(message) + "\n")
        self.proc.stdin.flush()
        if notify:
            return None
        wanted = message["id"]
        while True:
            line = self.proc.stdout.readline()
            if not line:
                raise AssertionError("the MCP server ended the session")
            answer = json.loads(line)
            if answer.get("id") == wanted:
                return answer

    def tool(self, name, arguments=None):
        answer = self.send("tools/call", {"name": name, "arguments": arguments or {}})
        return answer["result"]

    def stop(self):
        if self.proc.poll() is None:
            self.proc.terminate()
            self.proc.wait(timeout=10)


class CapabilityMcpTests(unittest.TestCase):
    def setUp(self):
        self.gateway = FakeGateway()
        self.addCleanup(self.gateway.stop)
        self.url = f"http://127.0.0.1:{self.gateway.port}"

    def mcp(self, token=TOKEN):
        client = Mcp(self.url, token)
        self.addCleanup(client.stop)
        return client

    def test_initialize_and_tools(self):
        client = self.mcp()
        answer = client.send("initialize", {"protocolVersion": "2025-06-18"})
        self.assertEqual(answer["result"]["serverInfo"]["name"], "acemusic-capabilities")
        self.assertEqual(answer["result"]["protocolVersion"], "2025-06-18")
        client.send("notifications/initialized", {}, notify=True)
        answer = client.send("tools/list")
        names = [tool["name"] for tool in answer["result"]["tools"]]
        self.assertEqual(names, ["capabilities_catalog", "capability_submit",
                                 "capability_status", "capability_events",
                                 "capability_cancel", "capability_download"])
        submit = next(tool for tool in answer["result"]["tools"]
                      if tool["name"] == "capability_submit")
        self.assertEqual(submit["inputSchema"]["properties"]["kind"]["enum"],
                         ["picture", "video", "speech", "sound", "music"])

    def test_catalog_tool(self):
        client = self.mcp()
        result = client.tool("capabilities_catalog")
        self.assertNotIn("isError", result)
        value = json.loads(result["content"][0]["text"])
        self.assertIn("kinds", value)
        self.assertFalse(value["billed"])

    def test_submit_wait_and_download(self):
        client = self.mcp()
        folder = tempfile.mkdtemp()
        result = client.tool("capability_submit",
                             {"kind": "music", "text": "a song", "seconds": 10})
        value = json.loads(result["content"][0]["text"])
        self.assertEqual(value["status"], "queued")
        self.assertEqual(self.gateway.submitted[-1]["kind"], "music")
        # The fake answers "making" first and "done" after; wait_seconds spans that.
        result = client.tool("capability_status", {"id": JOB, "wait_seconds": 10})
        value = json.loads(result["content"][0]["text"])
        self.assertEqual(value["status"], "done")
        result = client.tool("capability_download", {"id": JOB, "name": "song.flac",
                                                     "dir": folder})
        value = json.loads(result["content"][0]["text"])
        self.assertEqual(Path(value["path"]).read_bytes(), b"MCP-FLAC-BYTES")
        result = client.tool("capability_events", {"id": JOB, "since": 0})
        value = json.loads(result["content"][0]["text"])
        self.assertEqual(value["events"][0]["seq"], 1)

    def test_a_refusal_reaches_the_agent(self):
        client = self.mcp()
        result = client.tool("capability_cancel", {"id": JOB})
        self.assertTrue(result["isError"])
        self.assertIn("making", result["content"][0]["text"])

    def test_an_unknown_name_is_an_error_result(self):
        client = self.mcp()
        result = client.tool("capability_nothing")
        self.assertTrue(result["isError"])

    def test_a_wrong_token_is_an_error_result(self):
        client = self.mcp(token="wrong")
        result = client.tool("capabilities_catalog")
        self.assertTrue(result["isError"])
        self.assertIn("token required", result["content"][0]["text"])

    def test_a_missing_field_is_an_error_result(self):
        client = self.mcp()
        result = client.tool("capability_status", {})
        self.assertTrue(result["isError"])
        self.assertIn("id", result["content"][0]["text"])


if __name__ == "__main__":
    unittest.main()