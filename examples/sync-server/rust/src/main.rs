//! A small inkspace sync server using only the Rust standard library.
//!
//! It relays Yjs updates and presence between the people on a board and stores each board
//! as a file of updates, without decoding them. The wire protocol is described in
//! docs/sync-protocol.md, and examples/sync-server/README.md lists the exact rules.
//!
//!     cargo run --release --manifest-path examples/sync-server/rust/Cargo.toml
//!
//! Environment: PORT (default 8790), DATA_DIR (default ./data), and optionally
//! WRITE_TOKEN / READ_TOKEN (see `authorize`).

use std::collections::HashMap;
use std::fs::{self, File, OpenOptions};
use std::io::{self, BufRead, BufReader, Read, Write};
use std::net::{Shutdown, TcpListener, TcpStream};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::mpsc::{self, Receiver, Sender};
use std::sync::{Arc, Mutex};
use std::thread;
use std::time::Duration;

/// Larger messages are refused with close code 1009.
const MAX_MESSAGE: usize = 16 << 20;

// Access ------------------------------------------------------------------------

#[derive(Clone, Copy, PartialEq)]
enum Access {
    Write,
    Read,
}

/// Decides what a connection may do with a board: write, read, or nothing (`None`).
///
/// Replace this with your app's session check. `token` is the `?token=` query parameter,
/// since browsers can't set headers on a WebSocket.
fn authorize(_doc_id: &str, token: &str) -> Option<Access> {
    let write_token = std::env::var("WRITE_TOKEN").unwrap_or_default();
    let read_token = std::env::var("READ_TOKEN").unwrap_or_default();
    if write_token.is_empty() && read_token.is_empty() {
        return Some(Access::Write); // no tokens configured: fine on your own machine
    }
    if !write_token.is_empty() && same_secret(token, &write_token) {
        Some(Access::Write)
    } else if !read_token.is_empty() && same_secret(token, &read_token) {
        Some(Access::Read)
    } else {
        None
    }
}

/// Compares every byte, so the time taken doesn't reveal how much of a token matched.
fn same_secret(a: &str, b: &str) -> bool {
    a.len() == b.len() && a.bytes().zip(b.bytes()).fold(0, |acc, (x, y)| acc | (x ^ y)) == 0
}

fn main() {
    let port: u16 = std::env::var("PORT").ok().and_then(|p| p.parse().ok()).unwrap_or(8790);
    let data_dir = PathBuf::from(std::env::var("DATA_DIR").unwrap_or_else(|_| "./data".into()));
    if let Err(err) = fs::create_dir_all(&data_dir) {
        eprintln!("cannot create {}: {err}", data_dir.display());
        std::process::exit(1);
    }
    let listener = match TcpListener::bind(("0.0.0.0", port)) {
        Ok(listener) => listener,
        Err(err) => {
            eprintln!("cannot listen on port {port}: {err}");
            std::process::exit(1);
        }
    };
    eprintln!(
        "inkspace sync server on ws://localhost:{port}/sync/<docId>, boards in {}",
        data_dir.display()
    );

    // SIGINT and SIGTERM: the standard library can't install signal handlers without
    // unsafe code, so the default action applies and the process simply ends. That is
    // safe here: every write is synced to disk before it is acknowledged, and a record
    // cut short mid-append is dropped when the board is next opened.
    let boards = Arc::new(Boards {
        dir: data_dir,
        open: Mutex::new(HashMap::new()),
    });
    for stream in listener.incoming() {
        let Ok(stream) = stream else { continue };
        let boards = Arc::clone(&boards);
        thread::spawn(move || {
            let _ = serve(stream, &boards); // a client that vanished is not worth logging
        });
    }
}

// Storage -----------------------------------------------------------------------

