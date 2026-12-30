import GObject from 'gi://GObject';
import GLib from 'gi://GLib';
import Gio from 'gi://Gio';
import Soup from 'gi://Soup?version=3.0';
import St from 'gi://St';
import Clutter from 'gi://Clutter';
import {Extension} from 'resource:///org/gnome/shell/extensions/extension.js';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import * as PanelMenu from 'resource:///org/gnome/shell/ui/panelMenu.js';
import * as PopupMenu from 'resource:///org/gnome/shell/ui/popupMenu.js';
import * as Calendar from 'resource:///org/gnome/shell/ui/calendar.js';
import * as Core from './core.js';
import {DownloadWatcher, MicWatcher, EventWatcher, size as fmtSize} from './live.js';
import {Link, newCode, parseCode, serverAddress, offerPin, claimPin} from './link.js';
import {Lan} from './lan.js';
import {Air} from './air.js';

const stateFile = name => GLib.build_filenamev([GLib.get_user_state_dir(), name]);
GLib.mkdir_with_parents(GLib.path_get_dirname(stateFile('x')), 0o700);      // a new account may not have it yet
const STATE_FILE = stateFile('stint.json');
const OLD_STATE_FILE = stateFile('focus-timer.json');
const LINK_FILE = stateFile('stint-link.json');

// The WebSocket adapter link.js expects, built on libsoup.
function socketOpener(session) {
    return (url, on) => {
        const cancel = new Gio.Cancellable();
        let conn = null, closed = false;
        const message = Soup.Message.new('GET', url.replace(/^ws/, 'http'));
        session.websocket_connect_async(message, null, [], GLib.PRIORITY_DEFAULT, cancel, (s, res) => {
            try {
                conn = s.websocket_connect_finish(res);
            } catch (_e) {
                if (!closed) on.close();
                return;
            }
            if (closed) return conn.close(Soup.WebsocketCloseCode.NORMAL, null);
            conn.connect('message', (_c, _type, bytes) => on.message(new TextDecoder().decode(bytes.toArray())));
            conn.connect('closed', () => { if (!closed) on.close(); });
            on.open();
        });
        const isOpen = () => conn?.get_state() === Soup.WebsocketState.OPEN;
        return {
            send: text => { if (isOpen()) conn.send_text(text); },
            close: () => {
                closed = true;
                cancel.cancel();
                if (isOpen()) conn.close(Soup.WebsocketCloseCode.NORMAL, null);
            },
        };
    };
}
const BREAK_RGB = [0.54, 0.89, 0.55];
const hbox = (props, kids = []) => {
    const b = new St.BoxLayout(props);
    kids.forEach(k => b.add_child(k));
    return b;
};
const vbox = (props, kids) => hbox({orientation: Clutter.Orientation.VERTICAL, ...props}, kids);
const text = (t, style_class) => new St.Label({text: t, style_class, y_align: Clutter.ActorAlign.CENTER});

function chip(label, cb, extra = '') {
    const b = new St.Button({style_class: `button ft-chip ${extra}`, label, can_focus: true, x_expand: true,
        button_mask: St.ButtonMask.ONE | St.ButtonMask.THREE});
    b.connect('clicked', (_a, mouseButton) => cb(mouseButton));
    return b;
}

function round(icon, cb, extra = '') {
    const b = new St.Button({style_class: `button ft-round ${extra}`, can_focus: true,
        child: new St.Icon({icon_name: icon, style_class: 'ft-icon'})});
    b.connect('clicked', () => cb());
    return b;
}

