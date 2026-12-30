"""web/link.js in Python: linking through a server of your own (sync/), for devices that are apart. The newest action wins; one made
offline is sent on return. Stint has no server itself: devices on the same Wi-Fi link directly, with stint_lan.
Standard library only. Everything but the socket's own threads runs on the caller's main loop, through post(fn) and later(ms, fn)."""
import base64, json, os, re, secrets, socket, ssl, struct, threading, time, urllib.parse


def address(text):
    """An address as typed, made into wss://host, or None."""
    m = re.fullmatch(r'(?:(?:https|wss)://)?([a-z0-9.-]+\.[a-z]{2,}(?::\d+)?)/?', str(text or '').strip().lower())
    return m and 'wss://' + m[1]


def now(): return int(time.time() * 1000)


class Socket:
    """One websocket. on(kind, text) gets 'open', 'text' and at most one 'close', from a thread."""
    def __init__(self, url, on):
        self.on, self.sock, self.dead, self.lock = on, None, False, threading.Lock()
        threading.Thread(target=self._run, args=(urllib.parse.urlsplit(url),), daemon=True).start()

    def _run(self, u):
        try:
            tls = u.scheme == 'wss'
            s = socket.create_connection((u.hostname, u.port or (443 if tls else 80)), 10)
            if tls:
                s = ssl.create_default_context().wrap_socket(s, server_hostname=u.hostname)
            self.sock = s
            if self.dead:
                return s.close()
            s.sendall((f'GET {u.path} HTTP/1.1\r\nHost: {u.netloc}\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nUser-Agent: Stint\r\n'
                       f'Sec-WebSocket-Version: 13\r\nSec-WebSocket-Key: {base64.b64encode(os.urandom(16)).decode()}\r\n\r\n').encode())
            f = s.makefile('rb')
            if b' 101 ' not in f.readline(4096):
                raise OSError('refused')
            while f.readline(4096) not in (b'\r\n', b''):
                pass
            s.settimeout(90)                                 # the link says hello every 30 s, so silence means it is gone
            self._tell('open')
            parts = b''
            while True:
                a, b = f.read(2)
                size = b & 127
                if size > 125:
                    size = int.from_bytes(f.read(2 if size == 126 else 8), 'big')
                if size > 100_000:
                    raise OSError('too long')
                data, op = f.read(size), a & 15
                if len(data) < size or op == 8:
                    break
                if op == 9:
                    self._frame(10, data)
                elif op < 3:
                    parts += data
                    if a & 128:
                        self._tell('text', parts.decode())
                        parts = b''
        except (OSError, ValueError):                        # ValueError: a cut-off or malformed frame
            pass
        self.close()
        self._tell('close')

    def _tell(self, kind, text=None):
        if not self.dead or kind == 'close':
            self.on(self, kind, text)

    def _frame(self, op, data):
        key = os.urandom(4)
        size = bytes([128 | len(data)]) if len(data) < 126 else b'\xfe' + struct.pack('>H', len(data))
        with self.lock:
            self.sock.sendall(bytes([128 | op]) + size + key + bytes(c ^ key[i % 4] for i, c in enumerate(data)))

    def send(self, message):
        try:
            self._frame(1, json.dumps(message).encode())
        except OSError:
            self.close()

    def close(self):
        self.dead = True
        try:
            self.sock and self.sock.shutdown(socket.SHUT_RDWR)
        except OSError:
            pass
        if self.sock:
            self.sock.close()


def new_code(): return secrets.token_hex(16)


SHARED = ('mode', 'running', 'leftMs', 'totalMs', 'workMin', 'breakMin', 'sessions', 'autoBreak', 'autoWork', 'workPresets', 'breakPresets')


def shared(s, offset): return {**{k: s[k] for k in SHARED}, 'endAt': s['endAt'] + offset if s['running'] else 0}


def adopt(s, w, offset):
    """Another device's timer into s, ignoring anything malformed."""
    before, num = s['sessions'], lambda v: type(v) in (int, float) and v == v and 0 <= v < 1e15
    for k in SHARED:
        v, have = w.get(k), s[k]
        if isinstance(have, bool):
            ok = isinstance(v, bool)
        elif isinstance(have, str):
            ok = v in ('idle', 'work', 'break')
        elif isinstance(have, list):
            ok = isinstance(v, list) and len(v) <= 5 and all(num(m) and .1 <= m <= 600 for m in v)
        else:
            ok = num(v) and (not k.endswith('Min') or .1 <= v <= 600)
        if ok:
            s[k] = v
    s['running'] = s['running'] and s['mode'] != 'idle' and num(w.get('endAt'))
    s['endAt'] = int(w['endAt'] - offset) if s['running'] else 0
    if s['sessions'] != before:
        s['day'] = time.strftime('%F')