/// One board: its stored updates (kept in memory too) and the connections on it.
/// Each board sits behind its own mutex, so its messages are handled one at a time and
/// the stored order matches the order updates were forwarded in.
struct Board {
    path: PathBuf,
    file: File,
    records: Vec<Vec<u8>>,
    /// Bumped on every compaction, so a connection can tell its mark is out of date.
    compactions: u64,
    peers: HashMap<u64, Sender<Out>>,
}

impl Board {
    /// Loads DATA_DIR/<docId>.log: records of a 4-byte big-endian length, then an update.
    fn open(path: PathBuf) -> io::Result<Board> {
        let bytes = match fs::read(&path) {
            Ok(bytes) => bytes,
            Err(err) if err.kind() == io::ErrorKind::NotFound => Vec::new(),
            Err(err) => return Err(err),
        };
        let mut records = Vec::new();
        let mut pos = 0;
        while let Some(head) = bytes.get(pos..pos + 4) {
            let len = u32::from_be_bytes([head[0], head[1], head[2], head[3]]) as usize;
            let Some(update) = bytes.get(pos + 4..pos + 4 + len) else { break };
            records.push(update.to_vec());
            pos += 4 + len;
        }
        let file = OpenOptions::new().create(true).append(true).open(&path)?;
        if pos < bytes.len() {
            // A crash during an append left half a record. It was never acknowledged,
            // so drop it, or later appends would be misaligned.
            file.set_len(pos as u64)?;
        }
        Ok(Board {
            path,
            file,
            records,
            compactions: 0,
            peers: HashMap::new(),
        })
    }

    fn append(&mut self, update: &[u8]) -> io::Result<()> {
        self.file.write_all(&encode_record(update))?;
        self.file.sync_all()?; // durable before anyone is told it's saved
        self.records.push(update.to_vec());
        Ok(())
    }

    /// Replaces the first `count` records with `snapshot`, rewriting the file atomically:
    /// write a temporary file, sync it, then rename it over the old one.
    fn compact(&mut self, count: usize, snapshot: &[u8]) -> io::Result<()> {
        let mut records = vec![snapshot.to_vec()];
        records.extend_from_slice(&self.records[count..]);
        let tmp = self.path.with_extension("log.tmp");
        let mut file = File::create(&tmp)?;
        file.write_all(&records.iter().flat_map(|r| encode_record(r)).collect::<Vec<u8>>())?;
        file.sync_all()?;
        fs::rename(&tmp, &self.path)?;
        sync_dir(&self.path)?; // makes the rename itself durable
        self.file = OpenOptions::new().append(true).open(&self.path)?;
        self.records = records;
        self.compactions += 1;
        Ok(())
    }

    /// Sends a message to every connection on the board except `from`.
    fn broadcast(&self, from: u64, message: &[u8]) {
        for (id, peer) in &self.peers {
            if *id != from {
                // A peer that has gone is removed when its own thread leaves.
                let _ = peer.send(Out::Message(message.to_vec()));
            }
        }
    }
}

fn encode_record(update: &[u8]) -> Vec<u8> {
    let mut record = (update.len() as u32).to_be_bytes().to_vec();
    record.extend_from_slice(update);
    record
}

fn sync_dir(file: &Path) -> io::Result<()> {
    match file.parent() {
        Some(dir) if !dir.as_os_str().is_empty() => File::open(dir)?.sync_all(),
        _ => File::open(".")?.sync_all(),
    }
}

/// The boards that have someone on them. A board is loaded by its first connection and
/// dropped when its last one leaves.
struct Boards {
    dir: PathBuf,
    open: Mutex<HashMap<String, Arc<Mutex<Board>>>>,
}

impl Boards {
    fn join(&self, doc_id: &str, conn_id: u64, tx: Sender<Out>) -> io::Result<Arc<Mutex<Board>>> {
        let mut open = self.open.lock().unwrap();
        let board = match open.get(doc_id) {
            Some(board) => Arc::clone(board),
            None => {
                let board = Board::open(self.dir.join(format!("{doc_id}.log")))?;
                let board = Arc::new(Mutex::new(board));
                open.insert(doc_id.to_string(), Arc::clone(&board));
                board
            }
        };
        board.lock().unwrap().peers.insert(conn_id, tx);
        Ok(board)
    }

