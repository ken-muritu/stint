// Live sources for the island: downloads, microphone and screen recording, next calendar event.
// Each reports through a callback and cleans up in destroy().
import GLib from 'gi://GLib';
import Gio from 'gi://Gio';
import Gvc from 'gi://Gvc';

const PARTIAL = /\.(crdownload|part|download|opdownload)$/;

export function size(bytes) {
    if (bytes < 1024) return `${bytes} B`;
    if (bytes < 1048576) return `${Math.round(bytes / 1024)} KB`;
    if (bytes < 1073741824) return `${(bytes / 1048576).toFixed(bytes < 10485760 ? 1 : 0)} MB`;
    return `${(bytes / 1073741824).toFixed(1)} GB`;
}

// Browsers write downloads as name.crdownload / name.part and rename on completion. Size only: the
// browser does not tell us the total.
export class DownloadWatcher {
    // onActive(list of {name, bytes}), onDone(name)
    constructor(onActive, onDone, dir = null) {
        this._onActive = onActive; this._onDone = onDone;
        this._dir = dir ?? GLib.get_user_special_dir(GLib.UserDirectory.DIRECTORY_DOWNLOAD) ??
            GLib.build_filenamev([GLib.get_home_dir(), 'Downloads']);
        this._tracked = new Map();   // partial file name -> bytes
        this._id = 0;
        this._attach();
        // The folder may not exist yet (new account, or created later): look again until it does.
        if (!this._mon)
            this._retryId = GLib.timeout_add_seconds(GLib.PRIORITY_DEFAULT, 20, () => {
                this._attach();
                if (this._mon) { this._retryId = 0; this._scan(); return GLib.SOURCE_REMOVE; }
                return GLib.SOURCE_CONTINUE;
            });
        this._scan();
    }

    _attach() {
        if (!GLib.file_test(this._dir, GLib.FileTest.IS_DIR)) return;
        try {
            this._mon = Gio.File.new_for_path(this._dir).monitor_directory(Gio.FileMonitorFlags.NONE, null);
            this._monId = this._mon.connect('changed', (_m, file) => {
                if (PARTIAL.test(file.get_basename())) this._scan();
            });
        } catch (_e) { this._mon = null; }
    }

    _scan() {
        if (this._dead) return;
        const seen = new Map();
        try {
            const en = Gio.File.new_for_path(this._dir).enumerate_children('standard::name,standard::size',
                Gio.FileQueryInfoFlags.NONE, null);
            for (let i = en.next_file(null); i; i = en.next_file(null))
                if (PARTIAL.test(i.get_name())) seen.set(i.get_name(), i.get_size());
            en.close(null);
        } catch (_e) { /* folder missing */ }
        for (const name of this._tracked.keys()) {
            if (seen.has(name)) continue;
            const final = name.replace(PARTIAL, '');
            if (GLib.file_test(GLib.build_filenamev([this._dir, final]), GLib.FileTest.EXISTS)) this._onDone(final);
        }
        this._tracked = seen;
        this._onActive([...seen].map(([n, b]) => ({name: n.replace(PARTIAL, ''), bytes: b})));
        if (seen.size && !this._id)
            this._id = GLib.timeout_add_seconds(GLib.PRIORITY_DEFAULT, 1, () => { this._scan(); return this._tracked.size ? GLib.SOURCE_CONTINUE : (this._id = 0, GLib.SOURCE_REMOVE); });
    }

    destroy() {
        this._dead = true;
        if (this._retryId) GLib.source_remove(this._retryId);
        if (this._id) GLib.source_remove(this._id);
        if (this._mon) { if (this._monId) this._mon.disconnect(this._monId); this._mon.cancel(); }
    }
}

const IGNORE = new Set(['org.PulseAudio.pavucontrol', 'org.gnome.VolumeControl', 'org.gnome.Settings', 'org.freedesktop.pulseaudio']);

