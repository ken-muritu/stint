"""Stint as an app for any Linux desktop: a small window, and an icon in the tray where the desktop has one.
stint [open | background | toggle | skip | stop | quit]"""
import json, os, signal, sys
import gi
gi.require_version('Gdk', '4.0')
gi.require_version('Gtk', '4.0')
from gi.repository import Gdk, Gio, GLib, Gtk
import stint

ID = 'tech.daelus.stint'
STATE = os.path.join(GLib.get_user_state_dir() if hasattr(GLib, 'get_user_state_dir') else os.path.expanduser('~/.local/state'), 'stint')
MINE = os.path.join(GLib.get_user_data_dir(), 'stint', 'app')              # newer versions land here, whoever owns the installed one
AUTO = os.path.join(GLib.get_user_config_dir(), 'autostart', ID + '.desktop')
CSS = '''
window.stint { background: #26262a; color: white; }
window.stint headerbar { background: none; border: none; box-shadow: none; min-height: 34px; color: rgba(255,255,255,.8); }
window.stint .shell { padding: 2px 16px 14px; }
'''

XML = '''<node>
<interface name="org.kde.StatusNotifierItem">
%s
<method name="Activate"><arg type="i" direction="in"/><arg type="i" direction="in"/></method>
<method name="SecondaryActivate"><arg type="i" direction="in"/><arg type="i" direction="in"/></method>
<method name="ContextMenu"><arg type="i" direction="in"/><arg type="i" direction="in"/></method>
<method name="Scroll"><arg type="i" direction="in"/><arg type="s" direction="in"/></method>
<signal name="NewIcon"/><signal name="NewToolTip"/><signal name="NewTitle"/><signal name="NewStatus"><arg type="s"/></signal>
<signal name="XAyatanaNewLabel"><arg type="s"/><arg type="s"/></signal>
</interface>
<interface name="com.canonical.dbusmenu">
<property name="Version" type="u" access="read"/><property name="TextDirection" type="s" access="read"/><property name="Status" type="s" access="read"/><property name="IconThemePath" type="as" access="read"/>
<method name="GetLayout"><arg type="i" direction="in"/><arg type="i" direction="in"/><arg type="as" direction="in"/><arg type="u" direction="out"/><arg type="(ia{sv}av)" direction="out"/></method>
<method name="GetGroupProperties"><arg type="ai" direction="in"/><arg type="as" direction="in"/><arg type="a(ia{sv})" direction="out"/></method>
<method name="GetProperty"><arg type="i" direction="in"/><arg type="s" direction="in"/><arg type="v" direction="out"/></method>
<method name="Event"><arg type="i" direction="in"/><arg type="s" direction="in"/><arg type="v" direction="in"/><arg type="u" direction="in"/></method>
<method name="EventGroup"><arg type="a(isvu)" direction="in"/><arg type="ai" direction="out"/></method>
<method name="AboutToShow"><arg type="i" direction="in"/><arg type="b" direction="out"/></method>
<method name="AboutToShowGroup"><arg type="ai" direction="in"/><arg type="ai" direction="out"/><arg type="ai" direction="out"/></method>
<signal name="LayoutUpdated"><arg type="u"/><arg type="i"/></signal>
<signal name="ItemsPropertiesUpdated"><arg type="a(ia{sv})"/><arg type="a(ias)"/></signal>
</interface></node>'''
KINDS = {'Category': 's', 'Id': 's', 'Title': 's', 'Status': 's', 'IconName': 's', 'IconPixmap': 'a(iiay)', 'ToolTip': '(sa(iiay)ss)', 'ItemIsMenu': 'b', 'Menu': 'o',
         'WindowId': 'i', 'IconThemePath': 's', 'XAyatanaLabel': 's', 'XAyatanaLabelGuide': 's'}