    /// Removes a connection, and tells the others that its cursors are gone.
    fn leave(&self, doc_id: &str, board: &Mutex<Board>, conn: &Conn) {
        let mut open = self.open.lock().unwrap();
        let mut board = board.lock().unwrap();
        board.peers.remove(&conn.id);
        if !conn.clocks.is_empty() {
            board.broadcast(conn.id, &awareness_removal(&conn.clocks));
        }
        if board.peers.is_empty() {
            open.remove(doc_id);
        }
    }
}

// Protocol ----------------------------------------------------------------------

const MSG_SYNC: u64 = 0;
const MSG_AWARENESS: u64 = 1;
const MSG_AUTH_DENIED: u64 = 2;
const MSG_QUERY_AWARENESS: u64 = 3;
const MSG_SESSION: u64 = 4;
const MSG_SAVED: u64 = 5;

const SYNC_STEP1: u64 = 0;
const SYNC_STEP2: u64 = 1;
const SYNC_UPDATE: u64 = 2;

/// Step 1 with an empty state vector: "send me everything".
const EMPTY_STEP1: [u8; 4] = [0, 0, 1, 0];
/// Step 2 with an empty update. The client counts as synced once it gets a step 2.
const EMPTY_STEP2: [u8; 5] = [0, 1, 2, 0, 0];

/// What the writer thread sends on a connection.
enum Out {
    Message(Vec<u8>),
    Pong(Vec<u8>),
    Close(Vec<u8>),
}

/// Where a writer's compaction starts: the number of records the client had been sent
/// when the server asked for its whole document, and the board's compaction count then.
struct Mark {
    records: usize,
    compactions: u64,
}

/// The state of one connection.
struct Conn {
    id: u64,
    access: Access,
    tx: Sender<Out>,
    answered_step1: bool,
    mark: Option<Mark>,
    /// Step 2 and update frames received, for the `saved` acknowledgement.
    frames: u64,
    /// The latest awareness clock of each client id this connection spoke for.
    clocks: HashMap<u64, u64>,
}

impl Conn {
    fn send(&self, message: &[u8]) {
        let _ = self.tx.send(Out::Message(message.to_vec()));
    }
}

/// Handles one protocol message. Runs with the board locked.
fn handle_message(conn: &mut Conn, board: &mut Board, message: &[u8]) -> io::Result<()> {
    let mut reader = Reader { buf: message, pos: 0 };
    match reader.varuint() {
        Some(MSG_SYNC) => {
            let (Some(kind), Some(payload)) = (reader.varuint(), reader.bytes()) else {
                return Ok(());
            };
            match kind {
                SYNC_STEP1 if !conn.answered_step1 => {
                    // We don't run Yjs, so we can't compute a diff: send everything.
                    conn.answered_step1 = true;
                    for update in &board.records {
                        conn.send(&sync_message(SYNC_UPDATE, update));
                    }
                    conn.send(&EMPTY_STEP2);
                    if conn.access == Access::Write {
                        // The client's answer holds its whole document, which includes
                        // every record sent above, so it can replace them (rule 4).
                        conn.send(&EMPTY_STEP1);
                        conn.mark = Some(Mark {
                            records: board.records.len(),
                            compactions: board.compactions,
                        });
                    }
                }
                SYNC_STEP1 => conn.send(&EMPTY_STEP2), // the 30-second heartbeat
                SYNC_STEP2 | SYNC_UPDATE => {
                    conn.frames += 1;
                    if conn.access == Access::Write {
                        let mark = if kind == SYNC_STEP2 { conn.mark.take() } else { None };
                        match mark {
                            // If another writer compacted since the mark, the records no
                            // longer line up with what this snapshot covers: just append.
                            Some(mark) if mark.compactions == board.compactions => {
                                board.compact(mark.records, payload)?
                            }
                            _ => board.append(payload)?,
                        }
                        board.broadcast(conn.id, &sync_message(SYNC_UPDATE, payload));
                    }
                    // Readers' edits are ignored, but still acknowledged, so their
                    // provider doesn't wait forever.
                    let mut saved = Vec::new();
                    put_varuint(&mut saved, MSG_SAVED);
                    put_varuint(&mut saved, conn.frames);
                    conn.send(&saved);
                }
                _ => {}
            }
        }
        Some(MSG_AWARENESS) => {
            board.broadcast(conn.id, message);
            // Remember whose presence this is, to announce their removal on close.
            if let Some(entries) = reader.bytes().and_then(parse_awareness) {
                conn.clocks.extend(entries);
            }
        }
        Some(MSG_QUERY_AWARENESS) => board.broadcast(conn.id, message),
        _ => {} // unknown message types are ignored
    }
    Ok(())
}