// Which apps are recording from a microphone right now (the same streams the Shell's orange dot uses).
export class MicWatcher {
    constructor(onChange) {
        this._onChange = onChange;
        try {
            this._mixer = new Gvc.MixerControl({name: 'Stint'});
            this._ids = [
                this._mixer.connect('stream-added', () => this._emit()),
                this._mixer.connect('stream-removed', () => this._emit()),
                this._mixer.connect('state-changed', () => this._emit()),
            ];
            this._mixer.open();
        } catch (_e) { this._mixer = null; }
    }

    apps() {
        if (!this._mixer) return [];
        const names = [];
        for (const s of this._mixer.get_source_outputs?.() ?? []) {
            const id = s.application_id ?? '';
            if (IGNORE.has(id) || s.is_event_stream) continue;
            names.push(s.name || id || 'An app');
        }
        return names;
    }

    _emit() { if (!this._dead) this._onChange(this.apps()); }

    destroy() {
        this._dead = true;
        if (this._mixer) { for (const i of this._ids ?? []) this._mixer.disconnect(i); try { this._mixer.close(); } catch (_e) { /* closed */ } }
        this._mixer = null;
    }
}

// The next timed event, from the same calendar service the Shell's calendar uses.
export class EventWatcher {
    // `getSource()` returns the calendar source to read (the shell's own, which it may replace);
    // `owned` says whether this watcher made it and must destroy it.
    // onNext({id, summary, minutes, ongoing} | null)
    constructor(getSource, onNext, leadMinutes, owned = false) {
        this._get = getSource; this._onNext = onNext; this._lead = leadMinutes; this._owned = owned;
        this._src = null;
        this._tick = GLib.timeout_add_seconds(GLib.PRIORITY_DEFAULT, 30, () => { this.refresh(); return GLib.SOURCE_CONTINUE; });
        this.refresh();
    }

    setLead(m) { this._lead = m; this.refresh(); }

    // The source says "changed" while we ask it for a range, so never refresh from inside its signal.
    _soon() {
        if (this._busy || this._pending || this._dead) return;
        this._pending = GLib.idle_add(GLib.PRIORITY_DEFAULT, () => { this._pending = 0; this.refresh(); return GLib.SOURCE_REMOVE; });
    }

    refresh(now = new Date()) {
        if (this._dead || this._busy) return;
        this._busy = true;
        try { this._refresh(now); } finally { this._busy = false; }
    }

    _refresh(now) {
        let events = [];
        const src = this._get();
        if (src !== this._src) {
            if (this._src && this._id) this._src.disconnect(this._id);
            this._src = src;
            this._id = src ? src.connect('changed', () => this._soon()) : 0;
        }
        if (!src) { this._onNext(null); return; }
        try {
            // A fixed window (today and tomorrow): asking for a moving range makes the source reload each time.
            const begin = new Date(now); begin.setHours(0, 0, 0, 0);
            const end = new Date(begin.getTime() + 48 * 3600e3);
            src.requestRange(begin, end);
            events = src.getEvents(begin, end);
        } catch (_e) { /* calendar service not available */ }
        this._onNext(EventWatcher.pick(events, now, this._lead));
    }

    // Pure selection so it can be tested without a calendar: earliest timed event that is ongoing or
    // starts within `lead` minutes.
    static pick(events, now, lead) {
        let best = null;
        for (const e of events) {
            if (!e.date || e.allDay) continue;
            const start = e.date.getTime(), end = (e.end ?? e.date).getTime();
            if (end <= now.getTime()) continue;
            const minutes = Math.ceil((start - now.getTime()) / 60000);
            if (minutes > lead) continue;
            if (!best || start < best.start) best = {id: e.id ?? `${e.summary}@${start}`, summary: e.summary ?? 'Event', start, minutes: Math.max(minutes, 0), ongoing: start <= now.getTime()};
        }
        return best;
    }

    destroy() {
        this._dead = true;
        if (this._src && this._id) this._src.disconnect(this._id);
        if (this._tick) GLib.source_remove(this._tick);
        if (this._pending) GLib.source_remove(this._pending);
        if (this._owned) try { this._src?.destroy(); } catch (_e) { /* already gone */ }
    }
}
