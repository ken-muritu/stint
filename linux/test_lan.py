"""A Python device pairs with a JS one (or any program given) over real sockets on this computer, and they follow each other.
python3 linux/test_lan.py [command of the other device]"""
import json, os, queue, shutil, subprocess, sys, threading, time
here = os.path.dirname(os.path.abspath(__file__)); sys.path.insert(0, here)
import stint as t, stint_lan as l
Q, js, s = queue.Queue(), {}, dict(t.NEW)
def run(ok, what, limit=15):
    end = time.time() + limit; beat = 0
    while not ok():
        assert time.time() < end, f'timed out: {what} {js}'
        if time.time() > beat: beat = time.time() + .2; lan.tick()
        try: Q.get(timeout=.05)()
        except queue.Empty: pass
for leads in ('python', 'js'):
    s = dict(t.NEW); js.clear()
    air = l.Air(lambda text, who: lan.receive(text, who), Q.put, host='127.0.0.2')
    lan = l.Lan(lambda text, to: air.send(text, to or '127.0.0.3'), 'Python é', s, lambda: None)
    peer = subprocess.Popen([*(sys.argv[1:] or [shutil.which('node') or os.path.expanduser('~/.local/bin/node'), here + '/../tests/lan.peer.mjs']), '127.0.0.3', '127.0.0.2'], stdin=subprocess.PIPE, stdout=subprocess.PIPE, text=True)
    threading.Thread(target=lambda out=peer.stdout: [Q.put(lambda d=json.loads(x): js.update(d)) for x in out], daemon=True).start()
    tell = lambda c: (peer.stdin.write(c + '\n'), peer.stdin.flush())
    t.toggle(s, lan.now()); lan.changed(); lan.look(True)
    run(lambda: lan.near and js.get('near'), 'see each other')
    lan.ask(next(iter(lan.near))) if leads == 'python' else tell('ask')
    run(lambda: lan.pair and lan.pair.phase == 'check' and (js.get('pair') or {}).get('phase') == 'check', 'numbers'); assert lan.pair.digits == js['pair']['digits']
    lan.confirm(); tell('yes'); run(lambda: lan.key and js['key'] == lan.key, 'linked')
    if leads == 'python': run(lambda: js['running'], 'timer crosses')
    else: run(lambda: s['mode'] == js['mode'], 'the asking side leads'); tell('toggle') if js['mode'] == 'idle' else None
    run(lambda: s['running'] and js['running'], 'both run'); tell('yes'); run(lambda: abs(js['left'] - t.left(s, lan.now())) < 700, 'same time')
    tell('toggle'); run(lambda: not s['running'], 'js pauses python'); t.toggle(s, lan.now()); lan.changed(); run(lambda: js['running'], 'python resumes js')
    peer.kill(); air.close()
print('lan: both sides agree')