fn sync_message(kind: u64, payload: &[u8]) -> Vec<u8> {
    let mut message = Vec::with_capacity(payload.len() + 8);
    put_varuint(&mut message, MSG_SYNC);
    put_varuint(&mut message, kind);
    put_bytes(&mut message, payload);
    message
}

fn session_message(doc_id: &str, access: Access) -> Vec<u8> {
    let read_only = access == Access::Read;
    // doc_id is validated to [A-Za-z0-9_-], so it needs no JSON escaping.
    let json = format!(
        r#"{{"docId":"{doc_id}","readOnly":{read_only},"canComment":{}}}"#,
        !read_only
    );
    let mut message = Vec::new();
    put_varuint(&mut message, MSG_SESSION);
    put_bytes(&mut message, json.as_bytes());
    message
}

fn denied_message() -> Vec<u8> {
    let mut message = Vec::new();
    put_varuint(&mut message, MSG_AUTH_DENIED);
    put_varuint(&mut message, 0);
    put_bytes(&mut message, b"access denied");
    message
}

/// An awareness update: a count, then per entry a client id, a clock and a JSON state.
fn parse_awareness(update: &[u8]) -> Option<Vec<(u64, u64)>> {
    let mut reader = Reader { buf: update, pos: 0 };
    let count = reader.varuint()?;
    let mut entries = Vec::new();
    for _ in 0..count {
        let client = reader.varuint()?;
        let clock = reader.varuint()?;
        reader.bytes()?; // the state, which we only relay
        entries.push((client, clock));
    }
    Some(entries)
}

/// Says each client left: its clock plus one, with the state `null`.
fn awareness_removal(clocks: &HashMap<u64, u64>) -> Vec<u8> {
    let mut update = Vec::new();
    put_varuint(&mut update, clocks.len() as u64);
    for (client, clock) in clocks {
        put_varuint(&mut update, *client);
        put_varuint(&mut update, clock + 1);
        put_bytes(&mut update, b"null");
    }
    let mut message = Vec::new();
    put_varuint(&mut message, MSG_AWARENESS);
    put_bytes(&mut message, &update);
    message
}

/// lib0's unsigned LEB128: 7 bits per byte, least significant first.
fn put_varuint(out: &mut Vec<u8>, mut n: u64) {
    while n >= 0x80 {
        out.push((n as u8 & 0x7f) | 0x80);
        n >>= 7;
    }
    out.push(n as u8);
}

/// A varuint length, then the bytes (a lib0 string is the same, holding UTF-8).
fn put_bytes(out: &mut Vec<u8>, bytes: &[u8]) {
    put_varuint(out, bytes.len() as u64);
    out.extend_from_slice(bytes);
}

/// Reads lib0-encoded values. Each method returns `None` on malformed input.
struct Reader<'a> {
    buf: &'a [u8],
    pos: usize,
}

