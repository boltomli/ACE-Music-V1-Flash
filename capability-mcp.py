#!/usr/bin/env python3
"""MCP server for the ACE Music capability gateway.

An outside project connects through any MCP client (Claude, pi, Cursor, ...);
this server turns the gateway's routes into six tools, so an agent can ask for
a picture, a video, speech, a sound or a song and pick the finished file up:

    capabilities_catalog   what can be made here, and what the queue is doing
    capability_submit      order one job; answers at once, the work follows
    capability_status      one job's state, optionally waiting for its end
    capability_events      a job's event log from a cursor
    capability_cancel      take back a job that has not started yet
    capability_download    a finished job's file, saved under a folder

Point it at a running gateway with the environment:

    ACEMUSIC_CAP_URL=http://127.0.0.1:23766   (default)
    ACEMUSIC_CAP_TOKEN=the token the gateway was started with

and register in the client, for example:

    {"mcpServers": {"acemusic-capabilities": {
        "command": "python3",
        "args": ["/path/to/capability-serve/../capability-mcp.py"],
        "env": {"ACEMUSIC_CAP_URL": "http://127.0.0.1:23766",
                "ACEMUSIC_CAP_TOKEN": "your-token"}}}}

The server speaks newline-delimited JSON-RPC on standard input and output,
like every MCP server over stdio; anything it logs goes to standard error.
Python 3.10+ and nothing else: the standard library is the whole program.
"""

import json
import os
import sys
import time
import urllib.error
import urllib.parse
import urllib.request
from pathlib import Path

NAME = "acemusic-capabilities"
VERSION = "1.0.0"
SUPPORTED = ("2025-06-18", "2025-03-26", "2024-11-05")
TERMINAL = ("done", "failed", "cancelled")

TOOLS = [
    {"name": "capabilities_catalog",
     "description": "What this ACE Music gateway can make: the models of every kind "
                    "(picture, video, speech, sound, music), the picture styles, whether "
                    "anything is billed online, and how full the queue is.",
     "inputSchema": {"type": "object", "properties": {}, "required": []}},
    {"name": "capability_submit",
     "description": "Order one production job. It joins a queue that runs strictly one "
                    "job at a time and answers at once with its id; the work follows. "
                    "kind says what to make, text describes it. Some fields belong to "
                    "one kind only: speech takes voice, speed and instruct; sound takes "
                    "seconds and avoid; music takes seconds and lyrics; picture takes "
                    "style; video takes style, seconds, from and last (a file URL or a "
                    "data:image/jpeg;base64 picture). 'paid' is required for anything "
                    "made online and billed; without it the order is refused.",
     "inputSchema": {
         "type": "object",
         "properties": {
             "kind": {"type": "string",
                      "enum": ["picture", "video", "speech", "sound", "music"]},
             "text": {"type": "string", "description": "What to make, described"},
             "model": {"type": "string", "description": "A model id from the catalog"},
             "seconds": {"type": "number", "description": "Length, 0.5 to 600"},
             "lyrics": {"type": "string", "description": "music: words to sing"},
             "style": {"type": "string", "description": "picture/video: a catalog style"},
             "voice": {"type": "string", "description": "speech: a catalog voice"},
             "speed": {"type": "number", "description": "speech: 0.5 to 2"},
             "instruct": {"type": "string", "description": "speech: how to say it"},
             "avoid": {"type": "string", "description": "sound: what must not appear"},
             "from": {"type": "string",
                      "description": "video: first frame, a file URL or data picture"},
             "last": {"type": "string",
                      "description": "video: last frame, same shapes as from"},
             "seed": {"type": "integer", "description": "0 to 2147483647"},
             "callback": {"type": "string",
                          "description": "an http(s) address notified when the job ends"},
             "paid": {"type": "boolean",
                      "description": "true once the user agreed to an online, billed job"},
         },
         "required": ["kind", "text"]}},
    {"name": "capability_status",
     "description": "One job's state: queued, making, done, failed or cancelled, with "
                    "progress while it makes and its files when it is done. With "
                    "wait_seconds the call stays open until the job ends or that many "
                    "seconds pass, which spares a poll loop.",
     "inputSchema": {"type": "object",
                     "properties": {"id": {"type": "string"},
                                    "wait_seconds": {"type": "number"}},
                     "required": ["id"]}},
    {"name": "capability_events",
     "description": "A job's events (status changes, webhook delivery) from a cursor; "
                    "pass the last seq seen to get only what is new.",
     "inputSchema": {"type": "object",
                     "properties": {"id": {"type": "string"},
                                    "since": {"type": "integer"}},
                     "required": ["id"]}},
    {"name": "capability_cancel",
     "description": "Take back a job that has not started yet. A job already being "
                    "made is never interrupted: the call answers that it is making.",
     "inputSchema": {"type": "object", "properties": {"id": {"type": "string"}},
                     "required": ["id"]}},
    {"name": "capability_download",
     "description": "Save one of a finished job's files under a folder of this machine "
                    "and answer with its path. name is one of the job's result files.",
     "inputSchema": {"type": "object",
                     "properties": {"id": {"type": "string"},
                                    "name": {"type": "string"},
                                    "dir": {"type": "string",
                                            "description": "where to save (default: this "
                                                           "process's folder)"}},
                     "required": ["id", "name"]}},
]


class GatewayError(Exception):
    """The gateway said no; the message is for the agent to read."""


