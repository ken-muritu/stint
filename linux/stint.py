"""Stint in the menu bar: work, rest, repeat. The timing rules are those of web/core.js in ken-muritu/stint.
Time is kept in milliseconds against the wall clock, so pausing or sleeping never drifts."""
import json, os, subprocess, sys, time
import stint_link as link

VERSION = '2.0.1'

FILE = os.path.expanduser('~/.local/state/mac-ui/stint.json')
STALE, LATE = 3600_000, 2000          # ended over an hour ago: close quietly; ended just now: go on from the exact end
SOUND = '/usr/share/sounds/freedesktop/stereo/complete.oga'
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


def update():
    """Fetch a newer release from GitHub over these files. True when the menu bar should start again to use it."""
    import io, tempfile, urllib.request, zipfile
    repo, here = 'https://github.com/ken-muritu/stint/releases', os.path.dirname(os.path.abspath(__file__))
    try:
        with urllib.request.urlopen(repo + '/latest', timeout=20) as r:
            tag = r.url.rsplit('/v', 1)[-1]
        num = lambda v: [int(n) for n in v.split('.')]
        if num(tag) <= num(VERSION):
            return False
        with urllib.request.urlopen(f'{repo}/download/v{tag}/stint-linux.zip', timeout=60) as r:
            z = zipfile.ZipFile(io.BytesIO(r.read(5_000_000)))
        with tempfile.TemporaryDirectory() as d:
            names = ('stint.py', 'stint_link.py', 'test_rules.py')
            for n in names:
                open(f'{d}/{n}', 'wb').write(z.read(n))
            subprocess.run([sys.executable, 'test_rules.py'], cwd=d, check=True, timeout=30, capture_output=True)      # never swap in one that does not run
            for n in names[:2]:
                open(f'{here}/{n}.new', 'wb').write(z.read(n))
            for n in names[:2]:
                os.replace(f'{here}/{n}.new', f'{here}/{n}')
        return True
    except (OSError, ValueError, KeyError, subprocess.SubprocessError, zipfile.BadZipFile) as e:
        print('stint: no update:', e, flush=True)
        return False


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
'''
WORK, BREAK = (15, 25, 45, 60, 90), (3, 5, 10, 15)
STEPS = (5, 10, 15, 20, 25, 30, 35, 40, 45, 50, 60, 75, 90, 120, 180)


def button():
    import math
    import threading
    from gi.repository import GLib, Gtk
    s, timer = load(), [0]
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

    def ring(size, thick, colour):
        """What is left, as an arc that empties clockwise."""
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
        def hands(_a, c, w, h):
            paint(_a, c, w, h)
            if s['mode'] == 'idle':                          # at rest the small ring is a clock face
                c.set_line_width(1.5)
                c.move_to(w / 2, h / 2 - 3.4)
                c.line_to(w / 2, h / 2)
                c.line_to(w / 2 + 2.4, h / 2)
                c.stroke()
        a.set_draw_func(hands if size < 20 else paint)
        return a

    def ink(a):
        c = a.get_color()
        return c.red, c.green, c.blue, c.alpha

    def tint(_a):
        r, g, b = (.19, .82, .35) if s['mode'] == 'break' else (.04, .52, 1)
        return r, g, b, .5 if s['mode'] != 'idle' and not s['running'] else 1

    b = Gtk.MenuButton(always_show_arrow=False, tooltip_text='Stint: right-click to start or pause')
    b.add_css_class('stint')
    face, small, text = box(spacing=6), ring(14, 2.2, ink), Gtk.Label()
    face.append(small)
    face.append(text)
    b.set_child(face)
    pop, pane = Gtk.Popover(has_arrow=False), box('pane', True, spacing=12, width_request=248)
    pop.set_offset(0, 5)
    pop.set_child(pane)
    b.set_popover(pop)

    def nudge(way):
        if s['mode'] != 'idle':
            return add(s, way, now())
        nearer = [c for c in STEPS if (c > s['workMin'] if way > 0 else c < s['workMin'])]
        if nearer:
            s['workMin'] = min(nearer) if way > 0 else max(nearer)
    dial, large = Gtk.Overlay(), ring(140, 7, tint)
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
    # Linked devices: one timer on the phone, the HP and here
    more_cards, devices = box(vertical=True, spacing=10), box('card', True, spacing=9)
    head, how, unlink = box(), label('sub', xalign=1, hexpand=True), press('Unlink', lambda: (net.stop(), pin.set_label('')), cls='word')
    head.append(Gtk.Label(label='Devices', xalign=0))
    head.append(how)
    devices.append(head)
    pin, note = label('code'), label('sub', xalign=0, wrap=True, max_width_chars=30)
    typed = Gtk.Entry(placeholder_text='6-digit code', max_length=7, hexpand=True, width_chars=8, input_purpose=Gtk.InputPurpose.DIGITS)
    joins, offers = box(spacing=8), box(spacing=8)
    joins.append(typed)
    joins.append(press('Link', lambda: claim(typed.get_text()), cls='word'))
    offers.append(press('Show a code', lambda: offer(), cls='word'))
    offers.append(unlink)
    typed.connect('activate', lambda _w: claim(typed.get_text()))
    for w in (pin, offers, joins, note):
        devices.append(w)

    def say(t):
        note.set_label(t)
        draw()

    def offer():
        code = net.code or link.new_code()

        def got(a):
            if not a or a.get('type') != 'pin':
                return say('Could not get a code. Check the connection and try again.')
            if not net.code:
                net.join(code)
            pin.set_label(f"{a['pin'][:3]} {a['pin'][3:]}")
            GLib.timeout_add(a.get('ttl', 300_000), lambda: (pin.set_label(''), say(''))[0])
            say('Type it on the other device within 5 minutes.')
        say('Getting a code…')
        net.ask({'type': 'offer', 'code': code}, got)

    def claim(text):
        digits = ''.join(text.split())
        if len(digits) != 6 or not digits.isdigit():
            return say('Type the 6 digits shown on the other device.')

        def got(a):
            if a and a.get('type') == 'code' and len(a.get('code', '')) == 32:
                typed.set_text('')
                net.join(a['code'])
                return say('')
            say('That code is wrong or has expired.' if a and a.get('type') == 'nope' else 'Could not check the code. Try again in a minute.')
        say('Checking…')
        net.ask({'type': 'claim', 'pin': digits}, got)
    more_cards.append(card)
    more_cards.append(devices)
    fold.set_child(more_cards)
    foot = Gtk.CenterBox()
    today = label('sub')

    def unfold(on):
        fold.set_visible(on)
        fold.set_reveal_child(on)
        more.get_child().set_label('Hide options' if on else 'Options')
    more = press('Options', lambda: unfold(not fold.get_visible()), cls='more')
    foot.set_start_widget(today)
    foot.set_end_widget(more)
    pane.append(fold)
    pane.append(foot)

    def tell(kind):
        head, body = {'break': ('Work block done', f"Take {s['breakMin']:g} minutes."), 'work': ('Break over', f"Next: {s['workMin']:g} minutes of work.")}[kind]
        try:
            subprocess.Popen(['notify-send', '-a', 'Stint', '-i', 'alarm-symbolic', head, body + ('' if s['running'] else ' Press play when ready.')], start_new_session=True)
            if s['sound']:
                subprocess.Popen(['pw-play', SOUND], start_new_session=True, stderr=subprocess.DEVNULL)
        except OSError as e:
            print('stint:', e, flush=True)

    def draw():
        t, idle, rests = left(s, now()), s['mode'] == 'idle', s['mode'] == 'break'
        text.set_visible(not idle)
        text.set_label(clock(t))
        face.set_opacity(1 if s['running'] or idle else .55)
        small.queue_draw()
        if not pop.get_visible():                            # the panel costs nothing while closed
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
        how.set_label(net.status if net.code else 'Not linked')
        joins.set_visible(not net.code)
        unlink.set_visible(bool(net.code))
        pin.set_visible(bool(pin.get_label()))
        note.set_visible(bool(note.get_label()))
        n = s['sessions'] if s['day'] == time.strftime('%F') else 0
        today.set_label(f'{n} done today' if n else 'None done today')
        show_work()
        show_rest()

    def beat():
        timer[0] = 0
        due = s['endAt']
        kind = tick(s, now())
        if kind:
            save(s)
            net.changed(due)
        if kind in ('break', 'work'):
            tell(kind)
        draw()
        if s['running']:                                     # nothing runs while idle or paused
            timer[0] = GLib.timeout_add(left(s, now()) % 1000 + 5, beat)
        return False

    def do(fn):
        fn()
        save(s)
        net.changed()
        again()

    def again():
        if timer[0]:
            GLib.source_remove(timer[0])
        beat()

    def applied():
        save(s)
        again()
    later = lambda ms, fn: GLib.timeout_add(ms, lambda: bool(fn()) and False)
    net = link.Link.__new__(link.Link)                       # beat() and draw() already look at it
    net.code, net.status = None, ''
    net.__init__(s, applied, lambda: draw(), lambda fn: GLib.idle_add(lambda: bool(fn()) and False), later, os.path.dirname(FILE) + '/stint-link.json')

    def check():                                             # a minute after starting, then twice a day
        threading.Thread(target=lambda: update() and GLib.idle_add(fresh), daemon=True).start()
        GLib.timeout_add_seconds(43_200, lambda: check())
        return False

    def fresh():                                             # begin again on the new version once the panel is closed; the timer is on disk
        if pop.get_visible():
            GLib.timeout_add_seconds(60, fresh)
        else:
            subprocess.Popen(['systemctl', '--user', 'restart', 'macbar'], start_new_session=True)
        return False
    if not os.environ.get('STINT_NO_UPDATE'):
        GLib.timeout_add_seconds(60, check)
    c = Gtk.GestureClick(button=3)
    c.connect('pressed', lambda *_a: do(lambda: toggle(s, now())))
    b.add_controller(c)

    def typing(on):                                          # the bar takes the keyboard only while its panel is open
        try:
            from gi.repository import Gtk4LayerShell as LS
            LS.set_keyboard_mode(b.get_root(), LS.KeyboardMode.ON_DEMAND if on else LS.KeyboardMode.NONE)
        except (ImportError, TypeError):
            pass
    pop.connect('show', lambda _p: (typing(True), draw()))
    pop.connect('closed', lambda _p: (typing(False), unfold(False)))
    b.command = lambda k: claim(k[5:]) if k.startswith('link:') else {'toggle': lambda: do(lambda: toggle(s, now())), 'skip': lambda: do(lambda: skip(s, now())), 'stop': lambda: do(lambda: stop(s)),
                           'open': b.popup, 'options': lambda: unfold(True), 'offer': offer, 'unlink': net.stop}.get(k, draw)()
    beat()
    return b
