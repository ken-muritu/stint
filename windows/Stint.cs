// Stint for Windows: a button inside the taskbar and a panel above it. The panel is ui/, which runs the shared core.js, lan.js and link.js.
// C# 5 on purpose: it compiles with the csc.exe that ships with Windows (see build.ps1).
using System;
using System.Collections.Generic;
using System.Drawing;
using System.Drawing.Drawing2D;
using System.Drawing.Text;
using System.IO;
using System.Net;
using System.Net.NetworkInformation;
using System.Net.Sockets;
using System.Runtime.InteropServices;
using System.Security.Cryptography;
using System.Text;
using System.Threading;
using System.Threading.Tasks;
using System.Windows.Forms;
using System.Windows.Automation;
using Microsoft.Web.WebView2.Core;
using Microsoft.Web.WebView2.WinForms;
using Microsoft.Win32;
using Windows.Foundation;
using Windows.Media.Control;
using Windows.UI.Notifications;

[assembly: System.Reflection.AssemblyTitle("Stint")]
[assembly: System.Reflection.AssemblyProduct("Stint")]
[assembly: System.Reflection.AssemblyVersion("2.1.0.0")]

namespace Stint
{
    static class Native
    {
        [StructLayout(LayoutKind.Sequential)] public struct Rect { public int Left, Top, Right, Bottom; }
        [StructLayout(LayoutKind.Sequential)] public struct Pair { public int X, Y; public Pair(int x, int y) { X = x; Y = y; } }
        [StructLayout(LayoutKind.Sequential, Pack = 1)] public struct Blend { public byte Op, Flags, Alpha, Format; }
        [StructLayout(LayoutKind.Sequential)] public struct Track { public int Size, Flags; public IntPtr Window; public int Time; }
        [DllImport("user32.dll", CharSet = CharSet.Unicode)] public static extern IntPtr FindWindow(string cls, string title);
        [DllImport("user32.dll", CharSet = CharSet.Unicode)] public static extern IntPtr FindWindowEx(IntPtr parent, IntPtr after, string cls, string title);
        [DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr h, out Rect r);
        [DllImport("user32.dll")] public static extern bool SetWindowPos(IntPtr h, IntPtr after, int x, int y, int cx, int cy, uint flags);
        [DllImport("user32.dll")] public static extern bool IsWindow(IntPtr h);
        [DllImport("user32.dll")] public static extern int GetDpiForWindow(IntPtr h);
        [DllImport("user32.dll", CharSet = CharSet.Unicode)] public static extern bool SetWindowText(IntPtr h, string text);
        [DllImport("user32.dll", CharSet = CharSet.Unicode)] public static extern int RegisterWindowMessage(string name);
        [DllImport("user32.dll")] public static extern bool PostMessage(IntPtr h, int msg, IntPtr w, IntPtr l);
        [DllImport("user32.dll")] public static extern bool AllowSetForegroundWindow(int pid);
        [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr h);
        [DllImport("user32.dll")] public static extern bool TrackMouseEvent(ref Track t);
        [DllImport("user32.dll")] public static extern bool UpdateLayeredWindow(IntPtr h, IntPtr screen, IntPtr at, ref Pair size, IntPtr dc, ref Pair from, int key, ref Blend blend, int flags);
        [DllImport("user32.dll")] public static extern IntPtr GetDC(IntPtr h);
        [DllImport("user32.dll")] public static extern int ReleaseDC(IntPtr h, IntPtr dc);
        [DllImport("gdi32.dll")] public static extern IntPtr CreateCompatibleDC(IntPtr dc);
        [DllImport("gdi32.dll")] public static extern bool DeleteDC(IntPtr dc);
        [DllImport("gdi32.dll")] public static extern IntPtr SelectObject(IntPtr dc, IntPtr o);
        [DllImport("gdi32.dll")] public static extern bool DeleteObject(IntPtr o);
        [DllImport("dwmapi.dll")] public static extern int DwmSetWindowAttribute(IntPtr h, int attr, ref int value, int size);
        [DllImport("shell32.dll", CharSet = CharSet.Unicode)] public static extern int SetCurrentProcessExplicitAppUserModelID(string id);
        public static readonly int Open = RegisterWindowMessage("Stint.Open"), Quit = RegisterWindowMessage("Stint.Quit");

        public static Rectangle Bounds(IntPtr h)
        {
            Rect r;
            return h != IntPtr.Zero && GetWindowRect(h, out r) ? Rectangle.FromLTRB(r.Left, r.Top, r.Right, r.Bottom) : Rectangle.Empty;
        }
        // The colour of the taskbar and its panels, which can differ from that of apps.
        public static bool LightShell()
        {
            var v = Registry.GetValue(@"HKEY_CURRENT_USER\Software\Microsoft\Windows\CurrentVersion\Themes\Personalize", "SystemUsesLightTheme", 0);
            return v is int && (int)v == 1;
        }
    }