const TimerButton = GObject.registerClass(
class TimerButton extends PanelMenu.Button {
    // `host` is the shell's date button. When present, Stint lives inside it so the clock, calendar,
    // timer and player are one island; without it Stint falls back to its own panel button.
    _init(onSettings, mediaCall, cfg, openPrefs, host = null) {
        super._init(0.5, 'Stint');
        this._ownMenu = this.menu;
        this._host = host ?? this;
        this._hostIds = [];
        if (host) this.menu = host.menu;
        this._items0 = new Set(this.menu._getMenuItems());
        this._onSettings = onSettings;
        this._cfg = cfg;
        this._openPrefs = openPrefs;
        this._mediaCall = mediaCall;
        this._m = {has: false, playing: false, title: '', artist: '', text: ''};
        this._xId = 0;
        this._load();
        this._host.add_style_class_name('ft-island');
        if (!host) this.connect('destroy', () => { this._gone = true; });   // standalone: also fires when the shell tears the panel down
        if (host) this._hostIds.push([host, host.connect('destroy', () => { this._gone = true; this._hostGone = true; })]);

        // Left click opens the card; middle click pauses or resumes without opening it.
        if (!host) this._clickGesture.set_required_button(Clutter.BUTTON_PRIMARY);
        const middle = new Clutter.ClickGesture();
        middle.set_required_button(Clutter.BUTTON_MIDDLE);
        middle.connect('recognize', () => this.toggle());
        this._middle = middle;
        this._host.add_action(middle);

        this._ring = new St.DrawingArea({style_class: 'ft-ring', y_align: Clutter.ActorAlign.CENTER});
        this._ring.connect('repaint', area => this._drawRing(area));
        this._label = text('', 'ft-time');
        // One island: the timer and what is playing share a single pill. Hover shows the transport controls.
        const ctl = (icon, method) => {
            const b = new St.Button({style_class: 'ft-ibtn', can_focus: true, reactive: true, track_hover: true,
                child: new St.Icon({icon_name: icon, style_class: 'ft-icon'})});
            b.connect('clicked', () => {
                this._mediaCall?.(method);
                // These buttons sit on the panel button: do not let the same click open the card.
                GLib.idle_add(GLib.PRIORITY_DEFAULT, () => { this.menu.close(false); return GLib.SOURCE_REMOVE; });
            });
            return b;
        };
        this._iPlay = ctl('media-playback-start-symbolic', 'PlayPause');
        this._iCtl = hbox({style_class: 'ft-ictl', visible: false, opacity: 0},
            [ctl('media-skip-backward-symbolic', 'Previous'), this._iPlay, ctl('media-skip-forward-symbolic', 'Next')]);
        this._iTitle = new St.Label({style_class: 'ft-media-title', y_align: Clutter.ActorAlign.CENTER});
        this._iTitle.clutter_text.ellipsize = 3; // Pango.EllipsizeMode.END
        this._iNote = new St.Icon({icon_name: 'audio-x-generic-symbolic', style_class: 'ft-icon ft-note'});
        this._iMedia = hbox({style_class: 'ft-imedia', visible: false}, [this._iNote, this._iTitle, this._iCtl]);
        this._iSep = new St.Widget({style_class: 'ft-sep', visible: false, y_align: Clutter.ActorAlign.CENTER});
        this._iAct = hbox({style_class: 'ft-imedia ft-act', visible: false},
            [this._iActIcon = new St.Icon({icon_name: 'dialog-information-symbolic', style_class: 'ft-icon ft-note'}),
                this._iActText = new St.Label({style_class: 'ft-act-text', y_align: Clutter.ActorAlign.CENTER}),
                this._iActBar = new St.Widget({style_class: 'ft-obar', visible: false, y_align: Clutter.ActorAlign.CENTER})]);
        this._iActBar.add_child(this._iActFill = new St.Widget({style_class: 'ft-obar-fill'}));
        this._sticky = new Map();   // key -> {rank, icon, text}; lowest rank shows when nothing transient is up
        this._pill = hbox({style_class: 'ft-panel'}, [this._ring, this._label, this._iSep, this._iMedia, this._iAct]);
        if (host) {
            const box = host.get_children().find(c => c.has_style_class_name?.('clock-display-box')) ?? host.get_first_child();
            box.add_child(this._pill);
        } else {
            this.add_child(this._pill);
        }
        this._hostIds.push([this._host, this._host.connect('notify::hover', () => this._onHover())]);
        if (host) {
            this.menu.box.track_hover = true;
            this._hostIds.push([this.menu.box, this.menu.box.connect('notify::hover', () => {
                this._menuHover = this.menu.box.hover;
                if (!this._menuHover) this._hoverLater(false, 600);
            })]);
            this._hostIds.push([this.menu, this.menu.connect('open-state-changed', (_m, open) => {
                if (!open) this._hoverOpened = false;
                this._pollPosition(open);
            })]);
        }
        this._cfgId = this._cfg.connect('changed', () => this._applyCfg());

        this._big = new St.Label({style_class: 'ft-big', x_align: Clutter.ActorAlign.CENTER});
        this._sub = new St.Label({style_class: 'ft-sub', x_align: Clutter.ActorAlign.CENTER});
        this._playBtn = round('media-playback-start-symbolic', () => this.toggle(), 'ft-main');
        this._restartBtn = round('view-refresh-symbolic', () => this.restart());
        this._skipBtn = round('media-skip-forward-symbolic', () => this.skip());
        this._stopBtn = round('media-playback-stop-symbolic', () => this.clear());
        const transport = hbox({style_class: 'ft-row', x_align: Clutter.ActorAlign.CENTER},
            [this._restartBtn, this._playBtn, this._skipBtn, this._stopBtn]);
        this._adjust = hbox({style_class: 'ft-row'},
            [-5, -1, 1, 5].map(m => chip(m > 0 ? `+${m}` : `−${-m}`, () => this.addMinutes(m))));

        this._npTitle = new St.Label({style_class: 'ft-np-title', x_align: Clutter.ActorAlign.CENTER});
        this._npTitle.clutter_text.ellipsize = 3;
        this._npArtist = new St.Label({style_class: 'ft-sub', x_align: Clutter.ActorAlign.CENTER});
        const np = (icon, method) => round(icon, () => this._mediaCall?.(method));
        this._npPlay = np('media-playback-start-symbolic', 'PlayPause');
        this._barFill = new St.Widget({style_class: 'ft-bar-fill'});
        this._bar = new St.Widget({style_class: 'ft-bar', visible: false}, );
        this._bar.add_child(this._barFill);
        this._np = vbox({style_class: 'ft-np', visible: false}, [this._npTitle, this._npArtist, this._bar,
            hbox({style_class: 'ft-row', x_align: Clutter.ActorAlign.CENTER},
                [np('media-skip-backward-symbolic', 'Previous'), this._npPlay, np('media-skip-forward-symbolic', 'Next')])]);

        this._presets = vbox({style_class: 'ft-presets'});
        this._entry = new St.Entry({hint_text: 'Minutes', can_focus: true, x_expand: true, style_class: 'ft-entry'});
        this._entry.clutter_text.connect('activate', () => this._startTyped('work'));
        const custom = hbox({style_class: 'ft-row'},
            [this._entry, chip('Work', () => this._startTyped('work')), chip('Break', () => this._startTyped('break'))]);

        this._batt = new St.Label({style_class: 'ft-sub', x_align: Clutter.ActorAlign.CENTER, visible: false});
        this._card = vbox({style_class: 'ft-card'},
            [this._big, this._sub, transport, this._adjust, this._presets, custom, this._np, this._batt]);
        this._placeCard();
        this._buildPresets();

        const settings = new PopupMenu.PopupSubMenuMenuItem('Settings');
        const sw = (label, key) => {
            const it = new PopupMenu.PopupSwitchMenuItem(label, !!this.s[key]);
            it.connect('toggled', (_i, on) => { this.s[key] = on; this._save(); this._onSettings(); });
            settings.menu.addMenuItem(it);
        };
        sw('Auto-start breaks', 'autoBreak');
        sw('Auto-start work', 'autoWork');
        sw('Sound', 'sound');
        sw('Notification', 'notify');
        sw('Track name in panel', 'showTitle');
        settings.menu.addAction('Reset session count', () => { this.s.sessions = 0; this._changed(); });
        this.menu.addMenuItem(settings);
        this.menu.addAction('Island, dock and desktop settings…', () => this._openPrefs());
        this._buildLinking();

        this._tick = 0;
        this._onTick();
    }

    _buildLinking() {
        this._memo = {};
        try {
            const [ok, bytes] = GLib.file_get_contents(LINK_FILE);
            if (ok) this._memo = JSON.parse(new TextDecoder().decode(bytes));
        } catch (_e) { /* not linked */ }
        this._session = new Soup.Session();
        this._open = socketOpener(this._session);
        this._linkStatus = '';

        const sub = this._linkMenu = new PopupMenu.PopupSubMenuMenuItem('Link devices');
        this._pin = new PopupMenu.PopupMenuItem('', {reactive: false, can_focus: false});
        this._pin.label.add_style_class_name('ft-pin');
        this._note = new PopupMenu.PopupMenuItem('', {reactive: false, can_focus: false});
        this._note.label.clutter_text.line_wrap = true;
        sub.menu.addMenuItem(this._note);
        sub.menu.addMenuItem(this._pin);
        const stay = (label, fn) => {               // the menu stays open, so the numbers can be read
            const item = sub.menu.addAction(label, fn);
            item.activate = fn;
            return item;
        };
        this._nearby = Array.from({length: 5}, () => { const item = stay('', () => item.fn?.()); return item; });
        this._yes = stay('They match', () => this._lan.confirm());
        this._no = stay('Cancel', () => this._lan.cancel());
        const entry = (hint, fn) => {
            const item = new PopupMenu.PopupBaseMenuItem({reactive: false, can_focus: false});
            item.entry = new St.Entry({hint_text: hint, can_focus: true, x_expand: true, style_class: 'ft-entry'});
            item.entry.clutter_text.connect('activate', fn);
            item.add_child(item.entry);
            sub.menu.addMenuItem(item);
            return item;
        };
        this._server = entry('Own server address (optional)', () => this._drawLink());
        this._server.entry.clutter_text.connect('text-changed', () => this._drawLink());
        this._showCode = stay('Show a code', () => this._offer());
        this._codeItem = entry('6-digit code, then Enter', () => this._claim());
        this._codeEntry = this._codeItem.entry;
        this._unlinkItem = sub.menu.addAction('Unlink', () => this._unlink());
        this.menu.addMenuItem(sub);
        sub.menu.connect('open-state-changed', (_m, open) => { if (this._lan) { this._lan.look(open); this._beat(); } });

        const applied = () => { this._save(); this._buildPresets(); this._onTick(); this._onSettings(); };
        if (!serverAddress(this._memo.server)) delete this._memo.code;
        this._link = new Link({
            relay: this._memo.server,
            open: this._open,
            state: () => this.s,
            applied,
            status: status => { this._linkStatus = status; this._refresh(); },
            pendingAt: this._memo.pending ?? null,
            savePending: at => { this._memo.pending = at; this._saveLink(); },
        });
        this._air = new Air((t, from) => this._lan?.receive(t, from));
        this._lan = new Lan({
            name: GLib.get_host_name().split('.')[0],
            random: n => Array.from({length: n}, () => GLib.random_int_range(0, 256).toString(16).padStart(2, '0')).join(''),
            memo: this._memo.lan ?? {},
            state: () => this.s,
            applied,
            changed: () => { this._drawLink(); this._refresh(); },
            save: memo => { this._memo.lan = memo; this._saveLink(); },
            send: (t, to) => this._air.send(t, to),
        });
        if (parseCode(this._memo.code)) this._link.start(this._memo.code);
        this._drawLink();
        this._beat();
        this._network = Gio.NetworkMonitor.get_default();
        this._networkId = this._network.connect('network-changed', (_m, up) => { if (up) { this._link.wake(); this._lan.wake(); } });
    }

    _saveLink() {
        try { GLib.file_set_contents(LINK_FILE, JSON.stringify(this._memo)); } catch (e) { logError(e, 'stint link'); }
    }

    // The socket is open, and the clock runs, only while there is someone to talk to.
    _beat() {
        if (this._beatId) { GLib.source_remove(this._beatId); this._beatId = 0; }
        if (!this._lan) return;
        if (!this._lan.key && !this._lan.looking && !this._lan.pair) return this._air.close();
        this._air.open();
        this._lan.tick();
        this._beatId = GLib.timeout_add_seconds(GLib.PRIORITY_DEFAULT, 1, () => { this._beatId = 0; this._beat(); return GLib.SOURCE_REMOVE; });
    }

    _drawLink() {
        if (!this._lan) return;
        const {pair, key, near} = this._lan, busy = pair && pair.phase !== 'done', own = !!this._memo.code, check = busy && pair.phase === 'check';
        const typed = serverAddress(this._server.entry.get_text());
        this._note.label.text = busy ? `${pair.name}: ${check ? pair.mine ? 'now confirm on the other device' : 'same number there?' : 'connecting…'}`
            : own ? `Through your server` : key ? this._lan.peers().map(p => `${p.name}, ${p.near ? 'nearby' : 'not on this network'}`).join('\n') || 'Waiting for the other device'
                : near.size ? 'Choose a device' : 'Open Stint on another device on this Wi-Fi or hotspot.';
        if (!own || busy) { this._pin.label.text = check ? pair.digits : ''; this._pin.visible = !!check; }
        const list = busy || own ? [] : [...near];
        this._nearby.forEach((item, i) => {
            item.visible = i < list.length;
            if (item.visible) { item.label.text = `Link ${list[i][1].name}`; item.fn = () => this._lan.ask(list[i][0]); }
        });
        this._yes.visible = check && !pair.mine;
        this._no.visible = !!busy;
        this._server.visible = !own && !key && !busy;
        this._showCode.visible = own || this._server.visible && !!typed;
        this._codeItem.visible = !own && this._showCode.visible;
        this._unlinkItem.visible = !busy && (own || !!key);
    }

    _join(code, server) {
        this._lan.unlink();
        this._memo = {code, server, lan: this._memo.lan};
        this._saveLink();
        this._link.join(code, server);
        this._drawLink();
    }

    _say(text) {
        if (!this._link) return;   // answered after the extension was turned off
        this._pin.label.text = text;
        this._pin.visible = true;
    }

    async _offer() {
        const code = this._memo.code ?? newCode(), server = this._memo.server ?? serverAddress(this._server.entry.get_text());
        if (!server) return;
        try {
            const {pin} = await offerPin(this._open, code, server);
            if (!this._link) return;
            // Link only once there is a code to give out.
            if (!this._memo.code) this._join(code, server);
            else if (this._memo.code !== code) return;
            this._say(`${pin.slice(0, 3)} ${pin.slice(3)}   (5 minutes)`);
        } catch (e) { this._say(e.message === 'closed' ? 'This server is private.' : 'No connection. Try again.'); }
    }

    async _claim() {
        const typed = this._codeEntry.get_text(), server = serverAddress(this._server.entry.get_text());
        if (!server) return;
        const digits = typed.replace(/\s/g, '');
        let code = parseCode(typed);
        try {
            if (!code && /^\d{6}$/.test(digits)) code = await claimPin(this._open, digits, server);
        } catch (_e) { return this._say('Could not check. Try again in a minute.'); }
        if (!this._link) return;
        if (!code) return this._say('Wrong or expired code.');
        this._codeEntry.set_text('');
        this._join(code, server);
        this._say('Linked');
    }

    _unlink() {
        this._link.stop();
        delete this._memo.code;
        delete this._memo.server;
        delete this._memo.pending;
        this._linkStatus = '';
        this._pin.visible = false;
        this._lan.unlink();
        this._refresh();
    }

    vfunc_event(event) {
        const t = event.type();
        if (t === Clutter.EventType.SCROLL) {
            const d = event.get_scroll_direction();
            if (d === Clutter.ScrollDirection.UP) this.addMinutes(1);
            else if (d === Clutter.ScrollDirection.DOWN) this.addMinutes(-1);
            return Clutter.EVENT_STOP;
        }
        return Clutter.EVENT_PROPAGATE;
    }

    _drawRing(area) {
        const cr = area.get_context();
        const [w, h] = area.get_surface_size();
        const line = Math.max(2, w / 7), r = Math.min(w, h) / 2 - line / 2;
        const fg = area.get_theme_node().get_foreground_color();
        const rgb = [fg.red / 255, fg.green / 255, fg.blue / 255];
        const arc = this.s.mode === 'break' ? BREAK_RGB : rgb;
        cr.setLineWidth(line);
        cr.setSourceRGBA(...rgb, this.s.mode === 'idle' ? 0.85 : 0.28);
        cr.arc(w / 2, h / 2, r, 0, 2 * Math.PI);
        cr.stroke();
        if (this.s.mode !== 'idle' && this.s.totalMs > 0) {
            const part = Math.min(1, this.remaining() / this.s.totalMs);
            cr.setSourceRGBA(...arc, 1);
            cr.arc(w / 2, h / 2, r, -Math.PI / 2, -Math.PI / 2 + 2 * Math.PI * part);
            cr.stroke();
        }
        cr.$dispose();
    }

    _buildPresets() {
        this._presets.destroy_all_children();
        for (const [mode, key, label] of [['work', 'workPresets', 'Work'], ['break', 'breakPresets', 'Break']]) {
            const line = hbox({style_class: 'ft-row'}, [text(label, 'ft-tag')]);
            for (const m of this.s[key]) {
                line.add_child(chip(`${m}`, mb => {
                    if (mb === 3) {
                        Core.deletePreset(this.s, key, m);
                        this._save(); this._buildPresets();
                    } else this.start(mode, m);
                }));
            }
            if (this.s[key].length < 5)
                line.add_child(chip('+', () => this._savePreset(key), 'ft-add'));
            this._presets.add_child(line);
        }
    }

    _typed() {
        const v = Core.parseMinutes(this._entry.get_text());
        if (v !== null) return v;
        this._entry.set_text('');
        this._entry.grab_key_focus();
        return null;
    }

    _startTyped(mode) {
        const v = this._typed();
        if (v === null) return;
        this._entry.set_text('');
        this.start(mode, v);
    }

    _savePreset(key) {
        const v = this._typed();
        if (v === null) return;
        this._entry.set_text('');
        Core.savePreset(this.s, key, v);
        this._save(); this._buildPresets();
    }

    _load() {
        for (const path of [STATE_FILE, OLD_STATE_FILE]) {
            try {
                const [ok, bytes] = GLib.file_get_contents(path);
                if (ok) { this.s = Core.load(new TextDecoder().decode(bytes)); return; }
            } catch (_e) { /* first run */ }
        }
        this.s = Core.defaults();
    }

    _save(at) {
        try { GLib.file_set_contents(STATE_FILE, JSON.stringify(this.s)); } catch (e) { logError(e, 'stint save'); }
        this._link?.changed(at);
        this._lan?.changed(at);
    }

    remaining() { return Core.remaining(this.s, Date.now()); }

    _do(action, ...args) {
        action(this.s, ...args, Date.now());
        this._changed();
    }

    start(mode, minutes) { this._do(Core.start, mode, minutes); }
    toggle() { this._do(Core.toggle); }
    restart() { this._do(Core.restart); }
    addMinutes(m) { this._do(Core.addMinutes, m); }
    skip() { this._do(Core.skip); }
    clear() { Core.clear(this.s); this._changed(); }

    _alert(title, body) {
        if (this.s.notify) try { Main.notify(title, body); } catch (e) { logError(e, 'stint notify'); }
        if (this.s.sound) try { global.display.get_sound_player().play_from_theme('complete', title, null); } catch (e) { logError(e, 'stint sound'); }
    }

    _onTick() {
        const due = this.s.endAt;
        const event = Core.tick(this.s, Date.now());
        if (event) this.showActivity('alarm-symbolic', event === 'break' ? 'Time for a break' : 'Back to work', 8);
        if (event === 'break') this._alert('Work block done', `Take ${this.s.breakMin} minutes.`);
        if (event === 'work') this._alert('Break over', this.s.autoWork ? 'Work has started.' : 'Press play when you are ready.');
        if (event) this._save(due);
        this._refresh();
        this._schedule();
    }

    // Wake exactly when the displayed second changes; sleep completely when not running.
    _schedule() {
        if (this._tick) { GLib.source_remove(this._tick); this._tick = 0; }
        if (!this.s.running) return;
        this._tick = GLib.timeout_add(GLib.PRIORITY_DEFAULT, Core.nextDelay(this.s, Date.now()) + 5, () => {
            this._tick = 0;
            this._onTick();
            return GLib.SOURCE_REMOVE;
        });
    }

    _changed() { this._save(); this._refresh(); this._schedule(); }

    _placeCard() {
        // Put the card as the first column of the calendar popover, beside the calendar and notifications.
        let area = this._host._calendar ?? null;
        while (area && area.name !== 'calendarArea') area = area.get_parent();
        if (this._host !== this && area) area.insert_child_at_index(this._card, 0);
        else this.menu.box.add_child(this._card);
    }

    _onHover() {
        const h = this._host;
        if (this._gone) return;
        if (this._cfg.get_boolean('expand-on-hover')) this._expandLater(h.hover, h.hover ? 180 : 500);
        if (h === this || this._cfg.get_string('open-on') === 'click') return;
        this._hoverLater(h.hover, h.hover ? 350 : 600);
    }

    _hoverLater(open, delay) {
        if (this._hId) GLib.source_remove(this._hId);
        this._hId = GLib.timeout_add(GLib.PRIORITY_DEFAULT, delay, () => {
            this._hId = 0;
            if (this._gone) return GLib.SOURCE_REMOVE;
            if (open) {
                if (this._host.hover && !this.menu.isOpen) { this._hoverOpened = true; this.menu.open(true); }
            } else if (this._hoverOpened && !this._host.hover && !this._menuHover) {
                this._hoverOpened = false;
                this.menu.close(true);
            }
            return GLib.SOURCE_REMOVE;
        });
    }

    // One short message in the island, like a live activity. Newest wins. `level` (0..1) adds a small bar.
    showActivity(icon, text, secs = 4, level = null) {
        if (this._gone) return;
        this._act = {icon, text, level};
        if (this._actId) GLib.source_remove(this._actId);
        this._actId = GLib.timeout_add(GLib.PRIORITY_DEFAULT, Math.round(secs * 1000), () => {
            this._actId = 0; this._act = null; this._syncIsland(); return GLib.SOURCE_REMOVE;
        });
        this._syncIsland();
    }

    // Something that stays for as long as it is true (recording, microphone, a download, the next event).
    setSticky(key, rank, icon, text) {
        if (this._gone) return;
        if (text) this._sticky.set(key, {rank, icon, text}); else this._sticky.delete(key);
        this._syncIsland();
    }

    _current() {
        if (this._act) return this._act;
        let best = null;
        for (const v of this._sticky.values()) if (!best || v.rank < best.rank) best = v;
        return best;
    }

    _renderAct() {
        const a = this._current();
        this._iAct.visible = !!a;
        if (!a) return;
        if (typeof a.icon === 'string') this._iActIcon.icon_name = a.icon; else this._iActIcon.gicon = a.icon;
        this._iActText.text = a.text;
        this._iActBar.visible = a.level != null;
        if (a.level != null) this._iActFill.set_width(Math.round(Math.max(0, Math.min(1, a.level)) * 44));
    }

    // Volume and brightness: the island shows them instead of the shell's on-screen display.
    showOsd(icon, label, level, max) {
        const frac = level / (max > 0 ? max : 1);
        this.showActivity(icon ?? 'audio-volume-high-symbolic', `${label ? `${label} ` : ''}${Math.round(frac * 100)}%`, 1.6, frac);
    }

    notified(n) {
        if (!this._cfg.get_boolean('peek-notifications')) return;
        const who = n.source?.title ?? '';
        const call = /\b(incoming call|calling|missed call)\b/i.test(`${who} ${n.title} ${n.body ?? ''}`);
        this.showActivity(call ? 'call-start-symbolic' : 'preferences-system-notifications-symbolic',
            [who, n.title].filter(Boolean).join(': ').slice(0, 60), call ? 12 : 4);
    }

    setPower(p) {
        if (this._gone) return;
        const on = this._cfg.get_boolean('show-battery') && p.has;
        this._batt.visible = on;
        const label = p.state === 1 ? 'Charging' : p.state === 4 ? 'Fully charged' : 'On battery';
        this._batt.text = `${label} · ${Math.round(p.pct)}%`;
        const prev = this._power;
        this._power = p;
        if (!on || !prev) return;
        if (prev.state !== p.state && (p.state === 1 || p.state === 2 || p.state === 4))
            this.showActivity(p.state === 2 ? 'battery-level-50-symbolic' : 'battery-level-50-charging-symbolic', this._batt.text, 4);
        else if (p.state === 2 && p.pct <= 15 && prev.pct > 15)
            this.showActivity('battery-caution-symbolic', `Battery low · ${Math.round(p.pct)}%`, 8);
    }

    // The player has no position signal, so ask once a second, only while the card is open and playing.
    _pollPosition(open) {
        if (this._posId) { GLib.source_remove(this._posId); this._posId = 0; }
        if (!open || this._gone) return;
        const tick = () => this._queryPosition?.((pos, len) => {
            if (this._gone || !len) { if (!this._gone) this._bar.visible = false; return; }
            this._bar.visible = true;
            this._barFill.set_width(Math.round(Math.min(1, pos / len) * (this._bar.width || 240)));
        });
        tick();
        this._posId = GLib.timeout_add_seconds(GLib.PRIORITY_DEFAULT, 1, () => { tick(); return GLib.SOURCE_CONTINUE; });
    }

    // Focus: while a work block runs, silence banners (like a Mac Focus). Restored afterwards.
    _applyFocus() {
        const want = this._cfg.get_boolean('focus-dnd') && this.s.mode === 'work' && this.s.running;
        if (want === !!this._focusOn) return;
        try {
            this._ns ??= new Gio.Settings({schema_id: 'org.gnome.desktop.notifications'});
            if (want) { this._bannersBefore = this._ns.get_boolean('show-banners'); this._ns.set_boolean('show-banners', false); }
            else this._ns.set_boolean('show-banners', this._bannersBefore ?? true);
            this._focusOn = want;
        } catch (e) { logError(e, 'stint focus'); }
    }

    setMedia(m) {
        if (this._gone) return;   // late player signal after the widgets were torn down
        const was = this._m;
        this._m = m;
        const show = m.has && this._cfg.get_boolean('show-media');
        this._iMedia.visible = show;
        this._iTitle.visible = !!this.s.showTitle && !!m.text;
        this._iTitle.text = m.text;
        const icon = m.playing ? 'media-playback-pause-symbolic' : 'media-playback-start-symbolic';
        this._iPlay.child.icon_name = icon;
        this._npPlay.child.icon_name = icon;
        this._np.visible = m.has;   // the card keeps its player even when the island hides it
        this._npTitle.text = m.title || m.text;
        this._npArtist.text = m.artist;
        this._npArtist.visible = !!m.artist;
        // A new track peeks open for a moment, like a live activity.
        if (show && this._cfg.get_boolean('peek-on-track') && m.playing && m.text && m.text !== was.text) {
            this._expand(true); this._expandLater(false, this._cfg.get_int('peek-seconds') * 1000);
        }
        if (!show) this._expand(false);
        this._syncIsland();
    }

    // The pill only shows its black capsule while it has something to say; idle it is just the ring.
    _syncIsland() {
        const timer = this.s.mode !== 'idle';
        const media = this._m.has && this._cfg.get_boolean('show-media');
        this._iSep.visible = timer && media;
        this._renderAct();
        // While something else is going on, the track title steps aside; the controls stay.
        this._iTitle.visible = !!this.s.showTitle && !!this._m.text && !this._current();
        const H = this._host;
        if (timer || media || this._current()) H.add_style_class_name('ft-live'); else H.remove_style_class_name('ft-live');
        if (this._cfg.get_boolean('solid-black')) H.remove_style_class_name('ft-plain'); else H.add_style_class_name('ft-plain');
        const w = this._cfg.get_int('title-width');
        this._iTitle.style = `max-width: ${this._host.has_style_class_name('ft-open') ? w + 110 : w}px;`;
    }

    // A setting changed: redraw the island from the last known player state.
    _applyCfg() {
        if (this._gone) return;
        this._expand(false);
        this.setMedia(this._m);
    }

    _expandLater(on, delay) {
        if (this._xId) GLib.source_remove(this._xId);
        this._xId = GLib.timeout_add(GLib.PRIORITY_DEFAULT, delay, () => { this._xId = 0; this._expand(on); return GLib.SOURCE_REMOVE; });
    }

    _expand(on) {
        if (!on && (this._host.hover || this.menu.isOpen)) return;
        if (on && !this._cfg.get_boolean('show-media')) return;
        this._iCtl.remove_all_transitions();
        if (on && this._m.has) {
            this._iCtl.visible = true;
            this._iCtl.ease({opacity: 255, duration: 160, mode: Clutter.AnimationMode.EASE_OUT_QUAD});
            this._host.add_style_class_name('ft-open');
            this._syncIsland();
        } else {
            this._host.remove_style_class_name('ft-open');
            this._syncIsland();
            this._iCtl.ease({opacity: 0, duration: 120, mode: Clutter.AnimationMode.EASE_OUT_QUAD,
                onComplete: () => { this._iCtl.visible = false; }});
        }
    }

    _refresh() {
        const {mode, running} = this.s, sessions = Core.today(this.s, Date.now());
        const idle = mode === 'idle';
        const rem = idle ? this.s.workMin * 60000 : this.remaining();
        this._label.visible = !idle;
        this._label.text = Core.clock(rem);
        this._label.style_class = `ft-time${mode === 'break' ? ' ft-break' : ''}`;
        this._label.opacity = running ? 255 : 140;
        this._ring.queue_repaint();
        this._big.text = Core.clock(rem);
        const name = idle ? 'Ready' : `${mode === 'work' ? 'Work' : 'Break'}${running ? '' : ', paused'}`;
        this._sub.text = [name, sessions ? `${sessions} done` : '',
            this._memo?.code ? this._linkStatus.toLowerCase() : this._lan?.key ? 'linked' : ''].filter(Boolean).join(' · ');
        this._playBtn.child.icon_name = running ? 'media-playback-pause-symbolic' : 'media-playback-start-symbolic';
        for (const b of [this._restartBtn, this._skipBtn, this._stopBtn, ...this._adjust.get_children()]) {
            b.reactive = !idle;
            b.opacity = idle ? 90 : 255;
        }
        this._syncIsland();
        this._applyFocus();
    }

    destroy() {
        this._gone = true;
        for (const id of ['_hId', '_actId', '_posId']) if (this[id]) { GLib.source_remove(this[id]); this[id] = 0; }
        if (this._focusOn) { try { this._ns.set_boolean('show-banners', this._bannersBefore ?? true); } catch (_e) { /* gone */ } }
        if (this._host !== this && !this._hostGone) {
            for (const [obj, id] of this._hostIds) try { obj.disconnect(id); } catch (_e) { /* gone */ }
            this._hostIds = [];
            const H = this._host;
            for (const c of ['ft-island', 'ft-live', 'ft-open', 'ft-plain']) H.remove_style_class_name(c);
            try { H.remove_action(this._middle); } catch (_e) { /* gone */ }
            this._pill?.destroy(); this._card?.destroy();
            for (const it of this.menu._getMenuItems()) if (!this._items0.has(it)) it.destroy();
            this.menu = this._ownMenu;
        }
        if (this._cfgId) { this._cfg.disconnect(this._cfgId); this._cfgId = 0; }
        if (this._xId) { GLib.source_remove(this._xId); this._xId = 0; }
        if (this._tick) { GLib.source_remove(this._tick); this._tick = 0; }
        if (this._networkId) { this._network.disconnect(this._networkId); this._networkId = 0; }
        this._link?.stop();
        this._link = null;
        if (this._beatId) { GLib.source_remove(this._beatId); this._beatId = 0; }
        this._lan = null;
        this._air?.close();
        this._session?.abort();
        super.destroy();
    }
});