impl<'a> Reader<'a> {
    fn varuint(&mut self) -> Option<u64> {
        let mut n = 0u64;
        for shift in (0..64).step_by(7) {
            let byte = *self.buf.get(self.pos)?;
            self.pos += 1;
            n |= u64::from(byte & 0x7f) << shift;
            if byte < 0x80 {
                return Some(n);
            }
        }
        None
    }

    fn bytes(&mut self) -> Option<&'a [u8]> {
        let len = usize::try_from(self.varuint()?).ok()?;
        let bytes = self.buf.get(self.pos..self.pos.checked_add(len)?)?;
        self.pos += len;
        Some(bytes)
    }
}

// Connections -------------------------------------------------------------------

static NEXT_CONN_ID: AtomicU64 = AtomicU64::new(1);

/// Serves one TCP connection: the HTTP upgrade, then WebSocket messages until it closes.
fn serve(mut stream: TcpStream, boards: &Boards) -> io::Result<()> {
    let mut reader = BufReader::new(stream.try_clone()?);
    let request = read_request(&mut reader)?;
    let (doc_id, token) = match route(&request.target) {
        Ok(found) => found,
        Err(status) => return respond(&mut stream, status),
    };
    let Some(key) = request.websocket_key else {
        return respond(&mut stream, "400 Bad Request");
    };
    let accept = base64(&sha1(format!("{key}258EAFA5-E914-47DA-95CA-C5AB0DC85B11").as_bytes()));
    write!(
        stream,
        "HTTP/1.1 101 Switching Protocols\r\n\
         Upgrade: websocket\r\n\
         Connection: Upgrade\r\n\
         Sec-WebSocket-Accept: {accept}\r\n\r\n"
    )?;

    // A writer thread per connection, so a slow client never holds a board's lock.
    let (tx, rx) = mpsc::channel();
    let writer = {
        let stream = stream.try_clone()?;
        thread::spawn(move || write_frames(stream, rx))
    };

    let Some(access) = authorize(&doc_id, &token) else {
        let _ = tx.send(Out::Message(denied_message()));
        let _ = tx.send(Out::Close(4403u16.to_be_bytes().to_vec()));
        drop(tx);
        let _ = writer.join();
        drain(&mut reader);
        return Ok(());
    };

    let id = NEXT_CONN_ID.fetch_add(1, Ordering::Relaxed);
    // Sent before joining, so the session arrives before anything relayed from others.
    let _ = tx.send(Out::Message(session_message(&doc_id, access)));
    let board = match boards.join(&doc_id, id, tx.clone()) {
        Ok(board) => board,
        Err(err) => {
            eprintln!("{doc_id}: cannot open board: {err}");
            let _ = tx.send(Out::Close(1011u16.to_be_bytes().to_vec()));
            drop(tx);
            let _ = writer.join();
            drain(&mut reader);
            return Ok(());
        }
    };
    let mut conn = Conn {
        id,
        access,
        tx,
        answered_step1: false,
        mark: None,
        frames: 0,
        clocks: HashMap::new(),
    };

    let close_code = read_messages(&mut reader, &mut conn, &board, &doc_id);
    boards.leave(&doc_id, &board, &conn);
    if let Some(code) = close_code {
        let _ = conn.tx.send(Out::Close(code.to_be_bytes().to_vec()));
    }
    drop(conn); // drops the last sender, so the writer finishes its queue and stops
    let _ = writer.join();
    if close_code.is_some() {
        drain(&mut reader);
    }
    Ok(())
}