    // What the taskbar button shows.
    class Face { public string Time = "", Tip = "Stint"; public float Left = 1; public bool Rest, Paused, Idle = true; }

    // The button: a child window of the taskbar, beside the clock, so it moves, hides and stacks with the taskbar.
    // It has a thread of its own that never waits for anything, because Windows ties the taskbar's input to it.
    class Slot : NativeWindow
    {
        public event Action Click, Middle, Menu;
        public event Action<int> Wheel;
        volatile Face face = new Face();
        volatile bool open, narrow, stop;
        volatile IntPtr handle;
        bool hover, down;
        string drawn = "";
        System.Windows.Forms.Timer clock;

        public Slot()
        {
            var t = new Thread(delegate()
            {
                clock = new System.Windows.Forms.Timer { Interval = 100 };
                clock.Tick += delegate { Tick(); };
                clock.Start();
                Application.Run();
            });
            t.IsBackground = true;
            t.SetApartmentState(ApartmentState.STA);
            t.Start();
        }
        public bool There { get { return handle != IntPtr.Zero; } }
        public Rectangle Bounds { get { return Native.Bounds(handle); } }
        public void Show(Face f) { face = f; }
        public void Pressed(bool on) { open = on; }
        public void Narrow(bool on) { narrow = on; }      // the app icons have come close: only the ring, with the minutes in it
        public void Remove() { stop = true; }

        void Tick()
        {
            try
            {
                if (stop) { if (Handle != IntPtr.Zero) DestroyHandle(); handle = IntPtr.Zero; Application.ExitThread(); return; }
                var bar = Native.FindWindow("Shell_TrayWnd", null);
                var b = Native.Bounds(bar);
                if (b.IsEmpty || b.Height > b.Width) { if (Handle != IntPtr.Zero) DestroyHandle(); handle = IntPtr.Zero; return; }
                if (Handle == IntPtr.Zero || !Native.IsWindow(Handle))
                {
                    if (Handle != IntPtr.Zero) ReleaseHandle();
                    drawn = "";
                    CreateHandle(new CreateParams { Caption = "Stint", Parent = bar, Style = 0x50000000 | 0x04000000, ExStyle = 0x80000 | 0x8000000, X = 0, Y = 0, Width = 1, Height = 1 });
                    handle = Handle;
                }
                Draw(bar, b);
            }
            catch (Exception) { handle = IntPtr.Zero; }       // Explorer is restarting; the next tick finds the new taskbar
        }