// Tracks MPRIS players and reports what is playing; the island (TimerButton) draws it.
class MediaControls {
    constructor(onChange) {
        this._onChange = onChange;
        this._players = new Map();   // bus name -> proxy
        this._active = null;
        this._cancel = new Gio.Cancellable();

        this._bus = Gio.DBus.session;
        this._sub = this._bus.signal_subscribe('org.freedesktop.DBus', 'org.freedesktop.DBus', 'NameOwnerChanged',
            '/org/freedesktop/DBus', null, Gio.DBusSignalFlags.NONE, (_c, _s, _p, _i, _n, params) => {
                const [name, , newOwner] = params.deepUnpack();
                if (!name.startsWith('org.mpris.MediaPlayer2.')) return;
                if (newOwner) this._add(name); else this._remove(name);
            });
        this._bus.call('org.freedesktop.DBus', '/org/freedesktop/DBus', 'org.freedesktop.DBus', 'ListNames',
            null, null, Gio.DBusCallFlags.NONE, -1, this._cancel, (c, res) => {
                try {
                    const [names] = c.call_finish(res).deepUnpack();
                    names.filter(n => n.startsWith('org.mpris.MediaPlayer2.')).forEach(n => this._add(n));
                } catch (_e) { /* cancelled */ }
            });
    }

