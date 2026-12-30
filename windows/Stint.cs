// Stint for Windows: a small always-on-top window around ui/, which runs the shared core.js and link.js.
// C# 5 on purpose: it compiles with the csc.exe that ships with Windows (see build.ps1).
using System;
using System.Drawing;
using System.IO;
using System.Runtime.InteropServices;
using System.Threading;
using System.Threading.Tasks;
using System.Windows.Forms;
using System.Windows.Automation;
using Microsoft.Web.WebView2.Core;
using Microsoft.Web.WebView2.WinForms;
using Windows.Foundation;
using Windows.Media.Control;

[assembly: System.Reflection.AssemblyTitle("Stint")]
[assembly: System.Reflection.AssemblyProduct("Stint")]
[assembly: System.Reflection.AssemblyVersion("2.0.0.0")]

namespace Stint
{
    static class Native
    {
        [DllImport("user32.dll")] public static extern bool SetProcessDPIAware();
        [DllImport("user32.dll")] public static extern bool SetWindowPos(IntPtr h, IntPtr after, int x, int y, int cx, int cy, uint flags);
        [StructLayout(LayoutKind.Sequential)] public struct Rect { public int Left, Top, Right, Bottom; }
        [DllImport("user32.dll", CharSet = CharSet.Unicode)] public static extern IntPtr FindWindow(string cls, string title);
        [DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr h, out Rect r);
        [DllImport("shell32.dll")] public static extern int SHQueryUserNotificationState(out int state);
        public delegate void WinEvent(IntPtr hook, uint e, IntPtr h, int obj, int child, uint thread, uint time);
        [DllImport("user32.dll")] public static extern IntPtr SetWinEventHook(uint min, uint max, IntPtr mod, WinEvent proc, uint pid, uint tid, uint flags);
        [DllImport("user32.dll")] public static extern short GetAsyncKeyState(int key);
        [DllImport("dwmapi.dll")] public static extern int DwmSetWindowAttribute(IntPtr h, int attr, ref int value, int size);
    }