        void Draw(IntPtr bar, Rectangle b)
        {
            var f = face;
            var dpi = Native.GetDpiForWindow(bar);
            var k = (dpi == 0 ? 96 : dpi) / 96f;
            var light = Native.LightShell();
            var time = narrow || f.Idle ? "" : f.Time;
            var inside = "";
            if (narrow && !f.Idle)
            {
                var part = f.Time.Split(':');
                inside = part[0].TrimStart('0') != "" ? (int.Parse(part[0]) + (part[1] == "00" ? 0 : 1)).ToString() : int.Parse(part[1]).ToString();
            }
            var tray = Native.Bounds(Native.FindWindowEx(bar, IntPtr.Zero, "TrayNotifyWnd", null));
            var w = (int)Math.Round((time == "" ? 40 : time.Length > 5 ? 94 : 84) * k);
            var h = b.Height;
            var x = (tray.IsEmpty ? b.Right : tray.Left) - b.Left - w - (int)(2 * k);
            var key = string.Join("|", time, inside, f.Left.ToString("0.000"), f.Rest, f.Paused, f.Idle, hover, down, open, light, w, h, x, b.Location);
            if (key == drawn) return;
            drawn = key;
            using (var image = new Bitmap(w, h, System.Drawing.Imaging.PixelFormat.Format32bppPArgb))
            {
                using (var g = Graphics.FromImage(image))
                {
                    g.SmoothingMode = SmoothingMode.AntiAlias;
                    g.TextRenderingHint = TextRenderingHint.AntiAliasGridFit;
                    g.Clear(Color.FromArgb(1, 0, 0, 0));      // nearly clear, so the whole button takes clicks
                    var ink = light ? Color.FromArgb(27, 27, 27) : Color.White;
                    var side = Math.Min(h, 40 * k);
                    var plate = new RectangleF(.5f, (h - side) / 2 + .5f, w - 1, side - 1);
                    if (hover || open)
                        using (var path = Round(plate, 4 * k))
                        using (var fill = new SolidBrush(light ? Color.FromArgb(down ? 80 : 150, 255, 255, 255) : Color.FromArgb(down ? 11 : 16, 255, 255, 255)))
                        using (var edge = new Pen(light ? Color.FromArgb(14, 0, 0, 0) : Color.FromArgb(18, 255, 255, 255))) { g.FillPath(fill, path); g.DrawPath(edge, path); }
                    var size = (inside == "" ? 15 : 25) * k;
                    var ring = new RectangleF(time == "" ? (w - size) / 2 : 10 * k, (h - size) / 2, size, size);
                    var tint = f.Idle ? ink : f.Rest ? (light ? Color.FromArgb(31, 157, 69) : Color.FromArgb(48, 209, 88)) : (light ? Color.FromArgb(0, 95, 184) : Color.FromArgb(96, 175, 255));
                    using (var track = new Pen(Color.FromArgb(70, tint), 2.2f * k))
                    using (var arc = new Pen(Color.FromArgb(f.Paused ? 130 : 255, tint), 2.2f * k) { StartCap = LineCap.Round, EndCap = LineCap.Round })
                    {
                        g.DrawEllipse(track, ring);
                        if (f.Idle)                              // at rest it is a clock face
                        {
                            arc.Width = 1.5f * k;
                            g.DrawEllipse(arc, ring);
                            var c = new PointF(ring.X + size / 2, ring.Y + size / 2);
                            g.DrawLines(arc, new[] { new PointF(c.X, c.Y - 4 * k), c, new PointF(c.X + 3 * k, c.Y) });
                        }
                        else if (f.Left > 0) g.DrawArc(arc, ring, -90 + 360 * (1 - f.Left), 360 * f.Left);
                    }
                    if (inside != "")
                        using (var font = new Font("Segoe UI Variable Text", (inside.Length > 2 ? 9 : 11) * k, FontStyle.Bold, GraphicsUnit.Pixel))
                        using (var brush = new SolidBrush(Color.FromArgb(f.Paused ? 150 : 255, ink)))
                        {
                            var one = g.MeasureString(inside, font, 99, StringFormat.GenericTypographic);
                            g.DrawString(inside, font, brush, (w - one.Width) / 2, (h - one.Height) / 2, StringFormat.GenericTypographic);
                        }
                    if (time != "")
                        using (var font = new Font("Segoe UI Variable Text", 12 * k, FontStyle.Regular, GraphicsUnit.Pixel))
                        using (var brush = new SolidBrush(Color.FromArgb(f.Paused ? 150 : 255, ink)))
                        {
                            // Each digit in a cell of its own, so the time does not shift as it counts.
                            var at = ring.Right + 7 * k;
                            var cell = g.MeasureString("0", font, 99, StringFormat.GenericTypographic).Width + .3f * k;
                            foreach (var c in time)
                            {
                                var s = c.ToString();
                                var one = g.MeasureString(s, font, 99, StringFormat.GenericTypographic);
                                var room = c == ':' ? one.Width + 1.5f * k : cell;
                                g.DrawString(s, font, brush, at + (room - one.Width) / 2, (h - one.Height) / 2, StringFormat.GenericTypographic);
                                at += room;
                            }
                        }
                }
                Native.SetWindowPos(Handle, IntPtr.Zero, x, 0, w, h, 0x0010 | 0x0040);     // on top of its neighbours, shown, not activated
                Paint(image);
            }
            Native.SetWindowText(Handle, f.Tip);           // what a screen reader says
        }

        static GraphicsPath Round(RectangleF r, float c)
        {
            var p = new GraphicsPath();
            c *= 2;
            p.AddArc(r.X, r.Y, c, c, 180, 90);
            p.AddArc(r.Right - c, r.Y, c, c, 270, 90);
            p.AddArc(r.Right - c, r.Bottom - c, c, c, 0, 90);
            p.AddArc(r.X, r.Bottom - c, c, c, 90, 90);
            p.CloseFigure();
            return p;
        }

        void Paint(Bitmap image)
        {
            var screen = Native.GetDC(IntPtr.Zero);
            var dc = Native.CreateCompatibleDC(screen);
            var bits = image.GetHbitmap(Color.FromArgb(0));
            var old = Native.SelectObject(dc, bits);
            var size = new Native.Pair(image.Width, image.Height);
            var from = new Native.Pair(0, 0);
            var blend = new Native.Blend { Op = 0, Flags = 0, Alpha = 255, Format = 1 };
            Native.UpdateLayeredWindow(Handle, screen, IntPtr.Zero, ref size, dc, ref from, 0, ref blend, 2);
            Native.SelectObject(dc, old);
            Native.DeleteObject(bits);
            Native.DeleteDC(dc);
            Native.ReleaseDC(IntPtr.Zero, screen);
        }

