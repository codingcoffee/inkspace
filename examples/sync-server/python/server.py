#!/usr/bin/env python3
"""A small inkspace sync server: Python 3.11+, standard library only.

    python3 examples/sync-server/python/server.py

Serves ws://localhost:8790/sync/<docId> and stores each board as DATA_DIR/<docId>.log,
a list of Yjs updates, each a 4-byte big-endian length followed by the update bytes.
It never decodes the updates. The wire protocol is in docs/sync-protocol.md, and the
exact behaviour in examples/sync-server/README.md.

Environment: PORT (default 8790), DATA_DIR (default ./data), WRITE_TOKEN, READ_TOKEN.
"""

from __future__ import annotations

import asyncio
import base64
import hashlib
import json
import os
import re
import signal
import struct
from pathlib import Path
from typing import Literal
from urllib.parse import parse_qs, unquote, urlsplit

PORT = int(os.environ.get("PORT", "8790"))
DATA_DIR = Path(os.environ.get("DATA_DIR", "./data"))
WRITE_TOKEN = os.environ.get("WRITE_TOKEN", "")
READ_TOKEN = os.environ.get("READ_TOKEN", "")

MAX_MESSAGE = 16 * 1024 * 1024  # larger messages are refused with close code 1009
DOC_ID = re.compile(r"[A-Za-z0-9_-]{1,64}")  # keeps ids from reaching files outside DATA_DIR

Access = Literal["write", "read"]


# Access --------------------------------------------------------------------------------


def authorize(doc_id: str, token: str | None) -> Access | None:
    """Decide what this connection may do: "write", "read", or None to refuse.

    Replace this with your app's session check (look the token up, check the user's
    rights on doc_id). With neither WRITE_TOKEN nor READ_TOKEN set, everyone may write,
    which is fine on your own machine.
    """
    if not WRITE_TOKEN and not READ_TOKEN:
        return "write"
    if token and WRITE_TOKEN and token == WRITE_TOKEN:
        return "write"
    if token and READ_TOKEN and token == READ_TOKEN:
        return "read"
    return None


# Storage -------------------------------------------------------------------------------
# These functions block, so they run in a thread (asyncio.to_thread): one board's disk
# write doesn't stall the others. Each board's lock keeps its own writes in order.


def log_path(doc_id: str) -> Path:
    return DATA_DIR / f"{doc_id}.log"


def load_records(path: Path) -> list[bytes]:
    """Read every record. A record cut short by a crash is dropped and truncated away,
    so later appends don't land after garbage."""
    try:
        data = path.read_bytes()
    except FileNotFoundError:
        return []
    records: list[bytes] = []
    pos = 0
    while pos + 4 <= len(data):
        (length,) = struct.unpack_from(">I", data, pos)
        if pos + 4 + length > len(data):
            break
        records.append(data[pos + 4 : pos + 4 + length])
        pos += 4 + length
    if pos != len(data):
        with open(path, "r+b") as f:
            f.truncate(pos)
            f.flush()
            os.fsync(f.fileno())
    return records


def append_record(path: Path, update: bytes) -> None:
    """Append one record and make sure it is on disk before we acknowledge it."""
    with open(path, "ab") as f:
        f.write(struct.pack(">I", len(update)) + update)
        f.flush()
        os.fsync(f.fileno())


def rewrite_records(path: Path, records: list[bytes]) -> None:
    """Replace the whole log atomically: a crash leaves either the old file or the new one."""
    tmp = path.with_name(path.name + ".tmp")
    with open(tmp, "wb") as f:
        for record in records:
            f.write(struct.pack(">I", len(record)) + record)
        f.flush()
        os.fsync(f.fileno())
    os.replace(tmp, path)
    dir_fd = os.open(path.parent, os.O_RDONLY)  # make the rename itself durable
    try:
        os.fsync(dir_fd)
    finally:
        os.close(dir_fd)


# Protocol ------------------------------------------------------------------------------
# Messages use lib0's encoding: unsigned LEB128 varuints, and byte strings and UTF-8
# strings prefixed with their varuint length.

MSG_SYNC, MSG_AWARENESS, MSG_AUTH, MSG_QUERY_AWARENESS, MSG_SESSION, MSG_SAVED = range(6)
SYNC_STEP1, SYNC_STEP2, SYNC_UPDATE = range(3)

EMPTY_STEP2 = bytes([MSG_SYNC, SYNC_STEP2, 2, 0, 0])  # step 2 with an empty update
EMPTY_STEP1 = bytes([MSG_SYNC, SYNC_STEP1, 1, 0])  # step 1 with an empty state vector


def varuint(n: int) -> bytes:
    out = bytearray()
    while n > 0x7F:
        out.append((n & 0x7F) | 0x80)
        n >>= 7
    out.append(n)
    return bytes(out)


