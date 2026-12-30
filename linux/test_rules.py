import os, sys, tempfile
h = os.path.dirname(os.path.abspath(__file__)); sys.path[:0] = [h, os.path.join(h, '../dock')]
import stint as t, stint_link as l
T = 1_800_000_000_000; M = 60_000
s = dict(t.NEW); t.toggle(s, T); assert (s['mode'], t.left(s, T)) == ('work', 25 * M)
t.toggle(s, T + 5 * M); assert not s['running'] and t.left(s, T + 99 * M) == 20 * M          # paused: no drift
t.toggle(s, T + 60 * M); assert s['endAt'] == T + 80 * M
t.add(s, 5, T + 60 * M); assert t.left(s, T + 60 * M) == 25 * M; t.add(s, -99, T + 60 * M); assert t.left(s, T + 60 * M) == 25 * M
end = s['endAt']; assert t.tick(s, end - 1) is None and t.tick(s, end + 500) == 'break'
assert s['running'] and s['endAt'] == end + 5 * M and s['sessions'] == 1                     # starts from the exact end
assert t.tick(s, end + 5 * M) == 'work' and not s['running'] and s['leftMs'] == 25 * M       # work waits
t.toggle(s, T); t.skip(s, T); assert s['mode'] == 'break' and s['sessions'] == 1             # skipped work does not count
assert t.tick(s, s['endAt'] + 2 * t.STALE) == 'expired' and s['mode'] == 'idle'
assert (t.clock(0), t.clock(1), t.clock(1500_000), t.clock(7200_000)) == ('00:00', '00:01', '25:00', '120:00')
with tempfile.TemporaryDirectory() as d:
    f = d + '/x/s.json'; assert t.load(f) == t.NEW; t.save(s, f); assert t.load(f) == s
    for bad in ('', '[]', '{"mode":"x"}', '{"workMin":-4,"running":"yes"}'): open(f, 'w').write(bad); assert t.load(f) == t.NEW, bad
w = dict(t.NEW); t.toggle(w, T); n = dict(t.NEW); l.adopt(n, l.shared(w, 7000), 4000); assert n['running'] and n['endAt'] == w['endAt'] + 3000 and l.shared(n, 4000) == l.shared(w, 7000)
l.adopt(n, {'mode': 'zzz', 'workMin': 'x', 'breakMin': -1, 'running': 1, 'sessions': None, 'workPresets': [0]}, 0); assert n['mode'] == 'work' and n['workMin'] == 25 and n['workPresets'] == t.NEW['workPresets'] and not n['running']
print('stint rules ok')