    _add(name) {
        if (this._players.has(name)) return;
        this._players.set(name, null);
        Gio.DBusProxy.new_for_bus(Gio.BusType.SESSION, Gio.DBusProxyFlags.NONE, null, name,
            '/org/mpris/MediaPlayer2', 'org.mpris.MediaPlayer2.Player', this._cancel, (_s, res) => {
                try {
                    const proxy = Gio.DBusProxy.new_for_bus_finish(res);
                    if (!this._players.has(name)) return;
                    this._players.set(name, proxy);
                    proxy.connect('g-properties-changed', () => { this._pick(name); });
                    this._pick(name);
                } catch (_e) { this._players.delete(name); }
            });
    }

    _remove(name) {
        this._players.delete(name);
        if (this._active === name) this._active = null;
        this._pick();
    }

    _status(name) {
        const p = this._players.get(name);
        return p?.get_cached_property('PlaybackStatus')?.deepUnpack() ?? 'Stopped';
    }

    _pick(preferred) {
        if (preferred && this._players.get(preferred) && this._status(preferred) === 'Playing') this._active = preferred;
        if (!this._active || !this._players.get(this._active) ||
            (this._status(this._active) !== 'Playing' &&
             [...this._players.keys()].some(n => this._players.get(n) && this._status(n) === 'Playing')))
            this._active = [...this._players.keys()].find(n => this._players.get(n) && this._status(n) === 'Playing') ??
                [...this._players.keys()].find(n => this._players.get(n)) ?? null;
        this._update();
    }

