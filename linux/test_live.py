"""Two Linux timers against a running relay: pair with a code, then follow each other. python3 linux/test_live.py wss://your-server [code]"""
import os, queue, sys, tempfile, threading, time
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import stint as t, stint_link as l
if sys.argv[1].startswith('ws:'): l.address = lambda s: s        # a relay on this computer
Q = queue.Queue(); d = tempfile.mkdtemp()
def later(ms, fn): x = threading.Timer(ms / 1000, Q.put, (fn,)); x.daemon = True; x.start()
def make(n): s = dict(t.NEW); k = l.Link(s, lambda: None, lambda: None, Q.put, later, f'{d}/{n}'); k.server = sys.argv[1]; return s, k
def until(ok, what):
    end = time.time() + 45
    while not ok():
        assert time.time() < end, 'timed out: ' + what
        try: Q.get(timeout=.05)()
        except queue.Empty: pass
a, A = make('a'); b, B = make('b'); got = []; code = (sys.argv[2:] or [l.new_code()])[0]
A.start(code); until(lambda: A.status == 'Linked', 'first linked')
A.ask({'type': 'offer', 'code': code}, got.append); until(lambda: got, 'pin'); B.ask({'type': 'claim', 'pin': got[0]['pin']}, got.append); until(lambda: len(got) > 1, 'claim'); assert got[1]['code'] == code
t.toggle(a, l.now()); A.changed(); B.join(code); until(lambda: b['running'], 'join shows the timer'); assert abs(a['endAt'] - b['endAt']) < 1500, a['endAt'] - b['endAt']
t.toggle(b, l.now()); B.changed(); until(lambda: not a['running'] and a['mode'] == 'work', 'pause crosses'); until(lambda: B.pending is None, 'saved')
A._drop(); t.stop(a); A.changed(); assert A.pending; A._connect(); until(lambda: b['mode'] == 'idle', 'an action made offline arrives')
_, C = make('b'); until(lambda: C.status == 'Linked', 'link survives a restart'); A.ask({'type': 'claim', 'pin': '000000'}, got.append); until(lambda: len(got) > 2, 'wrong pin'); assert got[2]['type'] == 'nope', got[2]
print('linux link ok')