        protected override void WndProc(ref Message m)
        {
            Action act = null;
            switch (m.Msg)
            {
                case 0x0200:
                    if (!hover)
                    {
                        hover = true;
                        var t = new Native.Track { Size = Marshal.SizeOf(typeof(Native.Track)), Flags = 2, Window = Handle };
                        Native.TrackMouseEvent(ref t);
                    }
                    break;
                case 0x02A3: hover = down = false; break;
                case 0x0201: case 0x0203: down = true; break;
                case 0x0202: if (down) act = Click; down = false; break;
                case 0x0205: act = Menu; break;
                case 0x0208: act = Middle; break;
                case 0x020A:
                    var by = Math.Sign((short)((long)m.WParam >> 16));
                    if (Wheel != null) Wheel(by);
                    return;
                case 0x0021: m.Result = new IntPtr(3); return;      // a click does not take the keyboard from the app in use
            }
            if (act != null) { act(); return; }
            base.WndProc(ref m);
        }
    }

    class Panel : Form
    {
        const string Id = "Daelus.Stint", RunKey = @"HKEY_CURRENT_USER\Software\Microsoft\Windows\CurrentVersion\Run";
        // STINT_DATA gives a test copy its own timer, beside the one in use.
        static readonly string Test = Environment.GetEnvironmentVariable("STINT_DATA");
        static readonly string Data = Test ?? Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "Stint");

        readonly WebView2 web = new WebView2();
        readonly NotifyIcon tray = new NotifyIcon();      // only where the taskbar has no place for the button
        readonly ContextMenuStrip menu = new ContextMenuStrip();
        readonly ToolStripMenuItem startItem = new ToolStripMenuItem("Start"), autoItem = new ToolStripMenuItem("Start at sign-in");
        readonly System.Windows.Forms.Timer keeper = new System.Windows.Forms.Timer();
        readonly Slot slot = new Slot();
        readonly SynchronizationContext ui;
        GlobalSystemMediaTransportControlsSessionManager media;
        string lastMedia = "";
        int wide = 300, high = 420, ticks;
        DateTime closed;
        bool ready, shown;

        public Panel()
        {
            ui = SynchronizationContext.Current ?? new WindowsFormsSynchronizationContext();
            Text = "Stint";
            FormBorderStyle = FormBorderStyle.None;
            StartPosition = FormStartPosition.Manual;
            AutoScaleMode = AutoScaleMode.None;
            ShowInTaskbar = false;
            TopMost = true;
            Icon = Icon.ExtractAssociatedIcon(Application.ExecutablePath);
            web.Dock = DockStyle.Fill;
            Controls.Add(web);
            Colours();

            menu.Items.Add("Open Stint", null, delegate { Open(); });
            startItem.Click += delegate { Post("toggle"); };
            menu.Items.Add(startItem);
            menu.Items.Add(new ToolStripSeparator());
            autoItem.Click += delegate { AutoStart(!autoItem.Checked); };
            menu.Items.Add(autoItem);
            menu.Items.Add("Quit Stint", null, delegate { Application.Exit(); });
            tray.ContextMenuStrip = menu;
            tray.Icon = Icon;
            tray.Text = "Stint";
            tray.MouseClick += delegate(object s, MouseEventArgs e) { if (e.Button == MouseButtons.Left) Toggle(); };

            slot.Click += delegate { ui.Post(delegate { Toggle(); }, null); };
            slot.Middle += delegate { ui.Post(delegate { Post("toggle"); }, null); };
            slot.Wheel += delegate(int by) { ui.Post(delegate { Post("nudge\t" + by); }, null); };
            slot.Menu += delegate { ui.Post(delegate { Native.SetForegroundWindow(Handle); menu.Show(Cursor.Position, ToolStripDropDownDirection.AboveLeft); }, null); };

            Deactivate += delegate { Hide(true); };
            SystemEvents.UserPreferenceChanged += delegate { ui.Post(delegate { Colours(); }, null); };
            SystemEvents.PowerModeChanged += delegate(object s, PowerModeChangedEventArgs e) { if (e.Mode == PowerModes.Resume) ui.Post(delegate { Post("wake"); }, null); };
            NetworkChange.NetworkAddressChanged += delegate { ui.Post(delegate { Post("wake"); }, null); };
            Application.ApplicationExit += delegate { tray.Visible = false; slot.Remove(); Thread.Sleep(150); };
            keeper.Interval = 1000;
            keeper.Tick += async delegate
            {
                Post("tick");                                    // a hidden page's own clock may be slowed down; this one is not
                tray.Visible = !slot.There && ticks > 3;
                if (ticks % 43200 == 60 && !shown) Updater.Check();  // a minute after starting, then twice a day
                if (ticks++ % 3 == 0) await MeasureRoom();
                if (shown) await ReadMedia();
            };
        }

        protected override CreateParams CreateParams
        {
            get { var p = base.CreateParams; p.ExStyle |= 0x80; return p; }   // tool window: not in Alt+Tab
        }
        protected override void SetVisibleCore(bool on) { base.SetVisibleCore(on && ready && shown); }

        protected override void WndProc(ref Message m)
        {
            if (m.Msg == Native.Open) Open();
            else if (m.Msg == Native.Quit) Application.Exit();
            base.WndProc(ref m);
        }