    _update() {
        if (this._cancel.is_cancelled()) return;   // late player signals after disable
        const proxy = this._active ? this._players.get(this._active) : null;
        const info = {has: !!proxy && !Main.sessionMode.isLocked, playing: false, title: '', artist: '', text: ''};
        if (proxy) {
            info.playing = this._status(this._active) === 'Playing';
            try {
                const meta = proxy.get_cached_property('Metadata')?.deepUnpack() ?? {};
                info.title = meta['xesam:title']?.deepUnpack() ?? '';
                info.artist = meta['xesam:artist']?.deepUnpack()?.[0] ?? '';
                info.text = info.artist && info.title ? `${info.artist} – ${info.title}` : info.title || info.artist;
            } catch (_e) { /* ignore */ }
        }
        this._onChange(info);
    }

    refresh() { this._update(); }

    // cb(positionSeconds, lengthSeconds); length 0 when unknown.
    queryPosition(cb) {
        const proxy = this._active ? this._players.get(this._active) : null;
        if (!proxy || this._status(this._active) === 'Stopped') { cb(0, 0); return; }
        let len = 0;
        try { len = (proxy.get_cached_property('Metadata')?.deepUnpack()['mpris:length']?.deepUnpack() ?? 0) / 1e6; } catch (_e) { /* none */ }
        this._bus.call(this._active, '/org/mpris/MediaPlayer2', 'org.freedesktop.DBus.Properties', 'Get',
            new GLib.Variant('(ss)', ['org.mpris.MediaPlayer2.Player', 'Position']), null, Gio.DBusCallFlags.NONE, 500, this._cancel,
            (c, res) => {
                try { cb(c.call_finish(res).deepUnpack()[0].deepUnpack() / 1e6, len); } catch (_e) { cb(0, 0); }
            });
    }