    class Bar : Form
    {
        // STINT_DATA gives a test copy its own timer, beside the one in use.
        static readonly string Data = Environment.GetEnvironmentVariable("STINT_DATA") ??
            Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "Stint");
        static readonly string PosFile = Path.Combine(Data, "pos.txt");
        static readonly string StartLink = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.Startup), "Stint.lnk");

        readonly WebView2 web = new WebView2();
        readonly NotifyIcon tray = new NotifyIcon();
        readonly ToolStripMenuItem autoItem = new ToolStripMenuItem("Start at sign-in");
        readonly System.Windows.Forms.Timer keeper = new System.Windows.Forms.Timer();
        GlobalSystemMediaTransportControlsSessionManager media;
        string lastMedia = "";
        int left, top;        // where the pill sits; the card grows from it
        int room = -1, ticks; // width free for the pill on the taskbar, in CSS pixels; 0 = no limit
        bool hiddenForFullScreen;
        Native.WinEvent onForeground;
        Size grab;            // where on the pill the button went down
        bool expanded, ready;

        public Bar()
        {
            Text = "Stint";
            FormBorderStyle = FormBorderStyle.None;
            StartPosition = FormStartPosition.Manual;
            ShowInTaskbar = false;
            TopMost = true;
            BackColor = Color.FromArgb(28, 28, 31);
            Icon = Icon.ExtractAssociatedIcon(Application.ExecutablePath);
            LoadPosition();
            Place(Scaled(72), Scaled(34));

            web.Dock = DockStyle.Fill;
            web.DefaultBackgroundColor = BackColor;
            Controls.Add(web);

            var menu = new ContextMenuStrip();
            menu.Items.Add("Show or hide", null, delegate { Toggle(); });
            menu.Items.Add("Start or pause", null, delegate { Post("toggle"); });
            menu.Items.Add("Move back to the taskbar", null, delegate { ResetPosition(); });
            autoItem.Click += delegate { SetAutoStart(!File.Exists(StartLink)); };
            menu.Items.Add(autoItem);
            menu.Items.Add("Quit Stint", null, delegate { Close(); });
            tray.ContextMenuStrip = menu;
            tray.Icon = Icon;
            tray.Text = "Stint";
            tray.Visible = true;
            tray.MouseClick += delegate(object s, MouseEventArgs e) { if (e.Button == MouseButtons.Left) Toggle(); };
            autoItem.Checked = File.Exists(StartLink);

            Deactivate += delegate { if (expanded) Post("collapse"); };
            FormClosed += delegate { tray.Visible = false; };
            keeper.Interval = 1000;
            keeper.Tick += async delegate
            {
                GetOutOfTheWay();
                StayOnTop();
                if (ticks % 43200 == 60) CheckForUpdate();          // a minute after starting, then twice a day
                if (ticks++ % 3 == 0) await MeasureRoom();
                await ReadMedia();
            };
            Load += async delegate { await Start(); };
        }

        protected override CreateParams CreateParams
        {
            get { var p = base.CreateParams; p.ExStyle |= 0x80; return p; }   // tool window: not in Alt+Tab
        }

        protected override void OnHandleCreated(EventArgs e)
        {
            base.OnHandleCreated(e);
            int round = 2;
            Native.DwmSetWindowAttribute(Handle, 33, ref round, 4);
        }

        async Task Start()
        {
            var ui = Path.Combine(Path.GetDirectoryName(Application.ExecutablePath), "ui");
            // The chime is booked ahead on the audio clock and must play without a click first.
            var args = "--autoplay-policy=no-user-gesture-required --disable-background-timer-throttling --disable-renderer-backgrounding --disable-backgrounding-occluded-windows";
            var debug = Environment.GetEnvironmentVariable("STINT_DEBUG_PORT");
            if (!string.IsNullOrEmpty(debug)) args += " --remote-debugging-port=" + int.Parse(debug);
            try
            {
                var env = await CoreWebView2Environment.CreateAsync(null, Path.Combine(Data, "webview"), new CoreWebView2EnvironmentOptions(args));
                await web.EnsureCoreWebView2Async(env);
            }
            catch (Exception ex)
            {
                MessageBox.Show("Stint needs the Microsoft Edge WebView2 runtime.\n\n" + ex.Message, "Stint");
                Close();
                return;
            }
            var core = web.CoreWebView2;
            core.Settings.AreDefaultContextMenusEnabled = false;
            core.Settings.IsStatusBarEnabled = false;
            core.Settings.IsZoomControlEnabled = false;
            core.Settings.AreBrowserAcceleratorKeysEnabled = false;
            core.SetVirtualHostNameToFolderMapping("stint.local", ui, CoreWebView2HostResourceAccessKind.Allow);
            core.WebMessageReceived += OnMessage;
            core.NewWindowRequested += delegate(object s, CoreWebView2NewWindowRequestedEventArgs e) { e.Handled = true; };
            core.NavigationStarting += delegate(object s, CoreWebView2NavigationStartingEventArgs e) { if (!e.Uri.StartsWith("https://stint.local/")) e.Cancel = true; };
            core.Navigate("https://stint.local/index.html");
            // Clicking the taskbar raises it; take the place back at once rather than on the next tick.
            onForeground = delegate { StayOnTop(); };
            Native.SetWinEventHook(3, 3, IntPtr.Zero, onForeground, 0, 0, 0);
            keeper.Start();
            try { media = await Wait(GlobalSystemMediaTransportControlsSessionManager.RequestAsync()); }
            catch (Exception) { media = null; }   // no player controls on this Windows; the timer still works
        }

        async void OnMessage(object sender, CoreWebView2WebMessageReceivedEventArgs e)
        {
            var parts = e.TryGetWebMessageAsString().Split(new[] { '\t' });
            switch (parts[0])
            {
                case "ready":
                    ready = true;
                    lastMedia = "";
                    room = -1;
                    Post("autostart\t" + (File.Exists(StartLink) ? "1" : "0"));
                    break;
                case "press":
                    grab = new Size(int.Parse(parts[1]), int.Parse(parts[2]));
                    break;
                case "size":
                    expanded = parts[3] == "1";
                    Place(Scaled(int.Parse(parts[1])), Scaled(int.Parse(parts[2])));
                    if (expanded) { Activate(); web.Focus(); }
                    break;
                case "drag":
                    if (expanded) break;
                    await Drag();
                    left = Left;
                    top = Top;
                    SavePosition();
                    await MeasureRoom();
                    break;
                case "notify":
                    tray.ShowBalloonTip(8000, parts[1], parts[2], ToolTipIcon.None);
                    break;
                case "tip":
                    tray.Text = parts[1].Length > 60 ? parts[1].Substring(0, 60) : parts[1];
                    break;
                case "autostart":
                    SetAutoStart(parts[1] == "1");
                    break;
                case "media":
                    await Control(parts[1]);
                    break;
            }
        }

        void Post(string message)
        {
            if (ready && web.CoreWebView2 != null) web.CoreWebView2.PostWebMessageAsString(message);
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

        void SetAutoStart(bool on)
        {
            if (on)
            {
                dynamic shell = Activator.CreateInstance(Type.GetTypeFromProgID("WScript.Shell"));
                dynamic link = shell.CreateShortcut(StartLink);
                link.TargetPath = Application.ExecutablePath;
                link.Save();
            }
            else File.Delete(StartLink);
            autoItem.Checked = on;
            Post("autostart\t" + (on ? "1" : "0"));
        }

        // update.ps1 looks at Stint's releases, builds a newer one here and starts it; it does nothing when this is the newest.
        static void CheckForUpdate()
        {
            if (Environment.GetEnvironmentVariable("STINT_DATA") != null) return;
            var script = Path.Combine(Path.GetDirectoryName(Application.ExecutablePath), "update.ps1");
            if (!File.Exists(script)) return;
            var p = new System.Diagnostics.ProcessStartInfo("powershell.exe", "-NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File \"" + script + "\"");
            p.CreateNoWindow = true;
            p.UseShellExecute = false;
            try { System.Diagnostics.Process.Start(p); } catch (Exception) { /* try again in half a day */ }
        }

        void Toggle()
        {
            Visible = !Visible;
            hiddenForFullScreen = false;
            if (Visible) StayOnTop();
        }

        // Clicking the taskbar puts it above other topmost windows, so take the place back.
        void StayOnTop()
        {
            if (Visible) Native.SetWindowPos(Handle, new IntPtr(-1), 0, 0, 0, 0, 0x0001 | 0x0002 | 0x0010);
        }

        // The web view holds the mouse, so follow the cursor until the button comes up.
        async Task Drag()
        {
            var button = SystemInformation.MouseButtonsSwapped ? 2 : 1;
            while ((Native.GetAsyncKeyState(button) & 0x8000) != 0)
            {
                Location = Cursor.Position - grab;
                await Task.Delay(15);
            }
            Location = Cursor.Position - grab;   // where it was let go: a flick can end between polls
        }

        // Full-screen video, games and slides cover the taskbar; the pill goes with it.
        void GetOutOfTheWay()
        {
            int state;
            if (Native.SHQueryUserNotificationState(out state) != 0) return;
            var full = state == 2 || state == 3 || state == 4;
            if (full && Visible && !expanded) { hiddenForFullScreen = true; Visible = false; }
            else if (!full && hiddenForFullScreen) { hiddenForFullScreen = false; Visible = true; }
        }

        static Rectangle Taskbar()
        {
            Native.Rect r;
            var h = Native.FindWindow("Shell_TrayWnd", null);
            if (h == IntPtr.Zero || !Native.GetWindowRect(h, out r)) return Rectangle.Empty;
            return Rectangle.FromLTRB(r.Left, r.Top, r.Right, r.Bottom);
        }

        // A button on the Windows 11 taskbar, by its automation id; empty when it cannot be read.
        static Rectangle TaskbarButton(string id)
        {
            try
            {
                var tray = AutomationElement.FromHandle(Native.FindWindow("Shell_TrayWnd", null));
                var button = tray.FindFirst(TreeScope.Descendants, new PropertyCondition(AutomationElement.AutomationIdProperty, id));
                if (button == null) return Rectangle.Empty;
                var r = button.Current.BoundingRectangle;
                return new Rectangle((int)r.X, (int)r.Y, (int)r.Width, (int)r.Height);
            }
            catch (Exception) { return Rectangle.Empty; }
        }

        // Centred icons spread left as apps open, so the pill must know how much space is left.
        async Task MeasureRoom()
        {
            var start = await Task.Run(() => TaskbarButton("StartButton"));
            var next = 0;
            var bar = Taskbar();
            if (!start.IsEmpty && bar.Contains(new Point(left + 1, top + 1)) && start.Left > left)
                next = (start.Left - left - Scaled(8)) * 100 / Scaled(100);
            if (ready && next != room) { room = next; Post("room\t" + next); }
        }

        int Scaled(int px)
        {
            using (var g = Graphics.FromHwnd(IntPtr.Zero)) return (int)Math.Ceiling(px * g.DpiX / 96.0);
        }

        void Place(int w, int h)
        {
            var screen = Screen.FromPoint(new Point(left, top)).Bounds;
            var x = Math.Max(screen.Left, Math.Min(left, screen.Right - w - 4));
            var bar = Taskbar();
            var y = expanded && bar.Contains(new Point(left + 1, top + 1)) && bar.Top <= screen.Top ? bar.Bottom + Scaled(6) : top;
            y = Math.Max(screen.Top, Math.Min(y, screen.Bottom - h - 4));
            SetBounds(x, y, w, h);
        }

        // On the taskbar at the far left, after the weather button; otherwise the top left corner.
        void LoadPosition()
        {
            var area = Screen.PrimaryScreen.WorkingArea;
            var bar = Taskbar();
            left = area.Left + Scaled(4);
            top = area.Top + Scaled(4);
            if (!bar.IsEmpty && bar.Width > bar.Height)
            {
                var widgets = TaskbarButton("WidgetsButton");
                if (!widgets.IsEmpty && widgets.Left < bar.Left + bar.Width / 4) left = widgets.Right + Scaled(6);
                top = bar.Top + Math.Max(0, (bar.Height - Scaled(34)) / 2);
            }
            try
            {
                var p = File.ReadAllText(PosFile).Split(',');
                var x = int.Parse(p[0]);
                var y = int.Parse(p[1]);
                foreach (var s in Screen.AllScreens)
                    if (s.Bounds.Contains(x, y)) { left = x; top = y; }
            }
            catch (Exception) { /* not moved by hand */ }
        }

        void SavePosition()
        {
            Directory.CreateDirectory(Data);
            File.WriteAllText(PosFile, left + "," + top);
        }

        void ResetPosition()
        {
            File.Delete(PosFile);
            LoadPosition();
            Place(Width, Height);
            Visible = true;
            room = -1;
        }

        [STAThread]
        static void Main()
        {
            bool first;
            using (new Mutex(true, "Stint.SingleInstance" + (Environment.GetEnvironmentVariable("STINT_DATA") ?? "").GetHashCode(), out first))
            {
                if (!first) return;
                Native.SetProcessDPIAware();
                Directory.CreateDirectory(Data);
                Application.EnableVisualStyles();
                Application.Run(new Bar());
            }
        }
    }
}