        void Colours()
        {
            var light = Native.LightShell();
            BackColor = light ? Color.FromArgb(243, 243, 243) : Color.FromArgb(44, 44, 44);
            web.DefaultBackgroundColor = BackColor;
            if (web.CoreWebView2 != null) web.CoreWebView2.Profile.PreferredColorScheme = light ? CoreWebView2PreferredColorScheme.Light : CoreWebView2PreferredColorScheme.Dark;
            int dark = light ? 0 : 1, round = 2;
            if (IsHandleCreated) { Native.DwmSetWindowAttribute(Handle, 20, ref dark, 4); Native.DwmSetWindowAttribute(Handle, 33, ref round, 4); }
        }

        public async Task Start()
        {
            CreateHandle();
            Colours();
            Register();
            var dir = Path.Combine(Path.GetDirectoryName(Application.ExecutablePath), "ui");
            // The chime is booked ahead on the audio clock and must play without a click first.
            var args = "--autoplay-policy=no-user-gesture-required --disable-background-timer-throttling --disable-renderer-backgrounding --disable-backgrounding-occluded-windows --disable-features=IntensiveWakeUpThrottling";
            var debug = Environment.GetEnvironmentVariable("STINT_DEBUG_PORT");
            if (!string.IsNullOrEmpty(debug)) args += " --remote-debugging-port=" + int.Parse(debug);
            try
            {
                var env = await CoreWebView2Environment.CreateAsync(null, Path.Combine(Data, "webview"), new CoreWebView2EnvironmentOptions(args));
                await web.EnsureCoreWebView2Async(env);
            }
            catch (Exception ex)
            {
                MessageBox.Show("Stint needs the Microsoft Edge WebView2 runtime. Installing Stint again adds it.\n\n" + ex.Message, "Stint");
                Application.Exit();
                return;
            }
            Colours();
            var core = web.CoreWebView2;
            core.Settings.AreDefaultContextMenusEnabled = false;
            core.Settings.IsStatusBarEnabled = false;
            core.Settings.IsZoomControlEnabled = false;
            core.Settings.AreBrowserAcceleratorKeysEnabled = false;
            core.SetVirtualHostNameToFolderMapping("stint.local", dir, CoreWebView2HostResourceAccessKind.Allow);
            core.WebMessageReceived += OnMessage;
            core.NewWindowRequested += delegate(object s, CoreWebView2NewWindowRequestedEventArgs e) { e.Handled = true; };
            core.NavigationStarting += delegate(object s, CoreWebView2NavigationStartingEventArgs e) { if (!e.Uri.StartsWith("https://stint.local/")) e.Cancel = true; };
            core.ProcessFailed += delegate { ui.Post(delegate { try { core.Reload(); } catch (Exception) { Application.Restart(); } }, null); };
            core.Navigate("https://stint.local/index.html");
            keeper.Start();
            try { media = await Wait(GlobalSystemMediaTransportControlsSessionManager.RequestAsync()); }
            catch (Exception) { media = null; }   // no player controls on this Windows; the timer still works
        }

        // Windows shows the name and icon given here on Stint's notifications and in its settings for them.
        void Register()
        {
            try
            {
                Native.SetCurrentProcessExplicitAppUserModelID(Id);
                var key = @"HKEY_CURRENT_USER\Software\Classes\AppUserModelId\" + Id;
                Registry.SetValue(key, "DisplayName", "Stint");
                Registry.SetValue(key, "IconUri", Path.Combine(Path.GetDirectoryName(Application.ExecutablePath), "stint.png"));
            }
            catch (Exception) { /* notifications then go through the old kind */ }
        }

        void OnMessage(object sender, CoreWebView2WebMessageReceivedEventArgs e)
        {
            var parts = e.TryGetWebMessageAsString().Split(new[] { '\t' });
            switch (parts[0])
            {
                case "ready":
                    ready = true;
                    lastMedia = "";
                    autoItem.Checked = AutoStarts();
                    Post("autostart\t" + (autoItem.Checked ? "1" : "0"));
                    Post("name\t" + Environment.MachineName);
                    break;
                case "size":
                    wide = int.Parse(parts[1]);
                    high = int.Parse(parts[2]);
                    if (shown) Place(0);
                    break;
                case "face":
                    var f = new Face { Time = parts[1], Left = float.Parse(parts[2], System.Globalization.CultureInfo.InvariantCulture), Rest = parts[3] == "break", Idle = parts[3] == "idle", Paused = parts[4] == "1", Tip = parts[5] };
                    slot.Show(f);
                    tray.Text = f.Tip.Length > 60 ? f.Tip.Substring(0, 60) : f.Tip;
                    startItem.Text = f.Idle ? "Start" : f.Paused ? "Resume" : "Pause";
                    break;
                case "close": Hide(false); break;
                case "notify": Notify(parts[1], parts[2]); break;
                case "autostart": AutoStart(parts[1] == "1"); break;
                case "media": var _ = Control(parts[1]); break;
                case "air": if (parts[1] == "1") Air.Open(delegate(string text, string from) { Post("udp\t" + from + "\t" + text); }); else Air.Close(); break;
                case "udp": Air.Send(parts[2], parts[1]); break;
            }
        }

