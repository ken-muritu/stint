"""Stint for Linux: the timer, its panel, and the button for the cosmic-mac-ui menu bar. stint_app.py is the app for every desktop.
The timing rules are those of web/core.js.
Time is kept in milliseconds against the wall clock, so pausing or sleeping never drifts."""
import json, os, shutil, subprocess, sys, time
import stint_lan
import stint_link as link

VERSION = '2.1.0'

FILE = os.path.expanduser('~/.local/state/mac-ui/stint.json')
STALE, LATE = 3600_000, 2000          # ended over an hour ago: close quietly; ended just now: go on from the exact end
NEW = dict(mode='idle', running=False, endAt=0, leftMs=0, totalMs=0, workMin=25, breakMin=5, sessions=0, day='', autoBreak=True, autoWork=False, sound=True,
           workPresets=[15, 25, 45, 60, 90], breakPresets=[3, 5, 10, 15])


def load(path=FILE):
    s = dict(NEW)
    try:
        raw = json.load(open(path))
        s.update({k: raw[k] for k in s if k in raw and (type(raw[k]) is type(s[k]) or {type(raw[k]), type(s[k])} == {int, float})})
    except (OSError, ValueError, TypeError):
        pass
    s['workMin'], s['breakMin'] = (s[k] if .1 <= s[k] <= 600 else NEW[k] for k in ('workMin', 'breakMin'))
    return s if s['mode'] in ('idle', 'work', 'break') else dict(NEW)


def save(s, path=FILE):
    os.makedirs(os.path.dirname(path), exist_ok=True)
    with open(path + '.tmp', 'w') as f:
        json.dump(s, f)
    os.replace(path + '.tmp', path)


def left(s, now): return max(0, s['endAt'] - now) if s['running'] else s['leftMs']