class Link:
    def __init__(self, state, applied, changed, post, later, path):
        self.state, self.applied, self.redraw, self.post, self.later, self.path = state, applied, changed, post, later, path
        self.code, self.pending, self.status, self.server = None, None, '', None
        self.sock, self.offset, self.at, self.ready, self.seen, self.tries, self.turn = None, 0, 0, False, None, 0, 0
        self.last = 0
        try:
            d = json.load(open(path))
            self.server = address(d.get('server'))
            if self.server and re.fullmatch('[a-f0-9]{32}', d['code']):
                self.pending = d.get('pending')
                self.start(d['code'])
        except (OSError, ValueError, KeyError, TypeError):
            pass

    def keep(self):
        if not self.code:
            return os.path.exists(self.path) and os.remove(self.path)
        os.makedirs(os.path.dirname(self.path), exist_ok=True)
        with os.fdopen(os.open(self.path, os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600), 'w') as f:
            json.dump({'code': self.code, 'pending': self.pending, 'server': self.server}, f)

    def start(self, code):
        self._drop()
        self.code, self.seen, self.tries = code, shared(self.state, 0), 0
        self.keep()
        self._connect()

    def join(self, code):                                    # the other device's timer wins
        self.pending = None
        self.start(code)

    def stop(self):
        self._drop()
        self.code, self.pending = None, None
        self.keep()
        self._say('')

    def changed(self, at=None):
        if self.code and shared(self.state, 0) != self.seen:
            # It builds on the state before it, so it is always the later one, even within one millisecond or with clocks slightly apart.
            self.last = max(at or now(), self.last + 1, self.at - self.offset + 1)
            self.seen, self.pending = shared(self.state, 0), self.last
            self.keep()
            self._flush()

    def _say(self, status):
        self.status = status
        self.redraw()

    def _after(self, ms, fn):                                # forgotten when the connection has changed meanwhile
        turn = self.turn
        self.later(ms, lambda: turn == self.turn and fn())

    def _drop(self):
        self.turn += 1
        sock, self.sock, self.ready = self.sock, None, False
        if sock:
            sock.close()

    def _connect(self):
        self._drop()
        self._say('Connecting')
        turn = self.turn

        def on(_sock, kind, text):
            self.post(lambda: turn == self.turn and {'open': self._hello, 'text': lambda: self._receive(text), 'close': self._lost}[kind]())
        self.sock = Socket(f'{self.server}/r/{self.code}', on)
        self._after(25_000, lambda: self.ready or self._lost())

    def _lost(self):
        self._drop()
        self._say('Offline, will retry')
        self._after(min(30_000, 1000 << min(5, self.tries)), self._connect)
        self.tries += 1

    def _hello(self):
        sock = self.sock
        self.heard = False
        threading.Thread(target=sock.send, args=({'type': 'hello', 't0': now()},), daemon=True).start()
        self._after(15_000, lambda: self.heard or self._lost())
        self._after(30_000, self._hello)

    def _flush(self):
        if self.ready and self.pending is not None:
            m = {'type': 'put', 'at': self.pending + self.offset, 'state': shared(self.state, self.offset)}
            threading.Thread(target=self.sock.send, args=(m,), daemon=True).start()

    def _receive(self, text):
        try:
            m = json.loads(text)
            kind, doc = m['type'], m.get('doc')
        except (ValueError, KeyError, TypeError):
            return
        ours = None if self.pending is None else self.pending + self.offset
        if kind == 'hello':
            self.heard = True
            self.offset = round(m['now'] - (m['t0'] + now()) / 2)
            first, self.ready, self.tries = not self.ready, True, 0
            ours = None if self.pending is None else self.pending + self.offset
            if first:
                self._say('Linked')
            if doc is None:
                if self.pending is None:
                    self.pending = 1 - self.offset           # an empty room gets this timer, older than any real action
                self._flush()
            elif ours is not None and ours > doc['at']:
                self._flush()
            elif first or doc['at'] != self.at:
                self._take(doc)
        elif kind == 'ok':
            self.at = m['at']
            if ours == self.at:
                self.pending = None
                self.keep()
        elif kind == 'doc' and doc and (ours is None or ours <= doc['at']):
            self._take(doc)

    def _take(self, doc):
        self.at, self.pending = doc['at'], None
        adopt(self.state, doc['state'], self.offset)
        self.seen = shared(self.state, 0)
        self.keep()
        self.applied()

    def ask(self, question, then, every=6000, give_up=48_000):
        """One question, one answer on the pairing socket. On a poor connection it keeps asking on fresh
        sockets and the first answer counts; then(None) when none came."""
        done, socks = [False], []

        def end(answer):
            if not done[0]:
                done[0] = True
                for x in socks:
                    x.close()
                then(answer)

        def on(who, kind, text):
            if kind == 'open':
                who.send(question)
            elif kind == 'text':
                self.post(lambda: end(json.loads(text)))

        def attempt():
            if not done[0]:
                socks.append(Socket(self.server + '/pair', on))
                self.later(every, attempt)
        attempt()
        self.later(give_up, lambda: end(None))