class Tray:
    """A StatusNotifierItem with its menu, spoken over D-Bus: KDE, COSMIC, XFCE, Cinnamon, MATE, Budgie, LXQt, waybar, and GNOME
    with the AppIndicator extension (Ubuntu has it). shown is whether a tray has taken it."""
    def __init__(self, bus, timer, open_, quit_, changed):
        self.bus, self.timer, self.shown, self.last, self.turn = bus, timer, False, None, 1
        self.acts = {1: open_, 2: timer.toggle, 4: quit_}
        info = Gio.DBusNodeInfo.new_for_xml(XML % ''.join(f'<property name="{k}" type="{v}" access="read"/>' for k, v in KINDS.items()))
        for path, i in (('/StatusNotifierItem', info.interfaces[0]), ('/MenuBar', info.interfaces[1])):
            bus.register_object(path, i, self.call, self.get, None)

        def taken(b, r):
            try:
                b.call_finish(r)
                self.shown = True
            except GLib.Error:
                self.shown = False
            changed()

        def join(*_a):
            bus.call('org.kde.StatusNotifierWatcher', '/StatusNotifierWatcher', 'org.kde.StatusNotifierWatcher', 'RegisterStatusNotifierItem',
                     GLib.Variant('(s)', (bus.get_unique_name(),)), None, Gio.DBusCallFlags.NONE, 5000, None, taken)

        def left(*_a):
            self.shown = False
            changed()
        Gio.bus_watch_name_on_connection(bus, 'org.kde.StatusNotifierWatcher', Gio.BusNameWatcherFlags.NONE, join, left)     # panels start late, and restart

    def words(self):
        s = self.timer.s
        time = '' if s['mode'] == 'idle' else stint.clock(self.timer.left())
        return time, 'Stint, ready' if not time else f"{'Break' if s['mode'] == 'break' else 'Work'}{'' if s['running'] else ', paused'}, {time}"

    def pixels(self):
        import cairo, math
        s, out = self.timer.s, []
        idle, k = s['mode'] == 'idle', self.timer.share()
        for size in (22, 44):
            pic = cairo.ImageSurface(cairo.FORMAT_ARGB32, size, size)
            c, z = cairo.Context(pic), size / 22
            r, g, b = (.9, .9, .9) if idle else (.19, .82, .35) if s['mode'] == 'break' else (.3, .66, 1)
            c.set_line_cap(cairo.LINE_CAP_ROUND)
            c.set_line_width((1.6 if idle else 2.2) * z)
            if not idle:
                c.set_source_rgba(r, g, b, .3)
                c.arc(size / 2, size / 2, 9 * z, 0, 2 * math.pi)
                c.stroke()
            c.set_source_rgba(r, g, b, 1 if idle or s['running'] else .55)
            if idle or k > 0:
                c.arc(size / 2, size / 2, (8 if idle else 9) * z, -math.pi / 2 + (0 if idle else 2 * math.pi * (1 - k)), 1.5 * math.pi)
                c.stroke()
            if idle:
                c.move_to(size / 2, size / 2 - 4.5 * z)
                c.line_to(size / 2, size / 2)
                c.line_to(size / 2 + 3.2 * z, size / 2)
                c.stroke()
            else:                                            # the minutes left; in the last one, the seconds
                left = -(-self.timer.left() // 1000)
                n = str(-(-left // 60) if left >= 60 else left)
                c.select_font_face('sans-serif', cairo.FONT_SLANT_NORMAL, cairo.FONT_WEIGHT_BOLD)
                c.set_font_size((7.5 if len(n) > 2 else 10) * z)
                c.set_source_rgba(.95, .95, .95, 1 if s['running'] else .6)
                e = c.text_extents(n)
                c.move_to(size / 2 - e.width / 2 - e.x_bearing, size / 2 - e.height / 2 - e.y_bearing)
                c.show_text(n)
            pic.flush()
            data = bytearray(pic.get_data())
            if sys.byteorder == 'little':                    # the protocol wants ARGB, big end first
                data[0::4], data[1::4], data[2::4], data[3::4] = data[3::4], data[2::4], data[1::4], data[0::4]
            out.append((size, size, bytes(data)))
        return out

    def get(self, _c, _who, _path, _iface, name):
        time, words = self.words()
        if name in ('Version', 'TextDirection') or _iface == 'com.canonical.dbusmenu':
            return {'Version': GLib.Variant('u', 3), 'TextDirection': GLib.Variant('s', 'ltr'), 'Status': GLib.Variant('s', 'normal'), 'IconThemePath': GLib.Variant('as', [])}[name]
        return GLib.Variant(KINDS[name], {'Category': 'ApplicationStatus', 'Id': 'stint', 'Title': 'Stint', 'Status': 'Active', 'IconName': '', 'IconPixmap': self.pixels() if name == 'IconPixmap' else [],
                                          'ToolTip': ('', [], 'Stint', words), 'ItemIsMenu': False, 'Menu': '/MenuBar', 'WindowId': 0, 'IconThemePath': '',
                                          'XAyatanaLabel': time, 'XAyatanaLabelGuide': '00:00'}[name])

    def items(self):
        s = self.timer.s
        return {1: {'label': GLib.Variant('s', 'Open Stint')}, 2: {'label': GLib.Variant('s', 'Pause' if s['running'] else 'Start' if s['mode'] == 'idle' else 'Resume')},
                3: {'type': GLib.Variant('s', 'separator')}, 4: {'label': GLib.Variant('s', 'Quit Stint')}}

    def call(self, _c, _who, _path, _iface, method, args, reply):
        a, answer = args.unpack(), None
        run = lambda i: GLib.idle_add(lambda: self.acts.get(i, lambda: None)() and False)
        if method == 'Activate':
            run(1)
        elif method == 'SecondaryActivate':
            run(2)
        elif method == 'Scroll':
            if a[1].lower() == 'vertical' and a[0]:
                self.timer.nudge(1 if a[0] < 0 else -1)
        elif method == 'GetLayout':
            kids = [] if a[0] else [GLib.Variant('(ia{sv}av)', (i, p, [])) for i, p in self.items().items()]
            answer = GLib.Variant('(u(ia{sv}av))', (self.turn, (a[0], self.items().get(a[0], {'children-display': GLib.Variant('s', 'submenu')}), kids)))
        elif method == 'GetGroupProperties':
            answer = GLib.Variant('(a(ia{sv}))', ([(i, p) for i, p in self.items().items() if not a[0] or i in a[0]],))
        elif method == 'GetProperty':
            answer = GLib.Variant('(v)', (self.items().get(a[0], {}).get(a[1], GLib.Variant('s', '')),))
        elif method == 'Event':
            if a[1] == 'clicked':
                run(a[0])
        elif method == 'EventGroup':
            [run(e[0]) for e in a[0] if e[1] == 'clicked']
            answer = GLib.Variant('(ai)', ([],))
        elif method == 'AboutToShow':
            answer = GLib.Variant('(b)', (False,))
        elif method == 'AboutToShowGroup':
            answer = GLib.Variant('(aiai)', ([], []))
        reply.return_value(answer)

    def draw(self):
        time, words = self.words()
        s = self.timer.s
        tell = lambda name, v=None, path='/StatusNotifierItem', i='org.kde.StatusNotifierItem': self.bus.emit_signal(None, path, i, name, v)
        icon = (s['mode'], s['running'], round(self.timer.share() * 60), time[:-3] if len(time) > 5 or time[:2] != '00' else time)
        was, self.last = self.last, (icon, words, s['mode'] + str(s['running']))
        if was == self.last or not self.shown:
            return
        if not was or was[0] != icon:
            tell('NewIcon')
        tell('NewToolTip')
        tell('XAyatanaNewLabel', GLib.Variant('(ss)', (time, '00:00')))
        if not was or was[2] != self.last[2]:
            self.turn += 1
            tell('LayoutUpdated', GLib.Variant('(ui)', (self.turn, 0)), '/MenuBar', 'com.canonical.dbusmenu')


class App(Gtk.Application):
    def __init__(self):
        super().__init__(application_id=ID, flags=Gio.ApplicationFlags.HANDLES_COMMAND_LINE)
        self.win = self.tray = None

    def do_startup(self):
        Gtk.Application.do_startup(self)
        self.hold()
        css = Gtk.CssProvider()
        css.load_from_data((stint.CSS + CSS).replace('@fg@', 'white').replace('@hl@', 'rgba(255,255,255,.15)').encode()) if Gtk.get_minor_version() < 12 else css.load_from_string((stint.CSS + CSS).replace('@fg@', 'white').replace('@hl@', 'rgba(255,255,255,.15)'))
        Gtk.StyleContext.add_provider_for_display(Gdk.Display.get_default(), css, Gtk.STYLE_PROVIDER_PRIORITY_USER)
        Gtk.Window.set_default_icon_name(ID)
        self.win = w = Gtk.ApplicationWindow(application=self, title='Stint', resizable=False)
        w.add_css_class('stint')
        w.add_css_class('dark')
        head = Gtk.HeaderBar()
        w.set_titlebar(head)
        w.connect('close-request', self.closed)
        self.timer = stint.panel(w.get_visible, lambda _t: self.tray and self.tray.draw(), self.again, STATE, MINE,
                                 [('Start at sign-in', lambda: os.path.exists(AUTO), self.autostart)])
        shell = Gtk.Box()
        shell.add_css_class('shell')
        shell.append(self.timer.pane)
        w.set_child(shell)
        keys = Gtk.EventControllerKey()
        keys.connect('key-pressed', self.key)
        w.add_controller(keys)
        self.tray = Tray(self.get_dbus_connection(), self.timer, self.open, self.quit, lambda: None) if self.get_dbus_connection() else None
        for n in (signal.SIGTERM, signal.SIGINT):
            GLib.unix_signal_add(GLib.PRIORITY_DEFAULT, n, lambda: (self.quit(), False)[1])

    def do_command_line(self, line):
        words = line.get_arguments()[1:]
        k = words[0] if words else 'open'
        if k == 'open':
            self.open()
        elif k == 'quit':
            self.quit()
        elif k in ('toggle', 'skip', 'stop'):
            self.timer.command(k)
        elif k == '--version':
            line.print_literal(f'Stint {stint.VERSION}\n') if hasattr(line, 'print_literal') else print(stint.VERSION)
        elif k != 'background':
            print(__doc__)
        if k == '--version' or k not in ('open', 'toggle', 'skip', 'stop', 'background'):
            GLib.idle_add(lambda: self.useless() and self.quit())
        return 0

    def useless(self): return not self.win.get_visible() and self.timer.s['mode'] == 'idle' and not self.timer.linked() and not (self.tray and self.tray.shown)

    def open(self):
        self.win.present()
        self.timer.draw()

    def closed(self, _w):
        """Out of sight it goes on: in the tray, or while there is a timer or a linked device to keep up with."""
        self.win.set_visible(False)
        self.timer.unfold(False)
        if self.useless():
            self.quit()
        return True

    def key(self, _c, key, _code, mods):
        if isinstance(self.win.get_focus(), (Gtk.Text, Gtk.Entry)) or mods & (Gdk.ModifierType.CONTROL_MASK | Gdk.ModifierType.ALT_MASK):
            return False
        name = Gdk.keyval_name(key)
        act = {'space': self.timer.toggle, 'Up': lambda: self.timer.nudge(1), 'Down': lambda: self.timer.nudge(-1), 's': lambda: self.timer.command('skip'),
               'Delete': lambda: self.timer.command('stop'), 'Escape': self.win.close}.get(name)
        if act:
            act()
        return bool(act)

    def autostart(self, on):
        if on:
            os.makedirs(os.path.dirname(AUTO), exist_ok=True)
            with open(AUTO, 'w') as f:
                f.write(f'[Desktop Entry]\nType=Application\nName=Stint\nIcon={ID}\nExec={os.environ.get("STINT_BIN", "stint")} background\nX-GNOME-Autostart-enabled=true\n')
        elif os.path.exists(AUTO):
            os.remove(AUTO)

    def again(self):
        """Start on the new version. The timer and the links are on disk."""
        run = os.environ.get('STINT_BIN')
        self.quit()
        if run:
            os.execv('/bin/sh', ['sh', '-c', 'sleep 1; exec "$0" background', run])


def main():
    if not Gdk.Display.get_default() and not Gtk.init_check():
        sys.exit('Stint needs a desktop session.')
    sys.exit(App().run(sys.argv))


if __name__ == '__main__':
    main()