def base_url():
    return (os.environ.get("ACEMUSIC_CAP_URL") or "http://127.0.0.1:23766").rstrip("/")


def token():
    return os.environ.get("ACEMUSIC_CAP_TOKEN") or ""


def request(method, path, body=None, timeout=120):
    data = json.dumps(body).encode("utf-8") if body is not None else None
    req = urllib.request.Request(base_url() + path, data=data, method=method)
    given = token()
    if given:
        req.add_header("Authorization", f"Bearer {given}")
    if data is not None:
        req.add_header("Content-Type", "application/json")
    try:
        with urllib.request.urlopen(req, timeout=timeout) as reply:
            return reply.read()
    except urllib.error.HTTPError as error:
        try:
            message = json.loads(error.read()).get("error")
        except Exception:
            message = None
        raise GatewayError(message or f"the gateway answered {error.code}") from None
    except OSError as error:
        raise GatewayError(f"the gateway at {base_url()} could not be reached: "
                           f"{getattr(error, 'reason', error)}") from None


def call(method, path, body=None, timeout=120):
    return json.loads(request(method, path, body, timeout) or b"{}")


# -- the tools ------------------------------------------------------------------


def tool_catalog(_):
    return call("GET", "/api/capabilities")


def tool_submit(args):
    body = {name: value for name, value in args.items() if value is not None}
    if body.get("kind") not in {"picture", "video", "speech", "sound", "music"}:
        raise GatewayError("kind is picture, video, speech, sound or music")
    if not (body.get("text") or "").strip():
        raise GatewayError("text says what is to be made")
    return call("POST", "/api/capabilities/jobs", body)


def tool_status(args):
    job_id = args["id"]
    end = time.monotonic() + float(args.get("wait_seconds") or 0)
    while True:
        value = call("GET", f"/api/capabilities/jobs/{job_id}")
        if value.get("status") in TERMINAL or time.monotonic() >= end:
            return value
        time.sleep(0.5)


def tool_events(args):
    since = int(args.get("since") or 0)
    return call("GET", f"/api/capabilities/jobs/{args['id']}/events?since={since}")


def tool_cancel(args):
    return call("POST", f"/api/capabilities/jobs/{args['id']}/cancel", {})


def tool_download(args):
    raw = request("GET", f"/api/capabilities/jobs/{args['id']}/file?"
                         + urllib.parse.urlencode({"name": args["name"]}), timeout=600)
    folder = Path(args.get("dir") or os.environ.get("ACEMUSIC_CAP_DOWNLOAD_DIR") or ".")
    folder.mkdir(parents=True, exist_ok=True)
    target = folder / Path(args["name"]).name  # never a path of its own
    target.write_bytes(raw)
    return {"path": str(target.resolve()), "bytes": len(raw)}


HANDLERS = {"capabilities_catalog": tool_catalog, "capability_submit": tool_submit,
            "capability_status": tool_status, "capability_events": tool_events,
            "capability_cancel": tool_cancel, "capability_download": tool_download}


# -- the JSON-RPC side -------------------------------------------------------------


def log(text):
    print(text, file=sys.stderr, flush=True)


def reply(message_id, result):
    sys.stdout.write(json.dumps({"jsonrpc": "2.0", "id": message_id, "result": result})
                     + "\n")
    sys.stdout.flush()


def fail(message_id, code, text):
    sys.stdout.write(json.dumps({"jsonrpc": "2.0", "id": message_id,
                                 "error": {"code": code, "message": text}}) + "\n")
    sys.stdout.flush()


def tool_error(text):
    return {"content": [{"type": "text", "text": text}], "isError": True}


def handle(message):
    method = message.get("method")
    message_id = message.get("id")
    params = message.get("params") or {}
    if method == "initialize":
        asked = params.get("protocolVersion")
        version = asked if asked in SUPPORTED else SUPPORTED[-1]
        return reply(message_id, {"protocolVersion": version,
                                  "capabilities": {"tools": {}},
                                  "serverInfo": {"name": NAME, "version": VERSION}})
    if method == "notifications/initialized" or method is None and message_id is None:
        return None
    if method == "ping":
        return reply(message_id, {})
    if method == "tools/list":
        return reply(message_id, {"tools": TOOLS})
    if method == "tools/call":
        name = params.get("name")
        handler = HANDLERS.get(name)
        if handler is None:
            return reply(message_id, tool_error(f"no tool {name}"))
        try:
            value = handler(params.get("arguments") or {})
        except GatewayError as error:
            return reply(message_id, tool_error(str(error)))
        except KeyError as error:
            return reply(message_id, tool_error(f"missing '{error}'"))
        return reply(message_id, {"content": [
            {"type": "text", "text": json.dumps(value, ensure_ascii=False)}]})
    if message_id is not None:
        return fail(message_id, -32601, f"unknown method {method}")
    return None


def main():
    log(f"{NAME} {VERSION}; gateway at {base_url()}"
        + ("" if token() else "; no token set"))
    for line in sys.stdin:
        line = line.strip()
        if not line:
            continue
        try:
            message = json.loads(line)
        except json.JSONDecodeError:
            fail(None, -32700, "the line is not JSON")
            continue
        try:
            handle(message)
        except (BrokenPipeError, ConnectionResetError):
            return 0
        except Exception as error:  # one bad message must not end the session
            log(f"{error.__class__.__name__}: {error}")
            if message.get("id") is not None:
                fail(message["id"], -32603, str(error))
    return 0


if __name__ == "__main__":
    sys.exit(main())