    call(method) {
        const proxy = this._active ? this._players.get(this._active) : null;
        if (!proxy) return;
        proxy.call(method, null, Gio.DBusCallFlags.NONE, -1, null, null);
    }

    destroy() {
        this._cancel.cancel();
        if (this._sub) this._bus.signal_unsubscribe(this._sub);
        this._players.clear();
    }
}

// Battery state from UPower's display device.
class Power {
    constructor(onChange) {
        this._onChange = onChange;
        this._cancel = new Gio.Cancellable();
        Gio.DBusProxy.new_for_bus(Gio.BusType.SYSTEM, Gio.DBusProxyFlags.NONE, null, 'org.freedesktop.UPower',
            '/org/freedesktop/UPower/devices/DisplayDevice', 'org.freedesktop.UPower.Device', this._cancel, (_s, res) => {
                try {
                    this._proxy = Gio.DBusProxy.new_for_bus_finish(res);
                    this._id = this._proxy.connect('g-properties-changed', () => this._emit());
                    this._emit();
                } catch (_e) { /* no UPower: no battery row */ }
            });
    }

    _emit() {
        const p = this._proxy;
        if (!p || this._cancel.is_cancelled()) return;
        const has = !!p.get_cached_property('IsPresent')?.deepUnpack();
        this._onChange({has, pct: p.get_cached_property('Percentage')?.deepUnpack() ?? 0,
            state: p.get_cached_property('State')?.deepUnpack() ?? 0});
    }