        void Post(string message)
        {
            if (ready && web.CoreWebView2 != null) web.CoreWebView2.PostWebMessageAsString(message);
        }

        void Notify(string head, string body)
        {
            try
            {
                var xml = ToastNotificationManager.GetTemplateContent(ToastTemplateType.ToastText02);
                var lines = xml.GetElementsByTagName("text");
                lines[0].AppendChild(xml.CreateTextNode(head));
                lines[1].AppendChild(xml.CreateTextNode(body));
                var audio = xml.CreateElement("audio");            // Stint plays its own chime
                audio.SetAttribute("silent", "true");
                xml.DocumentElement.AppendChild(audio);
                var toast = new ToastNotification(xml) { Tag = "stint" };
                toast.Activated += delegate { ui.Post(delegate { Open(); }, null); };
                ToastNotificationManager.CreateToastNotifier(Id).Show(toast);
            }
            catch (Exception)
            {
                tray.Visible = true;
                tray.ShowBalloonTip(8000, head, body, ToolTipIcon.None);
            }
        }

        // csc 4.x cannot await a Windows Runtime operation by itself.
        static Task<T> Wait<T>(IAsyncOperation<T> operation)
        {
            var done = new TaskCompletionSource<T>();
            operation.Completed = delegate(IAsyncOperation<T> o, AsyncStatus status)
            {
                if (status == AsyncStatus.Completed) done.TrySetResult(o.GetResults());
                else done.TrySetException(new InvalidOperationException(status.ToString()));
            };
            return done.Task;
        }

        GlobalSystemMediaTransportControlsSession Session()
        {
            return media == null ? null : media.GetCurrentSession();
        }

        async Task ReadMedia()
        {
            var message = "media\t0\t0\t";
            try
            {
                var s = Session();
                if (s != null)
                {
                    var playing = s.GetPlaybackInfo().PlaybackStatus == GlobalSystemMediaTransportControlsSessionPlaybackStatus.Playing;
                    var p = await Wait(s.TryGetMediaPropertiesAsync());
                    var title = string.IsNullOrEmpty(p.Artist) ? p.Title : p.Artist + " – " + p.Title;
                    message = "media\t1\t" + (playing ? "1" : "0") + "\t" + (title ?? "").Replace('\t', ' ');
                }
            }
            catch (Exception) { /* the player went away mid-read */ }
            if (ready && message != lastMedia) { lastMedia = message; Post(message); }
        }

        async Task Control(string what)
        {
            try
            {
                var s = Session();
                if (s == null) return;
                if (what == "prev") await Wait(s.TrySkipPreviousAsync());
                else if (what == "next") await Wait(s.TrySkipNextAsync());
                else await Wait(s.TryTogglePlayPauseAsync());
                await ReadMedia();
            }
            catch (Exception) { /* the player went away */ }
        }

        // ---- the panel, where Windows puts its own
        void Toggle()
        {
            // The click that lands on the button has already closed the panel by taking the focus.
            if (shown || (DateTime.UtcNow - closed).TotalMilliseconds < 300) Hide(false); else Open();
        }

        void Open()
        {
            if (!ready || shown) return;
            shown = true;
            slot.Pressed(true);
            Post("open");
            Place(SystemInformation.UIEffectsEnabled ? 24 : 0);
            Visible = true;
            Activate();
            Native.SetForegroundWindow(Handle);
            web.Focus();
            var from = DateTime.UtcNow;
            var glide = new System.Windows.Forms.Timer { Interval = 10 };
            glide.Tick += delegate
            {
                var t = Math.Min(1, (DateTime.UtcNow - from).TotalMilliseconds / 160);
                if (shown) Place(SystemInformation.UIEffectsEnabled ? (int)(24 * Math.Pow(1 - t, 3)) : 0);
                if (t >= 1 || !shown) glide.Dispose();
            };
            glide.Start();
        }

        void Hide(bool lost)
        {
            if (!shown) return;
            shown = false;
            if (lost) closed = DateTime.UtcNow;
            slot.Pressed(false);
            Visible = false;
            Post("closed");
        }

