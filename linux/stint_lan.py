"""Linking over the same Wi-Fi or hotspot: no server, no internet. web/lan.js in Python; the protocol is described there."""
import hashlib, hmac as _hmac, json, math, re, secrets, socket, subprocess, threading, time

from stint_link import adopt, shared

PORT = 47815
P = int('FFFFFFFFFFFFFFFFC90FDAA22168C234C4C6628B80DC1CD129024E088A67CC74020BBEA63B139B22514A08798E3404DDEF9519B3CD3A431B302B0A6DF25F14374FE1356D6D51C245E485B576625E7EC6F44C42E9A637ED6B0BFF5CB6F406B7EDEE386BFB5A899FA5AE9F24117C4B1FE649286651ECE45B3DC2007CB8A163BF0598DA48361C55D39A69163FA8FD24CF5F83655D23DCA3AD961C62F356208552BB9ED529077096966D670C354E4ABC9804F1746C08CA18217C32905E462E36CE3BE39E772C180E86039B2783A2EC07A28FB5C55DF06F4C52C9DE2BCBF6955817183995497CEA956AE515D2261898FA051015728E5A8AACAA68FFFFFFFFFFFFFFFF', 16)


def sha256(t): return hashlib.sha256(t.encode()).hexdigest()
def hmac(key, t): return _hmac.new(bytes.fromhex(key), t.encode(), 'sha256').hexdigest()
def power(base, e): return f'{pow(base, e, P):0512x}'
def xor(a, b): return ''.join(f'{x ^ y:02x}' for x, y in zip(bytes.fromhex(a), bytes.fromhex(b)))
def is_hex(v, n): return isinstance(v, str) and len(v) == n and re.fullmatch('[0-9a-f]+', v) is not None
def whole(v): return type(v) in (int, float) and math.isfinite(v) and v == int(v) and abs(v) < 2 ** 53
def clean(v): return ''.join(c for c in str(v or '') if c.isalnum() or c in " .,'()_-")[:40] or 'Device'
def dump(m): return json.dumps(m, separators=(',', ':'), ensure_ascii=False)


class Pair:
    def __init__(self, role, peer, at, name, until, has, on):
        self.has, self.on = has, on
        self.phase, self.role, self.peer, self.at, self.name, self.until = 'ask', role, peer, at, clean(name), until
        self.mine = self.theirs = self.gives = False
        self.secret = secrets.randbits(256)
        self.p, self.r, self.s, self.c, self.k, self.digits, self.say = power(2, self.secret), secrets.token_hex(16), None, None, '', '', None