def var_bytes(b: bytes) -> bytes:
    return varuint(len(b)) + b


def var_string(s: str) -> bytes:
    return var_bytes(s.encode())


class Decoder:
    """Reads lib0-encoded values from a message. Raises ValueError when it runs out."""

    def __init__(self, data: bytes) -> None:
        self.data = data
        self.pos = 0

    def varuint(self) -> int:
        n, shift = 0, 0
        while True:
            if self.pos >= len(self.data):
                raise ValueError("truncated varuint")
            byte = self.data[self.pos]
            self.pos += 1
            n |= (byte & 0x7F) << shift
            if byte < 0x80:
                return n
            shift += 7

    def var_bytes(self) -> bytes:
        length = self.varuint()
        if self.pos + length > len(self.data):
            raise ValueError("truncated bytes")
        b = self.data[self.pos : self.pos + length]
        self.pos += length
        return b

    def var_string(self) -> str:
        return self.var_bytes().decode()


class Board:
    """The connections and stored updates of one board, loaded while anyone is on it."""

    def __init__(self, doc_id: str) -> None:
        self.doc_id = doc_id
        self.path = log_path(doc_id)
        self.connections: set[Connection] = set()
        self.lock = asyncio.Lock()  # one message at a time, so storage order = relay order
        self.records: list[bytes] | None = None  # loaded on first use
        self.compactions = 0  # marks taken before the latest compaction are stale

    async def load(self) -> list[bytes]:
        if self.records is None:
            self.records = await asyncio.to_thread(load_records, self.path)
        return self.records

    def broadcast(self, message: bytes, sender: Connection) -> None:
        for conn in self.connections:
            if conn is not sender:
                conn.send(message)


boards: dict[str, Board] = {}


class Connection:
    """One client on one board."""

    def __init__(self, ws: WebSocket, board: Board, access: Access) -> None:
        self.ws = ws
        self.board = board
        self.can_write = access == "write"
        self.answered_step1 = False
        # Where the log ended when we asked this client for everything, and which
        # compaction that position belongs to. None once used, or for readers.
        self.mark: tuple[int, int] | None = None
        self.frames = 0  # step 2 and update frames received, for "saved"
        self.awareness_clocks: dict[int, int] = {}  # client id -> latest clock seen

    def send(self, message: bytes) -> None:
        self.ws.send_binary(message)

    async def handle(self, message: bytes) -> None:
        d = Decoder(message)
        kind = d.varuint()
        if kind == MSG_SYNC:
            await self.handle_sync(d)
        elif kind == MSG_AWARENESS:
            self.board.broadcast(message, self)
            self.remember_awareness(d.var_bytes())
        elif kind == MSG_QUERY_AWARENESS:
            # The others answer with their presence, which is relayed back as awareness.
            self.board.broadcast(message, self)
        # Unknown message types are ignored.

    async def handle_sync(self, d: Decoder) -> None:
        board = self.board
        sync_type = d.varuint()
        payload = d.var_bytes()
        if sync_type == SYNC_STEP1:
            # We don't run Yjs, so we can't compute a diff from the client's state vector.
            # The first time, send everything; later step 1s (the 30 s heartbeat) get an
            # empty step 2 so the client still counts as synced.
            if not self.answered_step1:
                self.answered_step1 = True
                records = await board.load()
                for update in records:
                    self.send(bytes([MSG_SYNC, SYNC_UPDATE]) + var_bytes(update))
                self.send(EMPTY_STEP2)
                if self.can_write:
                    self.send(EMPTY_STEP1)
                    self.mark = (len(records), board.compactions)
            else:
                self.send(EMPTY_STEP2)
            return

        if sync_type not in (SYNC_STEP2, SYNC_UPDATE):
            return
        self.frames += 1
        if self.can_write:
            records = await board.load()
            mark, self.mark = self.mark, None
            if sync_type == SYNC_STEP2 and mark is not None and mark[1] == board.compactions:
                # This step 2 answers our "send me everything", so it holds every update
                # we sent before asking. One snapshot replaces them all.
                compacted = [payload] + records[mark[0] :]
                await asyncio.to_thread(rewrite_records, board.path, compacted)
                board.records = compacted
                board.compactions += 1
            else:
                await asyncio.to_thread(append_record, board.path, payload)
                records.append(payload)
            board.broadcast(bytes([MSG_SYNC, SYNC_UPDATE]) + var_bytes(payload), self)
        # Readers' edits are dropped, but still acknowledged so their "saved" settles.
        self.send(bytes([MSG_SAVED]) + varuint(self.frames))

    def remember_awareness(self, update: bytes) -> None:
        """Note each client id's latest clock, so we can announce its removal on close."""
        try:
            d = Decoder(update)
            for _ in range(d.varuint()):
                client_id, clock = d.varuint(), d.varuint()
                d.var_string()  # the JSON state, which we don't need
                if clock >= self.awareness_clocks.get(client_id, -1):
                    self.awareness_clocks[client_id] = clock
        except (ValueError, UnicodeDecodeError):
            pass  # still relayed; we just can't track it

    def removal_message(self) -> bytes | None:
        """An awareness update saying all of this connection's clients have left."""
        if not self.awareness_clocks:
            return None
        body = varuint(len(self.awareness_clocks))
        for client_id, clock in self.awareness_clocks.items():
            body += varuint(client_id) + varuint(clock + 1) + var_string("null")
        return bytes([MSG_AWARENESS]) + var_bytes(body)