/// Reads WebSocket messages and handles them. Returns the close code to send when the
/// server ends the connection, or `None` when the client closed it or went away.
fn read_messages(
    reader: &mut impl Read,
    conn: &mut Conn,
    board: &Mutex<Board>,
    doc_id: &str,
) -> Option<u16> {
    let mut message: Option<(u8, Vec<u8>)> = None; // opcode and data of a fragmented message
    loop {
        let room = MAX_MESSAGE - message.as_ref().map_or(0, |(_, data)| data.len());
        let frame = match read_frame(reader, room) {
            Ok(frame) => frame,
            Err(FrameError::Io) => return None,
            Err(FrameError::TooBig) => return Some(1009),
            Err(FrameError::Protocol) => return Some(1002),
        };
        let complete = match frame.opcode {
            OP_CLOSE => {
                // Echo the client's status code, as RFC 6455 asks.
                let echo = frame.payload.get(..2).map(<[u8]>::to_vec).unwrap_or_default();
                let _ = conn.tx.send(Out::Close(echo));
                return None;
            }
            OP_PING => {
                let _ = conn.tx.send(Out::Pong(frame.payload));
                false
            }
            OP_PONG => false,
            OP_TEXT | OP_BINARY if message.is_none() => {
                message = Some((frame.opcode, frame.payload));
                frame.fin
            }
            OP_CONTINUATION if message.is_some() => {
                message.as_mut().unwrap().1.extend_from_slice(&frame.payload);
                frame.fin
            }
            _ => return Some(1002),
        };
        if !complete {
            continue;
        }
        let (opcode, data) = message.take().unwrap();
        if opcode != OP_BINARY {
            continue; // the protocol is binary; text messages are ignored
        }
        if let Err(err) = handle_message(conn, &mut board.lock().unwrap(), &data) {
            eprintln!("{doc_id}: storage error: {err}");
            return Some(1011);
        }
    }
}

/// Sends queued messages in order. Stops after a close frame, or when the socket fails.
fn write_frames(mut stream: TcpStream, rx: Receiver<Out>) {
    for out in rx {
        let (frame, last) = match out {
            Out::Message(data) => (ws_frame(OP_BINARY, &data), false),
            Out::Pong(data) => (ws_frame(OP_PONG, &data), false),
            Out::Close(data) => (ws_frame(OP_CLOSE, &data), true),
        };
        if stream.write_all(&frame).is_err() {
            let _ = stream.shutdown(Shutdown::Both); // wakes the reader, which then cleans up
            return;
        }
        if last {
            let _ = stream.shutdown(Shutdown::Write);
            return;
        }
    }
}

/// After the server sends a close frame, reads until the client closes too. Closing a
/// socket with unread input makes the OS send a reset, which can destroy the close frame
/// (and its code, such as 4403) before the client reads it.
fn drain(reader: &mut BufReader<TcpStream>) {
    let _ = reader.get_ref().set_read_timeout(Some(Duration::from_secs(5)));
    let _ = io::copy(&mut reader.by_ref().take(MAX_MESSAGE as u64), &mut io::sink());
}

// WebSocket framing (RFC 6455) --------------------------------------------------

const OP_CONTINUATION: u8 = 0x0;
const OP_TEXT: u8 = 0x1;
const OP_BINARY: u8 = 0x2;
const OP_CLOSE: u8 = 0x8;
const OP_PING: u8 = 0x9;
const OP_PONG: u8 = 0xa;

struct Frame {
    fin: bool,
    opcode: u8,
    payload: Vec<u8>,
}

enum FrameError {
    /// The client went away, or the socket failed.
    Io,
    TooBig,
    Protocol,
}

impl From<io::Error> for FrameError {
    fn from(_: io::Error) -> Self {
        FrameError::Io
    }
}