class Lan:
    """send(text, address): address None means everyone nearby. The host calls tick() every second."""
    def __init__(self, send, name, state, applied, changed=lambda: None, save=lambda m: None, now=lambda: int(time.time() * 1000), memo=None):
        memo = memo if isinstance(memo, dict) else {}
        self.send, self.name, self.state, self.applied, self.redraw, self.save, self.now = send, clean(name), state, applied, changed, save, now
        self.id = memo['id'] if is_hex(memo.get('id'), 16) else secrets.token_hex(8)
        self.key = memo['key'] if is_hex(memo.get('key'), 32) else None
        self.n = int(memo['n']) if whole(memo.get('n')) else 0
        self.u = memo['u'] if is_hex(memo.get('u'), 8) else ''
        self.known = [p for p in memo.get('known') or [] if isinstance(p, dict) and is_hex(p.get('id'), 16)][:8]
        self.near, self.live, self.pair, self.looking, self.repeat, self.quiet = {}, {}, None, False, [], 0
        self.seen = shared(self.state, 0)
        self._store()

    def _store(self): self.save({'id': self.id, 'key': self.key, 'n': self.n, 'u': self.u, 'known': self.known})

    @property
    def tag(self): return hmac(self.key, 'group')[:12]

    def peers(self): return [{**p, 'near': self.now() - self.live.get(p['id'], {'seen': 0})['seen'] < 90_000} for p in self.known]

    def look(self, on):
        self.looking = on
        self.near.clear()
        if on:
            self._here()
        elif self.pair and self.pair.phase != 'done':
            self.pair = None
        self.redraw()

    def changed(self, at=None):
        if shared(self.state, 0) == self.seen:
            return
        self.seen = shared(self.state, 0)
        self.n, self.u = max(self.n + 1, round(at or self.now())), secrets.token_hex(4)
        self._store()
        self.wake()

    def wake(self):
        if self.key:
            self._doc(None)
            self.repeat = [self.now() + 900, self.now() + 2900]

    def unlink(self):
        self.key, self.n, self.u, self.known, self.repeat = None, 0, '', [], []
        self.live.clear()
        self._store()
        self.redraw()

    def _packet(self, m, to=None): self.send(dump({'v': 1, 'i': self.id, **m}), to)
    def _here(self): self._packet({'t': 'here', 'name': self.name})

    def _doc(self, to):
        body = dump({'i': self.id, 'name': self.name, 'w': self.now(), 'n': self.n, 'u': self.u, 's': shared(self.state, 0)})
        m = {'t': 'doc', 'g': self.tag, 'b': body, 'm': hmac(self.key, body)}
        self._packet(m, to)
        if not to:
            for p in self.known:                             # some routers drop messages to everyone
                if p.get('at'):
                    self._packet(m, p['at'])

    def tick(self):
        t = self.now()
        if self.looking and t // 1000 % 2 == 0:
            self._here()
        for i in [i for i, d in self.near.items() if t - d['seen'] > 8000]:
            del self.near[i]
            self.redraw()
        p = self.pair
        if p:
            if t > p.until:
                self.pair = None
                self.redraw()
            elif p.say:
                p.say()
        if not self.key:
            return
        if self.repeat and t >= self.repeat[0]:
            self.repeat.pop(0)
            self._doc(None)
        if t - self.quiet >= (15_000 if self.looking or self.state['running'] else 45_000):
            self.quiet = t
            self._doc(None)

    # ---- pairing
    def ask(self, i):
        d = self.near.get(i)
        if d:
            p = self.pair = Pair('A', i, d['at'], d['name'], self.now() + 90_000, bool(self.key), self.state['mode'] != 'idle')
            p.say = lambda: self._packet({'t': 'ask', 'to': i, 'name': self.name, 'c': sha256(p.p + p.r)}, p.at)
            p.say()
            self.redraw()

    def cancel(self):
        if self.pair:
            self._packet({'t': 'no', 'to': self.pair.peer}, self.pair.at)
        self.pair = None
        self.redraw()

    def _agree(self, p, m):
        n = int(m['p'], 16)
        if not 2 <= n <= P - 2:
            return False
        p.s = sha256(power(n, p.secret) + ''.join([p.p, m['p'], p.r, m['r']] if p.role == 'A' else [m['p'], p.p, m['r'], p.r]))
        p.digits = f"{int(sha256('show' + p.s)[:12], 16) % 10000:04}"
        # The linked one hands over the key; when neither is, the one with a timer going, so that a link never loses it.
        has, on = m.get('has') is True, m.get('on') is True
        p.gives = p.has or not has and (p.on or not on) if p.role == 'A' else not has and (p.has or p.on and not on)
        p.phase = 'check'
        return True

    def confirm(self):
        p = self.pair
        if not p or p.phase != 'check' or p.mine:
            return
        p.mine = True
        if p.gives and not self.key:
            self.key, self.n, self.u = secrets.token_hex(16), self.now(), secrets.token_hex(4)
            self._store()
        k, before = xor(self.key, hmac(p.s, 'wrap')[:32]) if p.gives else '', p.say

        def say():
            if before and not p.theirs:
                before()
            self._packet({'t': 'yes', 'to': p.peer, 'k': k, 'm': hmac(p.s, f'yes{self.id}{k}')}, p.at)
        p.say = say
        say()
        self._finish()
        self.redraw()

    def _finish(self):
        p = self.pair
        if not (p.mine and p.theirs) or p.phase == 'done':
            return
        p.phase, p.until = 'done', self.now() + 8000         # keep saying yes for a while: the other side may have missed it
        if not p.gives:
            self.key, self.n, self.u, self.known = xor(p.k, hmac(p.s, 'wrap')[:32]), 0, '', []
            self.live.clear()
        self.near.pop(p.peer, None)
        self.known = [{'id': p.peer, 'name': p.name, 'at': p.at}, *(x for x in self.known if x['id'] != p.peer)][:8]
        self._store()
        self.wake()
        self.redraw()

    def receive(self, text, at):
        if len(text) > 4000:
            return
        try:
            m = json.loads(text)
        except (ValueError, RecursionError):
            return
        if not isinstance(m, dict) or m.get('v') != 1 or not is_hex(m.get('i'), 16) or m['i'] == self.id or m.get('to', self.id) != self.id:
            return
        t, i, p = m.get('t'), m['i'], self.pair
        ours = p and p.peer == i
        if t == 'doc':
            self._heard(m, at)
        elif t == 'here' and self.looking:
            if self.key and any(x['id'] == i for x in self.known):
                return
            old = i in self.near
            if old or len(self.near) < 20:
                self.near[i] = {'name': clean(m.get('name')), 'at': at, 'seen': self.now()}
            if not old:
                self._here()
                self.redraw()
        elif t == 'ask' and self.looking and is_hex(m.get('c'), 64):
            if p and not (ours and p.role == 'A' and p.phase == 'ask' and i < self.id):      # both tapped at once: the lower id leads
                return
            q = self.pair = Pair('B', i, at, m.get('name'), self.now() + 90_000, bool(self.key), self.state['mode'] != 'idle')
            q.c = m['c']
            q.say = lambda: self._packet({'t': 'key', 'to': i, 'p': q.p, 'r': q.r, 'has': q.has, 'on': q.on}, q.at)
            q.say()
            self.redraw()
        elif not ours:
            return
        elif t == 'key' and p.role == 'A' and p.phase == 'ask' and is_hex(m.get('p'), 512) and is_hex(m.get('r'), 32):
            if self._agree(p, m):
                p.say = lambda: self._packet({'t': 'open', 'to': i, 'p': p.p, 'r': p.r, 'has': p.has, 'on': p.on}, p.at)
                p.say()
                self.redraw()
        elif t == 'open' and p.role == 'B' and p.phase == 'ask' and is_hex(m.get('p'), 512) and is_hex(m.get('r'), 32):
            if sha256(m['p'] + m['r']) != p.c or not self._agree(p, m):
                self.pair = None
            p.say = None
            self.redraw()
        elif t == 'yes' and p.s and not p.theirs and m.get('m') == hmac(p.s, f"yes{i}{m.get('k')}") and (m['k'] == '' if p.gives else is_hex(m['k'], 32)):
            p.theirs, p.k = True, m['k']
            self._finish()
        elif t == 'no' and p.phase != 'done':
            self.pair = None
            self.redraw()

    def _heard(self, m, at):
        if not self.key or m.get('g') != self.tag or not isinstance(m.get('b'), str) or m.get('m') != hmac(self.key, m['b']):
            return
        try:
            d = json.loads(m['b'])
            if d['i'] != m['i'] or not whole(d['n']) or type(d['w']) not in (int, float) or not isinstance(d['u'], str) or not isinstance(d['s'], dict):
                return
        except (ValueError, KeyError, TypeError):
            return
        i, t = m['i'], self.now()
        live = self.live.setdefault(i, {'seen': 0, 'clocks': [], 'told': 0})
        was = t - live['seen'] < 90_000
        live['seen'], live['clocks'] = t, live['clocks'][-9:] + [t - d['w']]      # delays only add, so the smallest is closest to the truth
        old, name = next((x for x in self.known if x['id'] == i), None), clean(d.get('name'))
        if not old or old.get('at') != at or old['name'] != name:
            self.known = [{'id': i, 'name': name, 'at': at}, *(x for x in self.known if x['id'] != i)][:8]
            self._store()
        if (d['n'], d['u']) > (self.n, self.u):
            adopt(self.state, d['s'], -min(live['clocks']))
            self.n, self.u, self.seen = int(d['n']), d['u'], shared(self.state, 0)
            self._store()
            self.applied()
        elif (d['n'], d['u']) != (self.n, self.u) and t - live['told'] > 400:
            live['told'] = t
            self._doc(at)
        if not was:
            self.redraw()