    destroy() {
        this._cancel.cancel();
        if (this._proxy && this._id) this._proxy.disconnect(this._id);
        this._proxy = null;
    }
}

export default class StintExtension extends Extension {
    enable() {
        this._cfg = this.getSettings();
        const host = Main.panel.statusArea.dateMenu ?? null;
        this._timer = new TimerButton(() => this._media?.refresh(), method => this._media?.call(method),
            this._cfg, () => this.openPreferences(), host);
        if (!host) Main.panel.addToStatusArea(this.uuid, this._timer, 1, 'center');
        this._media = new MediaControls(info => this._timer?.setMedia(info));
        this._timer._queryPosition = cb => this._media?.queryPosition(cb);
        this._power = new Power(info => this._timer?.setPower(info));
        this._cfgPowerId = this._cfg.connect('changed::show-battery', () => this._power?._emit());

        // Notification peek: follow every source's new notifications.
        this._srcIds = [];
        const watch = src => this._srcIds.push([src, src.connect('notification-added', (_s, n) => this._timer?.notified(n))]);
        Main.messageTray.getSources().forEach(watch);
        this._trayId = Main.messageTray.connect('source-added', (_t, src) => watch(src));

        this._hookOsd();
        this._liveId = this._cfg.connect('changed', () => this._applyLive());
        this._applyLive();
        this._modeId = Main.sessionMode.connect('updated', () => this._media?.refresh());
    }