def clock(ms):
    t = -(-int(ms) // 1000)
    return f'{t // 60:02}:{t % 60:02}'


def phase(s, mode, running, at):
    ms = round(s['workMin' if mode == 'work' else 'breakMin'] * 60) * 1000
    s.update(mode=mode, running=running, leftMs=ms, totalMs=ms, endAt=at + ms)


def toggle(s, now):
    if s['mode'] == 'idle':
        phase(s, 'work', True, now)
    elif s['running']:
        s.update(leftMs=left(s, now), running=False)
    else:
        s.update(running=True, endAt=now + s['leftMs'])


def add(s, minutes, now):
    ms = left(s, now) + minutes * 60_000
    if s['mode'] != 'idle' and ms > 0:
        s.update(totalMs=max(ms, s['totalMs'] + minutes * 60_000), leftMs=ms, endAt=now + ms if s['running'] else s['endAt'])


def stop(s): s.update(mode='idle', running=False, endAt=0, leftMs=0, totalMs=0)


def count(s, at):
    day = time.strftime('%F', time.localtime(at / 1000))
    s.update(sessions=s['sessions'] + 1 if s['day'] == day else 1, day=day)


def skip(s, at, done=False):
    """On to the next phase. Only a finished work block counts."""
    if s['mode'] == 'work':
        if done:
            count(s, at)
        phase(s, 'break', s['autoBreak'], at)
    elif s['mode'] == 'break':
        phase(s, 'work', s['autoWork'], at)


KEY = int('e0ed222066eef20508e68a59de4b2fba663a192f6fee4837185799a855e0335bf45ff112733f0063243afdc71dc81757c5dfca913b6879c6c661e2c0c849257976e7a1dbe2bad12e1eedf2bc75d23e225712f0d09985f3a9b4bd2f49fd0b606ebc6eedee84421f02c797146e15be4617bc66ce1e1ed804e2111c5a19c70981adb6b49a2692a029a785adfba35a373c1a48b67f597b2d4f55a003793e301411884c5753219d424f8a4828b1c496f35ef9cc6ad99b59490d50082dc9b6d591d6b46854c6c07fc9b3d1a5a7b6251c2db50e62e762f933688fcd339c835183f4a0feb76357671c82c45893d77b9b046c8b3f23989a39c423dd243c1e6714aba9e434d9930bafeb09c524ac1def6ea67ba5d17e0b13ee69444e4d9076d5a2a780233322a5bcb1afe9589b5318b45233f62f4df006788c5cdd58d04934f2f677d0f886ee2da3af1121e9048f26768ef29a0eb3860f897f1dbc186737fec1b701c863b18b20d3353239d4c3848a3ca598ddf5d057abf70211a7ed9b697e90305321f67b', 16)


def ours(data, mark):
    """Whether these bytes carry our signature (RSA, SHA-256, PKCS #1), the key the Android and Windows apps check too."""
    import hashlib
    size = (KEY.bit_length() + 7) // 8
    tail = bytes.fromhex('3031300d060960864801650304020105000420') + hashlib.sha256(data).digest()
    return len(mark) == size and pow(int.from_bytes(mark, 'big'), 65537, KEY).to_bytes(size, 'big') == b'\0\1' + b'\xff' * (size - len(tail) - 3) + b'\0' + tail


def number(v): return [int(n) for n in v.split('.')]


def update(into):
    """Fetch a newer release from GitHub into a folder. True when Stint should start again to use it."""
    import io, tempfile, urllib.request, zipfile
    repo = 'https://github.com/ken-muritu/stint/releases'
    try:
        with urllib.request.urlopen(repo + '/latest', timeout=20) as r:
            tag = r.url.rsplit('/v', 1)[-1]
        if number(tag) <= number(VERSION):
            return False
        get = lambda f: urllib.request.urlopen(f'{repo}/download/v{tag}/{f}', timeout=60).read(5_000_000)
        data = get('stint-linux.zip')
        if not ours(data, get('stint-linux.zip.sig')):
            raise ValueError('the signature is not ours')
        z = zipfile.ZipFile(io.BytesIO(data))
        names = [n for n in z.namelist() if '/' not in n]
        with tempfile.TemporaryDirectory() as d:
            for n in names:
                open(f'{d}/{n}', 'wb').write(z.read(n))
            subprocess.run([sys.executable, 'test_rules.py'], cwd=d, check=True, timeout=30, capture_output=True)      # never swap in one that does not run
        os.makedirs(into, exist_ok=True)
        for n in names:
            open(f'{into}/{n}.new', 'wb').write(z.read(n))
        for n in names:
            os.replace(f'{into}/{n}.new', f'{into}/{n}')
        return True
    except (OSError, ValueError, KeyError, subprocess.SubprocessError, zipfile.BadZipFile) as e:
        print('stint: no update:', e, flush=True)
        return False


def chime():
    """The three notes of the other Stints, through whichever player this system has."""
    import array, math, tempfile, wave
    path = os.path.join(os.environ.get('XDG_RUNTIME_DIR') or tempfile.gettempdir(), 'stint-chime.wav')
    if not os.path.exists(path):
        rate, notes = 44100, array.array('h', bytes(2 * int(44100 * 1.1)))
        for i, hz in enumerate((660, 880, 990)):
            for n in range(int(rate * .6)):
                t = n / rate
                notes[int(rate * .22 * i) + n] += int(8000 * min(1, t / .02) * math.exp(-7 * t) * math.sin(2 * math.pi * hz * t))
        with wave.open(path + '.new', 'wb') as w:
            w.setparams((1, 2, rate, 0, 'NONE', ''))
            w.writeframes(notes.tobytes())
        os.replace(path + '.new', path)
    for play in (['pw-play'], ['paplay'], ['aplay', '-q'], ['ffplay', '-nodisp', '-autoexit', '-loglevel', 'quiet'], ['mpv', '--really-quiet']):
        if shutil.which(play[0]):
            return subprocess.Popen([*play, path], start_new_session=True, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)


def tick(s, now):
    """'break' or 'work' when that phase has just begun, 'expired' when an old one was closed, else None."""
    if not s['running'] or now < s['endAt']:
        return None
    late = now - s['endAt']
    if late > STALE:
        if s['mode'] == 'work':
            count(s, s['endAt'])
        stop(s)
        return 'expired'
    skip(s, s['endAt'] if late <= LATE else now, done=True)
    return s['mode']


CSS = '''
window.macbar .stint > button { min-height: 24px; padding: 0 9px; margin: 4px 0; border: none; border-radius: 5px; background: none; box-shadow: none; color: @fg@; font: 500 13px Inter, sans-serif; font-feature-settings: "tnum"; }
window.macbar .stint > button:hover, window.macbar .stint > button:checked { background: @hl@; }
window.macbar .stint popover > contents { background: rgba(38,38,42,.97); color: white; border: none; border-radius: 18px; padding: 12px; box-shadow: 0 10px 34px rgba(0,0,0,.45), 0 0 0 .5px rgba(255,255,255,.18); }
.stint .pane button { border: none; box-shadow: none; outline-offset: 1px; background: rgba(255,255,255,.12); color: white; border-radius: 99px; padding: 0; min-width: 32px; min-height: 32px; transition: background 120ms; }
.stint .pane button:hover { background: rgba(255,255,255,.2); }
.stint .pane button:disabled { opacity: .35; }
.stint .pane button.main { min-width: 52px; min-height: 52px; background: #0a84ff; }
.stint .pane button.main:hover { background: #3b9bff; }
.stint .rest button.main { background: #30d158; }
.stint .rest button.main:hover { background: #52dc75; }
.stint .big { font-size: 34px; font-weight: 300; letter-spacing: -.5px; font-feature-settings: "tnum"; }
.stint .long { font-size: 27px; }
.stint .what { font-size: 12px; font-weight: 600; }
.stint .sub { opacity: .65; font-size: 11px; font-feature-settings: "tnum"; }
.stint .seg { background: rgba(255,255,255,.09); border-radius: 9px; padding: 2px; }
.stint .pane .seg button { background: none; border-radius: 7px; min-width: 30px; min-height: 24px; font-size: 12px; font-weight: 500; }
.stint .pane .seg button:hover { background: rgba(255,255,255,.08); }
.stint .pane .seg button.on { background: rgba(255,255,255,.24); font-weight: 600; }
.stint .pane button.more { background: none; min-height: 22px; font-size: 11px; font-weight: 500; color: rgba(255,255,255,.65); }
.stint .pane button.more:hover { color: white; }
.stint .card { background: rgba(255,255,255,.09); border-radius: 13px; padding: 10px 12px; }
.stint .card switch { min-width: 36px; min-height: 20px; border: none; border-radius: 99px; background: rgba(255,255,255,.2); }
.stint .card switch:checked { background: #30d158; }
.stint .card switch slider { min-width: 18px; min-height: 18px; margin: 1px; border: none; border-radius: 99px; background: white; box-shadow: 0 1px 2px rgba(0,0,0,.3); }
.stint .code { font-size: 26px; font-weight: 300; letter-spacing: 1px; font-feature-settings: "tnum"; }
.stint .card entry { background: rgba(255,255,255,.12); color: white; border: none; box-shadow: none; border-radius: 9px; min-height: 28px; padding: 0 9px; font-size: 12px; }
.stint .pane button.word { border-radius: 9px; min-height: 28px; padding: 0 11px; font-size: 12px; font-weight: 500; }
.stint .card switch image { color: transparent; }
.stint .pane button.word.strong { background: #0a84ff; }
.stint .pane button.word.strong:hover { background: #3b9bff; }
'''
WORK, BREAK = (15, 25, 45, 60, 90), (3, 5, 10, 15)
STEPS = (5, 10, 15, 20, 25, 30, 35, 40, 45, 50, 60, 75, 90, 120, 180)


def ring(size, thick, colour, share, idle):
    """What is left, as an arc that empties clockwise."""
    import math
    from gi.repository import Gtk
    a = Gtk.DrawingArea(content_width=size, content_height=size, valign=Gtk.Align.CENTER, halign=Gtk.Align.CENTER)

    def paint(_a, c, w, h):
        r, g, b, o = colour(a)
        c.set_line_width(thick)
        c.set_line_cap(1)
        c.set_source_rgba(r, g, b, o * .25)
        c.arc(w / 2, h / 2, (size - thick) / 2, 0, 2 * math.pi)
        c.stroke()
        f = share()
        if f > 0:
            c.set_source_rgba(r, g, b, o)
            c.arc(w / 2, h / 2, (size - thick) / 2, -math.pi / 2 + 2 * math.pi * (1 - f), 1.5 * math.pi)
            c.stroke()
        if size < 20 and idle():                             # at rest the small ring is a clock face
            c.set_line_width(1.5)
            c.move_to(w / 2, h / 2 - 3.4)
            c.line_to(w / 2, h / 2)
            c.line_to(w / 2 + 2.4, h / 2)
            c.stroke()
    a.set_draw_func(paint)
    return a


def panel(visible, faced, again_with, folder=os.path.dirname(FILE), code_in=os.path.dirname(os.path.abspath(__file__)), extras=()):
    """The timer and its panel, for whoever shows it. visible() says whether anyone can see it, faced(timer) redraws what is outside
    it, again_with() starts the program again on a new version. extras are more switches: (name, read, write)."""
    import threading
    import types
    from gi.repository import Gio, GLib, Gtk
    file = folder + '/stint.json'
    s, timer = load(file), [0]
    now = lambda: int(time.time() * 1000)

    def share(): return left(s, now()) / s['totalMs'] if s['mode'] != 'idle' and s['totalMs'] else 1

    def box(cls='', vertical=False, **k):
        b = Gtk.Box(orientation=Gtk.Orientation.VERTICAL if vertical else Gtk.Orientation.HORIZONTAL, **k)
        if cls:
            b.add_css_class(cls)
        return b

    def label(cls, **k):
        w = Gtk.Label(**k)
        w.add_css_class(cls)
        return w

    def press(content, fn, tip='', cls=''):
        w = Gtk.Button(valign=Gtk.Align.CENTER, tooltip_text=tip or None)
        w.set_child(Gtk.Image(icon_name=content, pixel_size=16) if content.endswith('symbolic') else Gtk.Label(label=content))
        if cls:
            w.add_css_class(cls)
        w.connect('clicked', lambda _w: do(fn))
        return w

    def tint(_a):
        r, g, b = (.19, .82, .35) if s['mode'] == 'break' else (.04, .52, 1)
        return r, g, b, .5 if s['mode'] != 'idle' and not s['running'] else 1

    pane = box('pane', True, spacing=12, width_request=248)

    def nudge(way):
        if s['mode'] != 'idle':
            return add(s, way, now())
        nearer = [c for c in STEPS if (c > s['workMin'] if way > 0 else c < s['workMin'])]
        if nearer:
            s['workMin'] = min(nearer) if way > 0 else max(nearer)
    dial, large = Gtk.Overlay(), ring(140, 7, tint, share, lambda: False)
    dial.set_child(large)
    mid = box(vertical=True, valign=Gtk.Align.CENTER, halign=Gtk.Align.CENTER, spacing=0)
    what, big, until = label('what'), label('big'), label('sub')
    for w in (what, big, until):
        mid.append(w)
    dial.add_overlay(mid)
    top, less, extra = Gtk.CenterBox(), press('list-remove-symbolic', lambda: nudge(-1)), press('list-add-symbolic', lambda: nudge(1))
    top.set_start_widget(less)
    top.set_center_widget(dial)
    top.set_end_widget(extra)
    pane.append(top)

    keys = box(spacing=16, halign=Gtk.Align.CENTER)
    end = press('media-playback-stop-symbolic', lambda: stop(s), 'Stop')
    go = press('media-playback-start-symbolic', lambda: toggle(s, now()), cls='main')
    go.get_child().set_pixel_size(22)
    jump = press('media-skip-forward-symbolic', lambda: skip(s, now()), 'Skip to the next part')
    for w in (end, go, jump):
        keys.append(w)
    pane.append(keys)

    def segments(key, choices):
        r = box('seg', homogeneous=True)
        cells = [(m, press(str(m), lambda m=m: s.__setitem__(key, m), f'{m} minutes')) for m in choices]
        for _m, w in cells:
            r.append(w)
        return r, lambda: [(w.add_css_class if m == s[key] else w.remove_css_class)('on') for m, w in cells]
    work, show_work = segments('workMin', WORK)
    pane.append(work)

    card, fold = box('card', True, spacing=10), Gtk.Revealer(transition_type=Gtk.RevealerTransitionType.NONE, visible=False)
    rest, show_rest = segments('breakMin', BREAK)
    line = box(spacing=10)
    line.append(Gtk.Label(label='Break', xalign=0, hexpand=True))
    line.append(rest)
    card.append(line)
    switches = {}
    for name, key in (('Start breaks automatically', 'autoBreak'), ('Start work automatically', 'autoWork'), ('Chime', 'sound')):
        r, sw = box(), Gtk.Switch(active=s[key], valign=Gtk.Align.CENTER)
        r.append(Gtk.Label(label=name, xalign=0, hexpand=True))
        switches[key] = sw
        sw.connect('notify::active', lambda w, _p, k=key: s[k] != w.get_active() and do(lambda: s.__setitem__(k, w.get_active())))
        r.append(sw)
        card.append(r)
    for name, read, write in extras:
        r, sw = box(), Gtk.Switch(active=read(), valign=Gtk.Align.CENTER)
        r.append(Gtk.Label(label=name, xalign=0, hexpand=True))
        sw.connect('notify::active', lambda w, _p, write=write: write(w.get_active()))
        r.append(sw)
        card.append(r)
    # Linked devices: one timer on all of them
    more_cards, devices = box(vertical=True, spacing=10), box('card', True, spacing=9)
    head, how = box(), label('sub', xalign=1, hexpand=True)
    head.append(Gtk.Label(label='Devices', xalign=0))
    head.append(how)
    devices.append(head)
    para = lambda: label('sub', xalign=0, wrap=True, max_width_chars=30)
    note, near, digits, answer = para(), box(vertical=True, spacing=6), label('code'), box(spacing=8, homogeneous=True)
    answer.append(press('Cancel', lambda: air.cancel(), cls='word'))
    yes = press('They match', lambda: air.confirm(), cls='word')
    yes.add_css_class('strong')
    answer.append(yes)
    unlink = press('Unlink', lambda: (net.stop(), air.unlink(), pin.set_label(''), said.set_label('')), cls='word')
    apart = press('Devices that are apart', lambda: own.set_visible(not own.get_visible()), cls='more')
    own, about = box(vertical=True, spacing=9, visible=False), para()
    about.set_label("Linking works over the same Wi-Fi or hotspot. To link from anywhere, run Stint's small server yourself and enter its address on each device.")
    entry = lambda hint, **k: Gtk.Entry(placeholder_text=hint, hexpand=True, width_chars=8, **k)
    where, typed = entry('Server address', input_purpose=Gtk.InputPurpose.URL), entry('6-digit code', max_length=7, input_purpose=Gtk.InputPurpose.DIGITS)
    joins, pin, said = box(spacing=8), label('code'), para()
    joins.append(typed)
    joins.append(press('Link', lambda: claim(typed.get_text()), cls='word'))
    typed.connect('activate', lambda _w: claim(typed.get_text()))
    for w in (about, where, joins, press('Show a code', lambda: offer(), cls='word'), pin, said):
        own.append(w)
    for w in (note, near, digits, answer, unlink, apart, own):
        devices.append(w)

    def say(t):
        said.set_label(t)
        draw()

    def server():
        at = link.address(where.get_text())
        if not at:
            say("Enter the server's address first, such as stint.example.com.")
        elif at != net.server:
            if net.code:
                net.stop()
            net.server = at
        return at

    def refused(a):
        return {None: 'Could not reach the server. Check the address and your connection.', 'nope': 'No such code. It may have expired, or a digit is off.',
                'closed': 'This server is private.'}.get(a and a.get('type'), 'The server is busy. Try again in a minute.')

    def join(code):
        air.unlink()
        net.join(code)

    def offer():
        if not server():
            return
        code = net.code or link.new_code()

        def got(a):
            if not a or a.get('type') != 'pin':
                return say(refused(a))
            if not net.code:
                join(code)
            pin.set_label(f"{a['pin'][:3]} {a['pin'][3:]}")
            GLib.timeout_add(a.get('ttl', 300_000), lambda: (pin.set_label(''), say(''))[0])
            say('Type it on your other devices within 5 minutes.')
        say('Getting a code…')
        net.ask({'type': 'offer', 'code': code}, got)

    def claim(text):
        six = ''.join(text.split())
        if not server():
            return
        if len(six) != 6 or not six.isdigit():
            return say('Type the 6 digits shown on the other device.')

        def got(a):
            if a and a.get('type') == 'code' and len(a.get('code', '')) == 32:
                typed.set_text('')
                join(a['code'])
                return say('')
            say(refused(a))
        say('Checking…')
        net.ask({'type': 'claim', 'pin': six}, got)

    def draw_links():
        p, linked = air.pair, bool(net.code or air.key)
        busy = bool(p and p.phase != 'done')
        check = busy and p.phase == 'check'
        how.set_label(net.status if net.code else 'Linked' if air.key else 'Not linked')
        note.set_label(f"{p.name}: {('now tap the same on the other device.' if p.mine else 'does it show the same number?') if check else 'connecting…'}" if busy
                       else 'Linked through your server.' if net.code
                       else '\n'.join(f"{x['name']}, {'nearby' if x['near'] else 'not on this network'}" for x in air.peers()) or 'Waiting for the other device' if air.key
                       else 'Choose one to link it.' if air.near else 'Open Stint on another device on this Wi-Fi or hotspot. It appears here.')
        digits.set_visible(bool(check))
        digits.set_label(p.digits if check else '')
        answer.set_visible(busy)
        yes.set_visible(bool(check and not p.mine))
        unlink.set_visible(linked and not busy)
        apart.set_visible(not busy)
        joins.set_visible(not net.code)
        for w in (pin, said):
            w.set_visible(bool(w.get_label()))
        shown = [] if busy or net.code else [(i, d['name']) for i, d in air.near.items()]
        if shown != getattr(near, 'shown', None):            # rebuilt only when the list changed, so a click is never lost
            near.shown = shown
            while near.get_first_child():
                near.remove(near.get_first_child())
            for i, name in shown:
                w = press(name, lambda i=i: air.ask(i), cls='word')
                w.add_css_class('strong')
                near.append(w)
        near.set_visible(bool(shown))

    def pulse():
        """One turn a second while devices are linked or looked for; otherwise the network is left alone."""
        look = visible() and fold.get_visible()
        if look != air.looking:
            air.looking = look
            air.look(look)
        if look or air.key or air.pair:
            if not wire[0]:
                try:
                    wire[0] = stint_lan.Air(lambda t, who: air.receive(t, who), post)
                except OSError as e:
                    print('stint: no network:', e, flush=True)
            air.tick()
            if not pulse.on:
                pulse.on = GLib.timeout_add(1000, lambda: (setattr(pulse, 'on', 0), pulse())[0] or False)
        elif wire[0]:
            wire[0].close()
            wire[0] = None
    pulse.on, wire = 0, [None]
    more_cards.append(card)
    more_cards.append(devices)
    fold.set_child(more_cards)
    foot = Gtk.CenterBox()
    today = label('sub')

    def unfold(on):
        fold.set_visible(on)
        fold.set_reveal_child(on)
        pulse()
        more.get_child().set_label('Hide options' if on else 'Options')
    more = press('Options', lambda: unfold(not fold.get_visible()), cls='more')
    foot.set_start_widget(today)
    foot.set_end_widget(more)
    pane.append(fold)
    pane.append(foot)

    def tell(kind):
        head, body = {'break': ('Work block done', f"Take {s['breakMin']:g} minutes."), 'work': ('Break over', f"Next: {s['workMin']:g} minutes of work.")}[kind]
        body += '' if s['running'] else ' Press play when ready.'
        try:
            hints = {'desktop-entry': GLib.Variant('s', 'tech.daelus.stint'), 'suppress-sound': GLib.Variant('b', True), 'urgency': GLib.Variant('y', 1)}
            bus = Gio.bus_get_sync(Gio.BusType.SESSION)
            bus.call('org.freedesktop.Notifications', '/org/freedesktop/Notifications', 'org.freedesktop.Notifications', 'Notify',
                     GLib.Variant('(susssasa{sv}i)', ('Stint', 0, 'tech.daelus.stint' if extras else 'alarm-symbolic', head, body, [], hints, -1)), None, Gio.DBusCallFlags.NONE, 5000, None, None)
        except GLib.Error as e:
            print('stint:', e.message, flush=True)
        try:
            if s['sound']:
                chime()
        except OSError as e:
            print('stint:', e, flush=True)

    def draw():
        t, idle, rests = left(s, now()), s['mode'] == 'idle', s['mode'] == 'break'
        faced(me)
        if not visible():                                    # the panel costs nothing while closed
            return
        large.queue_draw()
        what.set_label('Break' if rests else 'Work')
        face_time = clock(s['workMin'] * 60_000 if idle else t)
        big.set_label(face_time)
        (big.add_css_class if len(face_time) > 5 else big.remove_css_class)('long')
        until.set_label('minutes' if idle else time.strftime('until %-I:%M %p', time.localtime(s['endAt'] / 1000)) if s['running'] else 'paused')
        (pane.add_css_class if rests else pane.remove_css_class)('rest')
        go.get_child().set_from_icon_name(f"media-playback-{'pause' if s['running'] else 'start'}-symbolic")
        go.set_tooltip_text('Pause' if s['running'] else 'Start' if idle else 'Resume')
        less.set_tooltip_text('Shorter' if idle else 'One minute less')
        extra.set_tooltip_text('Longer' if idle else 'One minute more')
        for w in (end, jump):
            w.set_sensitive(not idle)
        work.set_visible(idle)
        for k, w in switches.items():
            w.set_active(s[k])
        draw_links()
        n = s['sessions'] if s['day'] == time.strftime('%F') else 0
        today.set_label(f'{n} done today' if n else 'None done today')
        show_work()
        show_rest()

    def beat():
        timer[0] = 0
        due = s['endAt']
        kind = tick(s, now())
        if kind:
            save(s, file)
            net.changed(due)
            air.changed(due)
        if kind in ('break', 'work'):
            tell(kind)
        draw()
        if s['running']:                                     # nothing runs while idle or paused
            timer[0] = GLib.timeout_add(left(s, now()) % 1000 + 5, beat)
        return False

    def do(fn):
        fn()
        save(s, file)
        net.changed()
        air.changed()
        again()

    def again():
        if timer[0]:
            GLib.source_remove(timer[0])
        beat()

    def applied():
        save(s, file)
        again()
    later = lambda ms, fn: GLib.timeout_add(ms, lambda: bool(fn()) and False)
    post = lambda fn: GLib.idle_add(lambda: bool(fn()) and False)

    def keep(memo):
        os.makedirs(folder, exist_ok=True)
        with os.fdopen(os.open(folder + '/stint-lan.json', os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600), 'w') as f:
            json.dump(memo, f)

    def shown():
        if air:
            draw()
            pulse()
    try:
        memo = json.load(open(folder + '/stint-lan.json'))
    except (OSError, ValueError):
        memo = {}
    me = types.SimpleNamespace(s=s, share=share, left=lambda: left(s, now()), pane=pane)
    air = None
    net = link.Link.__new__(link.Link)                       # draw() already looks at it
    net.code, net.status, net.server = None, '', None
    air = stint_lan.Lan(lambda text, to: wire[0] and wire[0].send(text, to), GLib.get_host_name().split('.')[0], s, applied, shown, keep, memo=memo)
    net.__init__(s, applied, lambda: draw(), post, later, folder + '/stint-link.json')
    where.set_text((net.server or '').replace('wss://', ''))

    def check():                                             # a minute after starting, then twice a day
        threading.Thread(target=lambda: update(code_in) and GLib.idle_add(fresh), daemon=True).start()
        GLib.timeout_add_seconds(43_200, lambda: check())
        return False

    def fresh():                                             # begin again on the new version once the panel is closed; the timer is on disk
        if visible():
            GLib.timeout_add_seconds(60, fresh)
        else:
            again_with()
        return False
    if not os.environ.get('STINT_NO_UPDATE'):
        GLib.timeout_add_seconds(60, check)
    Gio.NetworkMonitor.get_default().connect('network-changed', lambda _m, up: up and air.wake())
    me.air, me.draw, me.unfold, me.linked = air, draw, unfold, lambda: bool(net.code or air.key)
    me.toggle, me.nudge = lambda: do(lambda: toggle(s, now())), lambda way: do(lambda: nudge(way))
    me.command = lambda k: claim(k[5:]) if k.startswith('link:') else {'toggle': me.toggle, 'skip': lambda: do(lambda: skip(s, now())), 'stop': lambda: do(lambda: stop(s)),
                           'options': lambda: unfold(True), 'offer': offer, 'unlink': lambda: (net.stop(), air.unlink())}.get(k, draw)()
    beat()
    pulse()
    return me


def button():
    """The button in the menu bar, with the panel under it."""
    from gi.repository import Gtk
    b = Gtk.MenuButton(always_show_arrow=False, tooltip_text='Stint: right-click to start or pause')
    b.add_css_class('stint')
    pop, text, face = Gtk.Popover(has_arrow=False), Gtk.Label(), Gtk.Box(spacing=6)

    def ink(a):
        c = a.get_color()
        return c.red, c.green, c.blue, c.alpha
    small = ring(14, 2.2, ink, lambda: me[0].share() if me else 1, lambda: not me or me[0].s['mode'] == 'idle')
    me = []

    def faced(p):
        text.set_visible(p.s['mode'] != 'idle')
        text.set_label(clock(p.left()))
        face.set_opacity(1 if p.s['running'] or p.s['mode'] == 'idle' else .55)
        small.queue_draw()
    me.append(panel(pop.get_visible, faced, lambda: subprocess.Popen(['systemctl', '--user', 'restart', 'macbar'], start_new_session=True)))
    p = me[0]
    face.append(small)
    face.append(text)
    b.set_child(face)
    pop.set_offset(0, 5)
    pop.set_child(p.pane)
    b.set_popover(pop)
    c = Gtk.GestureClick(button=3)
    c.connect('pressed', lambda *_a: p.toggle())
    b.add_controller(c)

    def typing(on):                                          # the bar takes the keyboard only while its panel is open
        try:
            from gi.repository import Gtk4LayerShell as LS
            LS.set_keyboard_mode(b.get_root(), LS.KeyboardMode.ON_DEMAND if on else LS.KeyboardMode.NONE)
        except (ImportError, TypeError):
            pass
    pop.connect('show', lambda _p: (typing(True), p.draw()))
    pop.connect('closed', lambda _p: (typing(False), p.unfold(False)))
    b.command = lambda k: b.popup() if k == 'open' else p.command(k)
    p.draw()
    return b