/// Reads one client frame. `room` is how many payload bytes the message may still grow
/// by; the length is checked before anything is allocated.
fn read_frame(reader: &mut impl Read, room: usize) -> Result<Frame, FrameError> {
    let mut head = [0u8; 2];
    reader.read_exact(&mut head)?;
    let fin = head[0] & 0x80 != 0;
    let opcode = head[0] & 0x0f;
    // No extensions were negotiated, so the reserved bits must be clear, and clients
    // must mask every frame.
    if head[0] & 0x70 != 0 || head[1] & 0x80 == 0 {
        return Err(FrameError::Protocol);
    }
    let len = match head[1] & 0x7f {
        126 => {
            let mut buf = [0u8; 2];
            reader.read_exact(&mut buf)?;
            u64::from(u16::from_be_bytes(buf))
        }
        127 => {
            let mut buf = [0u8; 8];
            reader.read_exact(&mut buf)?;
            u64::from_be_bytes(buf)
        }
        n => u64::from(n),
    };
    if opcode >= 0x8 && (len > 125 || !fin) {
        return Err(FrameError::Protocol); // control frames are short and never fragmented
    }
    if len > room as u64 {
        return Err(FrameError::TooBig);
    }
    let mut mask = [0u8; 4];
    reader.read_exact(&mut mask)?;
    let mut payload = vec![0u8; len as usize];
    reader.read_exact(&mut payload)?;
    for (i, byte) in payload.iter_mut().enumerate() {
        *byte ^= mask[i % 4];
    }
    Ok(Frame { fin, opcode, payload })
}

/// Builds one unmasked, unfragmented server frame.
fn ws_frame(opcode: u8, payload: &[u8]) -> Vec<u8> {
    let mut frame = vec![0x80 | opcode];
    match payload.len() {
        n if n < 126 => frame.push(n as u8),
        n if n <= 0xffff => {
            frame.push(126);
            frame.extend_from_slice(&(n as u16).to_be_bytes());
        }
        n => {
            frame.push(127);
            frame.extend_from_slice(&(n as u64).to_be_bytes());
        }
    }
    frame.extend_from_slice(payload);
    frame
}

// HTTP handshake ----------------------------------------------------------------

struct Request {
    target: String,
    /// Set only for a well-formed WebSocket upgrade.
    websocket_key: Option<String>,
}

fn read_request(reader: &mut impl BufRead) -> io::Result<Request> {
    let mut lines = Vec::new();
    loop {
        let mut line = String::new();
        // Bounded, so a client can't make us buffer an endless header.
        if reader.by_ref().take(8192).read_line(&mut line)? == 0 || lines.len() > 100 {
            return Err(io::ErrorKind::InvalidData.into());
        }
        let line = line.trim_end();
        if line.is_empty() {
            break;
        }
        lines.push(line.to_string());
    }
    let mut request_line = lines.first().map(|l| l.split(' ')).into_iter().flatten();
    let method = request_line.next().unwrap_or_default();
    let target = request_line.next().unwrap_or_default().to_string();
    let header = |name: &str| {
        lines.iter().skip(1).find_map(|line| {
            let (key, value) = line.split_once(':')?;
            key.trim().eq_ignore_ascii_case(name).then(|| value.trim().to_string())
        })
    };
    let is_upgrade =
        method == "GET" && header("upgrade").is_some_and(|v| v.eq_ignore_ascii_case("websocket"));
    let websocket_key = header("sec-websocket-key").filter(|_| is_upgrade);
    Ok(Request { target, websocket_key })
}

/// Maps `/sync/<docId>?token=…` to the board id and token, or an HTTP status to refuse with.
fn route(target: &str) -> Result<(String, String), &'static str> {
    let (path, query) = target.split_once('?').unwrap_or((target, ""));
    let raw_id = path.strip_prefix("/sync/").ok_or("404 Not Found")?;
    // Validate after decoding, so an id like `..%2Fescape` can't reach outside DATA_DIR.
    let doc_id = percent_decode(raw_id).filter(|id| valid_doc_id(id)).ok_or("400 Bad Request")?;
    let token = query
        .split('&')
        .find_map(|pair| pair.strip_prefix("token="))
        .and_then(|value| percent_decode(&value.replace('+', " ")))
        .unwrap_or_default();
    Ok((doc_id, token))
}

/// 1 to 64 characters from A-Z a-z 0-9 _ -
fn valid_doc_id(id: &str) -> bool {
    (1..=64).contains(&id.len())
        && id
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b == b'_' || b == b'-')
}