        void Place(int below)
        {
            var bar = Native.FindWindow("Shell_TrayWnd", null);
            var screen = bar == IntPtr.Zero ? Screen.PrimaryScreen : Screen.FromHandle(bar);
            var k = Native.GetDpiForWindow(bar == IntPtr.Zero ? Handle : bar) / 96f;
            var b = Native.Bounds(bar);
            var gap = (int)(12 * k);
            int w = (int)Math.Ceiling(wide * k), h = Math.Min((int)Math.Ceiling(high * k), screen.WorkingArea.Height - 2 * gap);
            var mid = slot.There ? slot.Bounds.Left + slot.Bounds.Width / 2 : screen.Bounds.Right;
            var x = Math.Max(screen.Bounds.Left + gap, Math.Min(mid - w / 2, screen.Bounds.Right - w - gap));
            var top = !b.IsEmpty && b.Width > b.Height && b.Top <= screen.Bounds.Top && b.Bottom < screen.Bounds.Bottom - 50;
            var floor = b.IsEmpty || b.Height > b.Width ? screen.WorkingArea.Bottom : Math.Min(b.Top, screen.Bounds.Bottom);
            SetBounds(x, top ? b.Bottom + gap - below : floor - h - gap + below, w, h);
        }

        // App icons spread as more open. When they come near the button, it gives up its digits.
        async Task MeasureRoom()
        {
            if (!slot.There) return;
            var here = slot.Bounds;
            var right = await Task.Run(() =>
            {
                try
                {
                    var bar = AutomationElement.FromHandle(Native.FindWindow("Shell_TrayWnd", null));
                    var icons = bar.FindAll(TreeScope.Descendants, new PropertyCondition(AutomationElement.ClassNameProperty, "Taskbar.TaskListButtonAutomationPeer"));
                    var most = 0;
                    foreach (AutomationElement i in icons) most = Math.Max(most, (int)i.Current.BoundingRectangle.Right);
                    return most;
                }
                catch (Exception) { return 0; }
            });
            var k = Native.GetDpiForWindow(Handle) / 96f;
            if (!here.IsEmpty) slot.Narrow(right > here.Right - 88 * k);
        }