class Air:
    """The UDP socket. heard(text, address) runs on the caller's loop, through post(fn)."""
    def __init__(self, heard, post, port=PORT, host=''):
        self.port, self.every, self.when = port, [], 0
        self.sock = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
        self.sock.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
        self.sock.setsockopt(socket.SOL_SOCKET, socket.SO_BROADCAST, 1)
        self.sock.bind((host, port))

        def listen():
            while True:
                try:
                    data, who = self.sock.recvfrom(5000)
                    text = data.decode()
                except UnicodeDecodeError:
                    continue
                except OSError:
                    if self.sock.fileno() < 0:
                        return
                    time.sleep(1)
                    continue
                post(lambda text=text, who=who: heard(text, who[0]))
        threading.Thread(target=listen, daemon=True).start()

    def _everyone(self):
        if time.monotonic() - self.when > 10 or not self.when:       # networks come and go
            self.when = time.monotonic()
            try:
                out = json.loads(subprocess.run(['ip', '-j', '-4', 'addr'], capture_output=True, timeout=2).stdout)
                self.every = [a['broadcast'] for d in out if 'UP' in d.get('flags', []) for a in d.get('addr_info', []) if a.get('broadcast') and not d['ifname'].startswith(('docker', 'br-', 'virbr', 'veth'))]
            except (OSError, ValueError, subprocess.SubprocessError):
                self.every = ['255.255.255.255']
        return self.every

    def send(self, text, to=None):
        for a in [to] if to else self._everyone():
            try:
                self.sock.sendto(text.encode(), (a, self.port))
            except OSError:                                  # no network just now; the next repeat gets through
                pass

    def close(self): self.sock.close()