fn percent_decode(s: &str) -> Option<String> {
    let bytes = s.as_bytes();
    let mut out = Vec::with_capacity(bytes.len());
    let mut i = 0;
    while i < bytes.len() {
        if bytes[i] == b'%' {
            let hex = std::str::from_utf8(bytes.get(i + 1..i + 3)?).ok()?;
            out.push(u8::from_str_radix(hex, 16).ok()?);
            i += 3;
        } else {
            out.push(bytes[i]);
            i += 1;
        }
    }
    String::from_utf8(out).ok()
}

fn respond(stream: &mut TcpStream, status: &str) -> io::Result<()> {
    write!(stream, "HTTP/1.1 {status}\r\nContent-Length: 0\r\nConnection: close\r\n\r\n")
}

/// SHA-1, only for the WebSocket handshake, which the protocol mandates; not for security.
fn sha1(data: &[u8]) -> [u8; 20] {
    let mut h: [u32; 5] = [0x67452301, 0xefcdab89, 0x98badcfe, 0x10325476, 0xc3d2e1f0];
    let mut msg = data.to_vec();
    msg.push(0x80);
    while msg.len() % 64 != 56 {
        msg.push(0);
    }
    msg.extend_from_slice(&(data.len() as u64 * 8).to_be_bytes());
    for block in msg.chunks_exact(64) {
        let mut w = [0u32; 80];
        for (i, word) in block.chunks_exact(4).enumerate() {
            w[i] = u32::from_be_bytes([word[0], word[1], word[2], word[3]]);
        }
        for i in 16..80 {
            w[i] = (w[i - 3] ^ w[i - 8] ^ w[i - 14] ^ w[i - 16]).rotate_left(1);
        }
        let [mut a, mut b, mut c, mut d, mut e] = h;
        for (i, word) in w.iter().enumerate() {
            let (f, k) = match i {
                0..=19 => ((b & c) | (!b & d), 0x5a827999),
                20..=39 => (b ^ c ^ d, 0x6ed9eba1),
                40..=59 => ((b & c) | (b & d) | (c & d), 0x8f1bbcdc),
                _ => (b ^ c ^ d, 0xca62c1d6),
            };
            let t = a
                .rotate_left(5)
                .wrapping_add(f)
                .wrapping_add(e)
                .wrapping_add(k)
                .wrapping_add(*word);
            (e, d, c, b, a) = (d, c, b.rotate_left(30), a, t);
        }
        for (state, add) in h.iter_mut().zip([a, b, c, d, e]) {
            *state = state.wrapping_add(add);
        }
    }
    let mut out = [0u8; 20];
    for (chunk, word) in out.chunks_exact_mut(4).zip(h) {
        chunk.copy_from_slice(&word.to_be_bytes());
    }
    out
}

/// Standard base64 with padding, only for the WebSocket handshake.
fn base64(data: &[u8]) -> String {
    const ALPHABET: &[u8; 64] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
    let mut out = String::with_capacity(data.len().div_ceil(3) * 4);
    for chunk in data.chunks(3) {
        let n = chunk.iter().enumerate().fold(0u32, |n, (i, &b)| n | u32::from(b) << (16 - 8 * i));
        for i in 0..4 {
            let digit = ALPHABET[(n >> (18 - 6 * i)) as usize & 63] as char;
            out.push(if i <= chunk.len() { digit } else { '=' });
        }
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn handshake_accept_matches_rfc_6455_example() {
        let key = "dGhlIHNhbXBsZSBub25jZQ==258EAFA5-E914-47DA-95CA-C5AB0DC85B11";
        assert_eq!(base64(&sha1(key.as_bytes())), "s3pPLMBiTxaQ9kYGzzhZRbK+xOo=");
    }

    #[test]
    fn doc_ids_are_checked_after_decoding() {
        assert_eq!(route("/sync/demo?token=a%2Bb").unwrap(), ("demo".into(), "a+b".into()));
        assert_eq!(route("/sync/..%2F..%2Fescape"), Err("400 Bad Request"));
        assert_eq!(route("/other"), Err("404 Not Found"));
    }
}