async def serve_board(ws: WebSocket, doc_id: str, token: str | None) -> None:
    access = authorize(doc_id, token)
    if access is None:
        ws.send_binary(bytes([MSG_AUTH, 0]) + var_string("access denied"))
        await ws.close(4403, "access denied")
        return

    board = boards.get(doc_id) or boards.setdefault(doc_id, Board(doc_id))
    conn = Connection(ws, board, access)
    board.connections.add(conn)
    session = {"docId": doc_id, "readOnly": not conn.can_write, "canComment": conn.can_write}
    conn.send(bytes([MSG_SESSION]) + var_string(json.dumps(session)))
    try:
        while (message := await ws.receive()) is not None:
            async with board.lock:
                try:
                    await conn.handle(message)
                except (ValueError, UnicodeDecodeError):
                    pass  # a malformed message; ignore it
            await ws.drain()
    finally:
        async with board.lock:
            board.connections.discard(conn)
            if removal := conn.removal_message():
                board.broadcast(removal, conn)
            if not board.connections and boards.get(doc_id) is board:
                del boards[doc_id]  # free the records; the log stays on disk


# WebSocket (RFC 6455) ------------------------------------------------------------------

WS_GUID = "258EAFA5-E914-47DA-95CA-C5AB0DC85B11"
OP_CONTINUATION, OP_TEXT, OP_BINARY, OP_CLOSE, OP_PING, OP_PONG = 0x0, 0x1, 0x2, 0x8, 0x9, 0xA


class CloseConnection(Exception):
    def __init__(self, code: int, reason: str = "") -> None:
        self.code, self.reason = code, reason


class WebSocket:
    """Server side of a WebSocket: reads masked client frames, writes unmasked ones."""

    def __init__(self, reader: asyncio.StreamReader, writer: asyncio.StreamWriter) -> None:
        self.reader = reader
        self.writer = writer
        self.closed = False

    def send_binary(self, data: bytes) -> None:
        self._send_frame(OP_BINARY, data)

    def _send_frame(self, opcode: int, payload: bytes) -> None:
        if self.closed or self.writer.is_closing():
            return
        n = len(payload)
        if n < 126:
            header = struct.pack(">BB", 0x80 | opcode, n)
        elif n < 1 << 16:
            header = struct.pack(">BBH", 0x80 | opcode, 126, n)
        else:
            header = struct.pack(">BBQ", 0x80 | opcode, 127, n)
        self.writer.write(header + payload)

    async def drain(self) -> None:
        try:
            await self.writer.drain()
        except ConnectionError:
            pass

    async def close(self, code: int = 1000, reason: str = "") -> None:
        if not self.closed:
            self._send_frame(OP_CLOSE, struct.pack(">H", code) + reason.encode())
            self.closed = True
        try:
            await self.writer.drain()
            self.writer.close()
            await self.writer.wait_closed()
        except ConnectionError:
            pass

    async def receive(self) -> bytes | None:
        """The next binary message, or None once the connection is closed."""
        try:
            return await self._receive()
        except CloseConnection as c:
            await self.close(c.code, c.reason)
        except (asyncio.IncompleteReadError, ConnectionError):
            self.closed = True
            self.writer.close()
        return None

    async def _receive(self) -> bytes:
        fragments: list[bytes] = []
        size = 0
        message_opcode: int | None = None
        while True:
            fin, opcode, payload = await self._read_frame()
            if opcode == OP_PING:
                self._send_frame(OP_PONG, payload)
                continue
            if opcode == OP_PONG:
                continue
            if opcode == OP_CLOSE:
                # Echo the client's code back, as RFC 6455 asks.
                code = struct.unpack(">H", payload[:2])[0] if len(payload) >= 2 else 1000
                raise CloseConnection(code)
            if opcode == OP_CONTINUATION:
                if message_opcode is None:
                    raise CloseConnection(1002, "unexpected continuation")
            elif opcode in (OP_TEXT, OP_BINARY):
                if message_opcode is not None:
                    raise CloseConnection(1002, "expected continuation")
                message_opcode = opcode
            else:
                raise CloseConnection(1002, "unknown opcode")
            size += len(payload)
            if size > MAX_MESSAGE:
                raise CloseConnection(1009, "message too big")
            fragments.append(payload)
            if fin:
                if message_opcode == OP_BINARY:
                    return b"".join(fragments)
                # The protocol is binary only; skip text messages.
                fragments, size, message_opcode = [], 0, None

    async def _read_frame(self) -> tuple[bool, int, bytes]:
        b0, b1 = await self.reader.readexactly(2)
        fin, opcode = bool(b0 & 0x80), b0 & 0x0F
        if not b1 & 0x80:
            raise CloseConnection(1002, "client frames must be masked")
        length = b1 & 0x7F
        if length == 126:
            (length,) = struct.unpack(">H", await self.reader.readexactly(2))
        elif length == 127:
            (length,) = struct.unpack(">Q", await self.reader.readexactly(8))
        if opcode >= 0x8 and (length > 125 or not fin):
            raise CloseConnection(1002, "bad control frame")
        if length > MAX_MESSAGE:  # check before reading, so a huge length can't exhaust memory
            raise CloseConnection(1009, "message too big")
        mask = await self.reader.readexactly(4)
        data = await self.reader.readexactly(length)
        return fin, opcode, unmask(data, mask)