        // ---- starting with Windows
        static readonly string OldLink = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.Startup), "Stint.lnk");
        static bool AutoStarts() { return Registry.GetValue(RunKey, "Stint", null) != null; }
        void AutoStart(bool on)
        {
            using (var key = Registry.CurrentUser.OpenSubKey(RunKey.Substring(18), true))
                if (on) key.SetValue("Stint", "\"" + Application.ExecutablePath + "\" --quiet"); else key.DeleteValue("Stint", false);
            autoItem.Checked = on;
            Post("autostart\t" + (on ? "1" : "0"));
        }

        [STAThread]
        static void Main(string[] args)
        {
            var quit = Array.IndexOf(args, "--quit") >= 0;
            bool first;
            using (new Mutex(true, "Stint.SingleInstance" + (Test ?? "").GetHashCode(), out first))
            {
                if (!first || quit)
                {
                    if (first) return;
                    Native.AllowSetForegroundWindow(-1);          // a second start opens the panel of the first
                    for (var h = IntPtr.Zero; (h = Native.FindWindowEx(IntPtr.Zero, h, null, "Stint")) != IntPtr.Zero;) Native.PostMessage(h, quit ? Native.Quit : Native.Open, IntPtr.Zero, IntPtr.Zero);
                    return;
                }
                Directory.CreateDirectory(Data);
                if (Test == null && File.Exists(OldLink)) { try { File.Delete(OldLink); Registry.SetValue(RunKey, "Stint", "\"" + Application.ExecutablePath + "\" --quiet"); } catch (Exception) { /* kept as it was */ } }
                Application.EnableVisualStyles();
                WindowsFormsSynchronizationContext.AutoInstall = true;
                var panel = new Panel();
                var quiet = Array.IndexOf(args, "--quiet") >= 0;
                EventHandler begin = null;
                begin = async delegate
                {
                    Application.Idle -= begin;
                    await panel.Start();
                    for (var i = 0; !quiet && i < 100 && !panel.ready; i++) await Task.Delay(100);
                    if (!quiet) panel.Open();
                };
                Application.Idle += begin;
                Application.Run();
            }
        }
    }

    // The UDP socket that lan.js talks through. Open only while linked or looking for devices.
    static class Air
    {
        const int Port = 47815;
        static UdpClient sock;

        public static async void Open(Action<string, string> heard)
        {
            if (sock != null) return;
            UdpClient mine;
            try
            {
                mine = new UdpClient(AddressFamily.InterNetwork) { EnableBroadcast = true };
                mine.Client.SetSocketOption(SocketOptionLevel.Socket, SocketOptionName.ReuseAddress, true);
                mine.Client.IOControl(unchecked((int)0x9800000C), new byte[4], null);     // an unreachable device must not break the socket
                mine.Client.Bind(new IPEndPoint(IPAddress.Any, Port));
            }
            catch (SocketException) { return; }                    // asked for again a second later
            sock = mine;
            while (sock == mine)
            {
                try
                {
                    var r = await mine.ReceiveAsync();
                    if (r.Buffer.Length < 5000) heard(Encoding.UTF8.GetString(r.Buffer).Replace('\t', ' '), r.RemoteEndPoint.Address.ToString());
                }
                catch (ObjectDisposedException) { return; }
                catch (SocketException) { }
            }
        }

        public static void Close() { var s = sock; sock = null; if (s != null) s.Close(); }

        public static void Send(string text, string to)
        {
            if (sock == null) return;
            var data = Encoding.UTF8.GetBytes(text);
            foreach (var a in to != "" ? new List<IPAddress> { IPAddress.Parse(to) } : Everyone())
                try { sock.Send(data, data.Length, new IPEndPoint(a, Port)); } catch (SocketException) { /* no network; the next repeat gets through */ }
        }

        static List<IPAddress> Everyone()
        {
            var all = new List<IPAddress>();
            foreach (var n in NetworkInterface.GetAllNetworkInterfaces())
            {
                if (n.OperationalStatus != OperationalStatus.Up || n.NetworkInterfaceType == NetworkInterfaceType.Loopback) continue;
                foreach (var u in n.GetIPProperties().UnicastAddresses)
                {
                    if (u.Address.AddressFamily != AddressFamily.InterNetwork || u.IPv4Mask == null) continue;
                    byte[] a = u.Address.GetAddressBytes(), m = u.IPv4Mask.GetAddressBytes();
                    if (m[3] == 255) continue;                       // a tunnel to one address
                    for (var i = 0; i < 4; i++) a[i] |= (byte)~m[i];
                    all.Add(new IPAddress(a));
                }
            }
            return all;
        }
    }

    // Fetches a newer installer from Stint's releases, checks that it carries our signature, and runs it silently.
    static class Updater
    {
        const string Repo = "https://github.com/ken-muritu/stint/releases";
        const string Key = "<RSAKeyValue><Modulus>4O0iIGbu8gUI5opZ3ksvumY6GS9v7kg3GFeZqFXgM1v0X/EScz8AYyQ6/ccdyBdXxd/KkTtoecbGYeLAyEkleXbnodviutEuHu3yvHXSPiJXEvDQmYXzqbS9L0n9C2BuvG7t7oRCHwLHlxRuFb5GF7xmzh4e2ATiERxaGccJga22tJomkqApp4Wt+6NaNzwaSLZ/WXstT1WgA3k+MBQRiExXUyGdQk+KSCixxJbzXvnMatmbWUkNUAgtybbVkda0aFTGwH/Js9Glp7YlHC21DmLnYvkzaI/NM5yDUYP0oP63Y1dnHILEWJPXe5sEbIs/I5iaOcQj3SQ8HmcUq6nkNNmTC6/rCcUkrB3vbqZ7pdF+CxPuaUROTZB21aKngCMzIqW8sa/pWJtTGLRSM/YvTfAGeIxc3VjQSTTy9nfQ+IbuLaOvESHpBI8mdo7ymg6zhg+Jfx28GGc3/sG3AchjsYsg0zUyOdTDhIo8pZjd9dBXq/cCEaftm2l+kDBTIfZ7</Modulus><Exponent>AQAB</Exponent></RSAKeyValue>";

        public static void Check()
        {
            if (Environment.GetEnvironmentVariable("STINT_DATA") != null) return;
            Task.Run(delegate
            {
                try
                {
                    ServicePointManager.SecurityProtocol = SecurityProtocolType.Tls12;
                    var ask = (HttpWebRequest)WebRequest.Create(Repo + "/latest");
                    ask.AllowAutoRedirect = false;
                    ask.Timeout = 15000;
                    string tag;
                    using (var answer = ask.GetResponse()) tag = (answer.Headers["Location"] ?? "").Split('/').GetValue((answer.Headers["Location"] ?? "").Split('/').Length - 1).ToString();
                    Version now = System.Reflection.Assembly.GetExecutingAssembly().GetName().Version, next;
                    if (!tag.StartsWith("v") || !Version.TryParse(tag.Substring(1) + ".0", out next) || next <= now) return;
                    byte[] setup, mark;
                    using (var net = new WebClient())
                    {
                        mark = net.DownloadData(Repo + "/download/" + tag + "/stint-setup.exe.sig");
                        setup = net.DownloadData(Repo + "/download/" + tag + "/stint-setup.exe");
                    }
                    if (!Ours(setup, mark)) return;
                    var file = Path.Combine(Path.GetTempPath(), "stint-setup-" + tag + ".exe");
                    File.WriteAllBytes(file, setup);
                    System.Diagnostics.Process.Start(new System.Diagnostics.ProcessStartInfo(file, "/VERYSILENT /SUPPRESSMSGBOXES /NORESTART") { UseShellExecute = false });
                }
                catch (Exception) { /* no connection; tried again in half a day */ }
            });
        }

        public static bool Ours(byte[] data, byte[] mark)
        {
            using (var rsa = new RSACryptoServiceProvider())
            {
                rsa.PersistKeyInCsp = false;
                rsa.FromXmlString(Key);
                return rsa.VerifyData(data, "SHA256", mark);
            }
        }
    }
}