    _applyLive() {
        const c = this._cfg, t = this._timer;
        if (!t || t._gone) return;
        const want = (key, have, make, drop) => {
            const on = c.get_boolean(key);
            if (on && !have) return make();
            if (!on && have) { drop(have); return null; }
            return have;
        };
        this._dl = want('show-downloads', this._dl, () => new DownloadWatcher(list => {
            const first = list[0];
            t.setSticky('download', 30, 'folder-download-symbolic', first
                ? `Downloading ${first.name.slice(0, 28)} · ${fmtSize(first.bytes)}${list.length > 1 ? ` +${list.length - 1}` : ''}` : null);
        }, name => t.showActivity('emblem-ok-symbolic', `Downloaded · ${name.slice(0, 36)}`, 5)),
        d => { d.destroy(); t.setSticky('download', 30, null, null); });

        this._mic = want('show-privacy', this._mic, () => {
            const rec = () => t.setSticky('rec', 0, 'media-record-symbolic',
                Main.screenshotUI?.screencast_in_progress ? 'Recording screen' : null);
            this._recId = Main.screenshotUI?.connect('notify::screencast-in-progress', rec);
            rec();
            return new MicWatcher(apps => t.setSticky('mic', 10, 'audio-input-microphone-symbolic',
                apps.length ? `Microphone · ${String(apps[0]).slice(0, 28)}` : null));
        }, m => {
            m.destroy();
            if (this._recId) { Main.screenshotUI?.disconnect(this._recId); this._recId = 0; }
            t.setSticky('mic', 10, null, null); t.setSticky('rec', 0, null, null);
        });

        this._ev = want('show-next-event', this._ev, () => {
            // Its own calendar source: the shell's one is tied to the calendar widget's date range.
            this._evSrc ??= new Calendar.DBusEventSource();
            return new EventWatcher(() => this._evSrc, ev => this._onEvent(ev), c.get_int('event-lead-minutes'));
        }, e => { e.destroy(); t.setSticky('event', 40, null, null); });
        this._ev?.setLead(c.get_int('event-lead-minutes'));
    }

    _onEvent(ev) {
        const t = this._timer;
        if (!t || t._gone) return;
        if (!ev) { t.setSticky('event', 40, null, null); return; }
        const when = ev.ongoing ? 'now' : ev.minutes >= 60 ? `in ${Math.floor(ev.minutes / 60)} h ${ev.minutes % 60} min` : `in ${ev.minutes} min`;
        const text = `${ev.summary.slice(0, 30)} · ${when}`;
        t.setSticky('event', 40, 'x-office-calendar-symbolic', text);
        this._peeked ??= new Set();
        if (ev.minutes <= 5 && !this._peeked.has(ev.id)) { this._peeked.add(ev.id); t.showActivity('x-office-calendar-symbolic', text, 8); }
    }

    // Volume and brightness go to the island; the shell's own display is the fallback (overview, lock screen).
    _hookOsd() {
        const m = Main.osdWindowManager, orig = {show: m.show, showAll: m.showAll};
        const take = (icon, label, level, max) => {
            const t = this._timer;
            if (!this._cfg.get_boolean('osd-in-island') || !t || t._gone || Main.overview.visible || Main.sessionMode.isLocked)
                return false;
            t.showOsd(icon, label, level, max);
            return true;
        };
        m.showAll = (icon, label, level, max) => take(icon, label, level, max) || orig.showAll.call(m, icon, label, level, max);
        m.show = (icon, label, levels) => {
            const first = Object.values(levels ?? {}).find(Boolean);
            if (first && take(icon, label, first.level, first.maxLevel)) return;
            orig.show.call(m, icon, label, levels);
        };
        this._osdHooked = true;
    }

    // 'unlock-dialog' is listed in metadata.json so the countdown and alarm still work on the lock screen.
    disable() {
        if (this._modeId) { Main.sessionMode.disconnect(this._modeId); this._modeId = 0; }
        if (this._osdHooked) { delete Main.osdWindowManager.show; delete Main.osdWindowManager.showAll; this._osdHooked = false; }
        if (this._liveId) { this._cfg.disconnect(this._liveId); this._liveId = 0; }
        for (const k of ['_dl', '_mic', '_ev']) { this[k]?.destroy(); this[k] = null; }
        try { this._evSrc?.destroy(); } catch (_e) { /* already gone */ }
        this._evSrc = null;
        if (this._recId) { Main.screenshotUI?.disconnect(this._recId); this._recId = 0; }
        if (this._trayId) { Main.messageTray.disconnect(this._trayId); this._trayId = 0; }
        for (const [src, id] of this._srcIds ?? []) try { src.disconnect(id); } catch (_e) { /* source gone */ }
        this._srcIds = [];
        if (this._cfgPowerId) { this._cfg.disconnect(this._cfgPowerId); this._cfgPowerId = 0; }
        this._power?.destroy(); this._power = null;
        this._media?.destroy(); this._media = null;
        this._timer?.destroy(); this._timer = null;
    }
}