def unmask(data: bytes, mask: bytes) -> bytes:
    # XOR as one big integer: much faster in Python than a byte-by-byte loop.
    if not data:
        return data
    key = (mask * (len(data) // 4 + 1))[: len(data)]
    return (int.from_bytes(data, "big") ^ int.from_bytes(key, "big")).to_bytes(len(data), "big")


async def http_error(writer: asyncio.StreamWriter, status: str) -> None:
    writer.write(f"HTTP/1.1 {status}\r\nContent-Length: 0\r\nConnection: close\r\n\r\n".encode())
    try:
        await writer.drain()
        writer.close()
        await writer.wait_closed()
    except ConnectionError:
        pass


async def handle_client(reader: asyncio.StreamReader, writer: asyncio.StreamWriter) -> None:
    try:
        head = await reader.readuntil(b"\r\n\r\n")
    except (asyncio.IncompleteReadError, asyncio.LimitOverrunError, ConnectionError):
        writer.close()
        return
    lines = head.decode("latin-1").split("\r\n")
    parts = lines[0].split(" ")
    headers: dict[str, str] = {}
    for line in lines[1:]:
        name, sep, value = line.partition(":")
        if sep:
            headers[name.strip().lower()] = value.strip()

    url = urlsplit(parts[1]) if len(parts) == 3 else None
    if url is None or parts[0] != "GET" or not url.path.startswith("/sync/"):
        return await http_error(writer, "404 Not Found")
    doc_id = unquote(url.path[len("/sync/") :])
    key = headers.get("sec-websocket-key")
    if not DOC_ID.fullmatch(doc_id) or not key or headers.get("upgrade", "").lower() != "websocket":
        return await http_error(writer, "400 Bad Request")
    token = parse_qs(url.query).get("token", [None])[0]

    accept = base64.b64encode(hashlib.sha1((key + WS_GUID).encode()).digest()).decode()
    writer.write(
        (
            "HTTP/1.1 101 Switching Protocols\r\n"
            "Upgrade: websocket\r\nConnection: Upgrade\r\n"
            f"Sec-WebSocket-Accept: {accept}\r\n\r\n"
        ).encode()
    )
    ws = WebSocket(reader, writer)
    clients.add(ws)
    try:
        await serve_board(ws, doc_id, token)
    finally:
        clients.discard(ws)
        if not ws.closed:
            await ws.close(1000)


clients: set[WebSocket] = set()


async def main() -> None:
    DATA_DIR.mkdir(parents=True, exist_ok=True)
    stop = asyncio.Event()
    loop = asyncio.get_running_loop()
    for sig in (signal.SIGINT, signal.SIGTERM):
        loop.add_signal_handler(sig, stop.set)

    server = await asyncio.start_server(handle_client, port=PORT)
    print(f"inkspace sync server on ws://localhost:{PORT}/sync/<docId>, data in {DATA_DIR}", flush=True)
    async with server:
        await stop.wait()
        server.close()
        # Say goodbye to connected clients; every acknowledged update is already on disk.
        await asyncio.gather(*(ws.close(1001, "server shutting down") for ws in list(clients)))
    print("stopped", flush=True)


if __name__ == "__main__":
    asyncio.run(main())
