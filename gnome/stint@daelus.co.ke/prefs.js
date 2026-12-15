import Adw from 'gi://Adw';
import Gio from 'gi://Gio';
import Gtk from 'gi://Gtk';
import {ExtensionPreferences} from 'resource:///org/gnome/Shell/Extensions/js/extensions/prefs.js';

const DOCK = 'org.gnome.shell.extensions.dash-to-dock';

export default class StintPrefs extends ExtensionPreferences {
    fillPreferencesWindow(window) {
        const own = this.getSettings();
        window.set_default_size(560, 760);

        // ---- Island (Stint) -------------------------------------------------
        const page = new Adw.PreferencesPage({title: 'Island', icon_name: 'preferences-desktop-appearance-symbolic'});
        const island = new Adw.PreferencesGroup({title: 'Dynamic island',
            description: 'The timer and what is playing share one pill in the top bar.'});
        const sw = (group, settings, key, title, subtitle = '') => {
            const row = new Adw.SwitchRow({title, subtitle});
            settings.bind(key, row, 'active', Gio.SettingsBindFlags.DEFAULT);
            group.add(row);
            return row;
        };
        const spin = (group, settings, key, title, lo, hi, step, subtitle = '') => {
            const row = new Adw.SpinRow({title, subtitle,
                adjustment: new Gtk.Adjustment({lower: lo, upper: hi, step_increment: step, page_increment: step * 5})});
            settings.bind(key, row, 'value', Gio.SettingsBindFlags.DEFAULT);
            group.add(row);
        };
        const open = new Adw.ComboRow({title: 'Open the card on', subtitle: 'Calendar, timer, player and notifications.',
            model: Gtk.StringList.new(['Click', 'Hover', 'Click or hover'])});
        const modes = ['click', 'hover', 'both'];
        open.selected = Math.max(0, modes.indexOf(own.get_string('open-on')));
        open.connect('notify::selected', () => own.set_string('open-on', modes[open.selected]));
        island.add(open);
        sw(island, own, 'show-media', 'Show what is playing');
        sw(island, own, 'expand-on-hover', 'Show controls on hover', 'Previous, play/pause and next slide in.');
        sw(island, own, 'peek-on-track', 'Open on a new track', 'A short peek, like a live activity.');
        spin(island, own, 'peek-seconds', 'Peek length (seconds)', 1, 15, 1);
        spin(island, own, 'title-width', 'Title width (px)', 60, 400, 10);
        sw(island, own, 'show-battery', 'Battery', 'Shown in the card; peeks when charging starts or stops, and when low.');
        sw(island, own, 'peek-notifications', 'Peek new notifications', 'Shows the sender and title in the island.');
        sw(island, own, 'focus-dnd', 'Focus: silence banners during work', 'Turns notification banners off while a work block runs and back on after.');
        sw(island, own, 'osd-in-island', 'Volume and brightness', 'Show changes in the island instead of the on-screen display.');
        sw(island, own, 'show-downloads', 'Downloads', 'Shows browser downloads while they run, and when they finish.');
        sw(island, own, 'show-privacy', 'Microphone and screen recording', 'Shows when an app is using the microphone or the screen is being recorded.');
        sw(island, own, 'show-next-event', 'Next calendar event', 'Shown in the island shortly before it starts.');
        spin(island, own, 'event-lead-minutes', 'Show events this early (minutes)', 5, 240, 5);
        sw(island, own, 'solid-black', 'Black capsule', 'Turn off to use a plain panel button.');
        page.add(island);
        const timer = new Adw.PreferencesGroup({title: 'Timer',
            description: 'Auto-start, sound, notifications and presets are in the Stint card (click the island).'});
        page.add(timer);
        window.add(page);

        // ---- Dock (Ubuntu Dock) --------------------------------------------
        let dock;
        try { dock = new Gio.Settings({schema_id: DOCK}); } catch (_e) { dock = null; }
        const dpage = new Adw.PreferencesPage({title: 'Dock', icon_name: 'view-app-grid-symbolic'});
        if (!dock) {
            const g = new Adw.PreferencesGroup({title: 'Dock', description: 'The Ubuntu Dock is not installed.'});
            dpage.add(g);
        } else {
            const combo = (group, key, title, labels, values) => {
                const row = new Adw.ComboRow({title, model: Gtk.StringList.new(labels)});
                const sync = () => { const i = values.indexOf(dock.get_string(key)); if (i >= 0) row.selected = i; };
                sync();
                row.connect('notify::selected', () => dock.set_string(key, values[row.selected]));
                dock.connect(`changed::${key}`, sync);
                group.add(row);
            };
            const num = (group, key, title, lo, hi, step, digits = 0, sub = '') => {
                const row = new Adw.SpinRow({title, subtitle: sub, digits,
                    adjustment: new Gtk.Adjustment({lower: lo, upper: hi, step_increment: step, page_increment: step * 5})});
                dock.bind(key, row, 'value', Gio.SettingsBindFlags.DEFAULT);
                group.add(row);
            };
            const look = new Adw.PreferencesGroup({title: 'Position and look'});
            combo(look, 'dock-position', 'Position', ['Bottom', 'Left', 'Right', 'Top'], ['BOTTOM', 'LEFT', 'RIGHT', 'TOP']);
            sw(look, dock, 'extend-height', 'Stretch across the whole edge', 'Off gives the floating, centred dock.');
            num(look, 'dash-max-icon-size', 'Icon size (px)', 16, 128, 2);
            combo(look, 'transparency-mode', 'Background', ['Default', 'Fixed opacity', 'Dynamic'], ['DEFAULT', 'FIXED', 'DYNAMIC']);
            num(look, 'background-opacity', 'Opacity', 0, 1, 0.05, 2);
            combo(look, 'running-indicator-style', 'Running indicator', ['Dots', 'Dashes', 'Squares', 'Segmented', 'Solid', 'Ciliora', 'Metro'],
                ['DOTS', 'DASHES', 'SQUARES', 'SEGMENTED', 'SOLID', 'CILIORA', 'METRO']);
            dpage.add(look);

            const behave = new Adw.PreferencesGroup({title: 'Behaviour'});
            sw(behave, dock, 'autohide', 'Hide automatically');
            combo(behave, 'intellihide-mode', 'Hide when', ['Any window overlaps', 'The focused app overlaps', 'Any window is maximised', 'Never'],
                ['ALL_WINDOWS', 'FOCUS_APPLICATION_WINDOWS', 'MAXIMIZED_WINDOWS', 'ALWAYS_ON_TOP']);
            combo(behave, 'click-action', 'Click an icon', ['Focus or open', 'Minimise', 'Minimise or previews', 'Cycle windows', 'Previews', 'Quit'],
                ['focus-or-previews', 'minimize', 'minimize-or-previews', 'cycle-windows', 'previews', 'quit']);
            combo(behave, 'scroll-action', 'Scroll on the dock', ['Do nothing', 'Cycle windows', 'Switch workspace'],
                ['do-nothing', 'cycle-windows', 'switch-workspace']);
            num(behave, 'animation-time', 'Animation (seconds)', 0, 1, 0.05, 2);
            num(behave, 'show-delay', 'Show delay (seconds)', 0, 2, 0.05, 2);
            num(behave, 'hide-delay', 'Hide delay (seconds)', 0, 2, 0.05, 2);
            dpage.add(behave);

            const items = new Adw.PreferencesGroup({title: 'Items'});
            sw(items, dock, 'show-trash', 'Trash');
            sw(items, dock, 'show-mounts', 'Drives and devices');
            sw(items, dock, 'show-show-apps-button', 'Show apps button');
            sw(items, dock, 'show-apps-at-top', 'Show apps button at the start');
            sw(items, dock, 'isolate-workspaces', 'Only show apps from this workspace');
            dpage.add(items);
        }
        window.add(dpage);

        // ---- Desktop --------------------------------------------------------
        let ding;
        try { ding = new Gio.Settings({schema_id: 'org.gnome.shell.extensions.ding'}); } catch (_e) { ding = null; }
        if (ding) {
            const dsk = new Adw.PreferencesPage({title: 'Desktop', icon_name: 'user-desktop-symbolic'});
            const g = new Adw.PreferencesGroup({title: 'Icons on the desktop',
                description: 'All off gives a clean desktop.'});
            sw(g, ding, 'show-home', 'Home folder');
            sw(g, ding, 'show-trash', 'Trash');
            sw(g, ding, 'show-volumes', 'Drives');
            sw(g, ding, 'show-network-volumes', 'Network drives');
            dsk.add(g);
            window.add(dsk);
        }
    }
}
