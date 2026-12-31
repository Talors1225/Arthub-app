using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Drawing;
using System.IO;
using System.Net;
using System.Net.Sockets;
using System.Runtime.InteropServices;
using System.Text;
using System.Text.RegularExpressions;
using System.Threading;
using System.Windows.Forms;
using Microsoft.Web.WebView2.Core;
using Microsoft.Web.WebView2.WinForms;

[assembly: System.Reflection.AssemblyTitle("ArtHub")]
[assembly: System.Reflection.AssemblyProduct("ArtHub")]
[assembly: System.Reflection.AssemblyDescription("ArtHub 1.0.1 正式版")]
[assembly: System.Reflection.AssemblyVersion("1.0.1.0")]
[assembly: System.Reflection.AssemblyFileVersion("1.0.1.0")]
[assembly: System.Reflection.AssemblyInformationalVersion("1.0.1 正式版")]

namespace ArtHubOffline
{
    internal static class Program
    {
        private static Mutex _mutex;
        private static int _port = 3212;
        private static bool _lan = false;

        [STAThread]
        private static void Main(string[] args)
        {
            bool createdNew = false;
            try
            {
                _mutex = new Mutex(true, "ArtHubOfflineWebUISingleInstance", out createdNew);
            }
            catch
            {
                createdNew = true;
            }

            if (!createdNew)
            {
                TryActivateExisting();
                return;
            }

            try
            {
                SetProcessDpiAwarenessContext(new IntPtr(-4));
            }
            catch
            {
                try
                {
                    SetProcessDPIAware();
                }
                catch
                {
                }
            }

            Application.EnableVisualStyles();
            Application.SetCompatibleTextRenderingDefault(false);

            string baseDir = AppDomain.CurrentDomain.BaseDirectory;

            if (args != null)
            {
                for (int i = 0; i < args.Length; i++)
                {
                    if (string.Equals(args[i], "--lan", StringComparison.OrdinalIgnoreCase))
                    {
                        _lan = true;
                    }
                }
            }

            int wanted = ReadPort(baseDir);
            _port = FindFreePort(wanted);

            bool serverStarted = false;
            try
            {
                serverStarted = StartServer(baseDir, _port, _lan);
            }
            catch
            {
                serverStarted = false;
            }

            if (!serverStarted)
            {
                MessageBox.Show("无法启动本地服务 ArtHubCore，请确认已正确安装。", "ArtHub",
                    MessageBoxButtons.OK, MessageBoxIcon.Error);
                return;
            }

            if (!WaitHealthy(_port, 8000))
            {
                try
                {
                    File.AppendAllText(Path.Combine(baseDir, "shell-error.log"),
                        string.Format("[{0:O}] WaitHealthy timeout on port {1}\r\n", DateTime.Now, _port));
                }
                catch { }
                MessageBox.Show(
                    string.Format("本地服务启动超时（端口 {0} 无响应），请检查是否被防火墙或安全软件拦截。", _port),
                    "ArtHub",
                    MessageBoxButtons.OK,
                    MessageBoxIcon.Error);
                StopServer();
                return;
            }

            try
            {
                Application.Run(new ShellForm(_port, _lan));
            }
            catch (Exception ex)
            {
                try
                {
                    File.WriteAllText(Path.Combine(baseDir, "shell-error.log"), ex.ToString());
                }
                catch
                {
                }
            }
            finally
            {
                try
                {
                    StopServer();
                }
                catch
                {
                }

                try
                {
                    if (_mutex != null)
                    {
                        _mutex.ReleaseMutex();
                        _mutex.Dispose();
                    }
                }
                catch
                {
                }
            }
        }

        private static void TryActivateExisting()
        {
            try
            {
                IntPtr h = FindWindow(null, null);
                while (h != IntPtr.Zero)
                {
                    StringBuilder sb = new StringBuilder(512);
                    GetWindowText(h, sb, sb.Capacity);
                    string title = sb.ToString();
                    if (title != null && title.IndexOf("ArtHub", StringComparison.OrdinalIgnoreCase) >= 0)
                    {
                        ShowWindow(h, SW_RESTORE);
                        SetForegroundWindow(h);
                        break;
                    }
                    h = GetWindow(h, GW_HWNDNEXT);
                }
            }
            catch
            {
            }
        }

        private static int ReadPort(string baseDir)
        {
            int port = 3212;
            try
            {
                string cfg = Path.Combine(Path.Combine(baseDir, "server"), "config.json");
                if (File.Exists(cfg))
                {
                    string text = File.ReadAllText(cfg);
                    Match m = Regex.Match(text, "\"port\"\\s*:\\s*(\\d+)");
                    if (m.Success)
                    {
                        int p;
                        if (int.TryParse(m.Groups[1].Value, out p) && p > 0 && p < 65536)
                        {
                            port = p;
                        }
                    }
                }
            }
            catch
            {
            }
            return port;
        }

        private static int FindFreePort(int start)
        {
            int first = start;
            if (first < 3212 || first > 3299)
            {
                first = 3212;
            }

            for (int p = first; p <= 3299; p++)
            {
                if (IsFree(p))
                {
                    return p;
                }
            }

            for (int p = 3212; p < first; p++)
            {
                if (IsFree(p))
                {
                    return p;
                }
            }

            return first;
        }

        private static bool IsFree(int port)
        {
            TcpListener listener = null;
            try
            {
                listener = new TcpListener(IPAddress.Loopback, port);
                listener.Start();
                return true;
            }
            catch
            {
                return false;
            }
            finally
            {
                if (listener != null)
                {
                    try
                    {
                        listener.Stop();
                    }
                    catch
                    {
                    }
                }
            }
        }

        private static bool StartServer(string baseDir, int port, bool lan)
        {
            try
            {
                PackServer.Start(baseDir, port, lan);
                return true;
            }
            catch (Exception ex)
            {
                try
                {
                    File.WriteAllText(Path.Combine(baseDir, "shell-error.log"), ex.ToString());
                }
                catch
                {
                }
                return false;
            }
        }

        private static void StopServer()
        {
            try
            {
                PackServer.Stop();
            }
            catch
            {
            }
        }

        private static bool WaitHealthy(int port, int timeoutMs)
        {
            string url = string.Format("http://127.0.0.1:{0}/__health", port);
            int waited = 0;
            int step = 200;
            while (waited < timeoutMs)
            {
                try
                {
                    HttpWebRequest req = (HttpWebRequest)WebRequest.Create(url);
                    req.Timeout = 1000;
                    req.Method = "GET";
                    using (HttpWebResponse resp = (HttpWebResponse)req.GetResponse())
                    {
                        if ((int)resp.StatusCode == 200)
                        {
                            return true;
                        }
                    }
                }
                catch
                {
                }

                Thread.Sleep(step);
                waited += step;
            }
            return false;
        }

        public static List<string> GetLanAddresses()
        {
            return PackServer.LanAddresses();
        }

        private const int SW_RESTORE = 9;
        private const int GW_HWNDNEXT = 2;

        [DllImport("user32.dll", CharSet = CharSet.Unicode)]
        private static extern IntPtr FindWindow(string cls, string name);

        [DllImport("user32.dll", CharSet = CharSet.Unicode)]
        private static extern int GetWindowText(IntPtr h, StringBuilder sb, int max);

        [DllImport("user32.dll")]
        private static extern IntPtr GetWindow(IntPtr h, int cmd);

        [DllImport("user32.dll")]
        private static extern bool ShowWindow(IntPtr h, int cmd);

        [DllImport("user32.dll")]
        private static extern bool SetForegroundWindow(IntPtr h);

        [DllImport("user32.dll")]
        private static extern bool SetProcessDPIAware();

        [DllImport("user32.dll")]
        private static extern bool SetProcessDpiAwarenessContext(IntPtr dpiContext);
    }

    public class ShellForm : Form
    {
        private const int WM_NCCALCSIZE = 0x0083;
        private const int WM_NCACTIVATE = 0x0086;
        private const int WM_GETMINMAXINFO = 0x0024;
        private const int WM_NCHITTEST = 0x0084;
        private const int WM_NCLBUTTONDOWN = 0xA1;
        private const int HTCAPTION = 2;
        private const int WS_CAPTION = 0x00C00000;
        private const int SM_CXSIZEFRAME = 32;
        private const int SM_CYSIZEFRAME = 33;
        private const int SM_CXPADDEDBORDER = 92;

        [DllImport("user32.dll")]
        private static extern int GetSystemMetrics(int nIndex);

        [StructLayout(LayoutKind.Sequential)]
        private struct NCCALCSIZE_PARAMS
        {
            public RECT rgrc0;
            public RECT rgrc1;
            public RECT rgrc2;
            public IntPtr lppos;
        }
        private const int HTCLIENT = 1;
        private const int HTLEFT = 10;
        private const int HTRIGHT = 11;
        private const int HTTOP = 12;
        private const int HTTOPLEFT = 13;
        private const int HTTOPRIGHT = 14;
        private const int HTBOTTOM = 15;
        private const int HTBOTTOMLEFT = 16;
        private const int HTBOTTOMRIGHT = 17;

        private const int WS_THICKFRAME = 0x00040000;
        private const int WS_MINIMIZEBOX = 0x00020000;
        private const int WS_MAXIMIZEBOX = 0x00010000;
        private const int WS_SYSMENU = 0x00080000;

        private const int DWMWA_WINDOW_CORNER_PREFERENCE = 33;
        private const int DWMWCP_ROUND = 2;
        private const int DWMWA_USE_IMMERSIVE_DARK_MODE = 20;
        private const int DWMWA_USE_IMMERSIVE_DARK_MODE_FALLBACK = 19;

        private const string MODE_WINDOWED_BORDERLESS = "windowed-borderless";
        private const string MODE_FULLSCREEN = "fullscreen";
        private const string MODE_WINDOWED_NATIVE = "windowed-native";

        private int _port;
        private bool _lan;

        private WebView2 _webView;
        private CoreWebView2Environment _env;
        private bool _webViewReady = false;
        private bool _gpuFallbackTried = false;
        private bool _udfFallbackTried = false;
        private int _navRetryCount = 0;

        private string _displayMode = "windowed-borderless";
        private bool _alwaysOnTop = false;
        private Rectangle _savedNormalBounds = Rectangle.Empty;
        private FormWindowState _savedPreFullscreenState = FormWindowState.Normal;
        private bool _hasSavedWindowState = false;
        private bool _savedMaximized = false;
        private bool _windowReadyForSave = false;

        [StructLayout(LayoutKind.Sequential)]
        private struct MARGINS
        {
            public int cxLeftWidth;
            public int cxRightWidth;
            public int cyTopHeight;
            public int cyBottomHeight;
        }

        [StructLayout(LayoutKind.Sequential)]
        private struct RECT
        {
            public int left;
            public int top;
            public int right;
            public int bottom;
        }

        [StructLayout(LayoutKind.Sequential)]
        private struct POINT
        {
            public int x;
            public int y;
        }

        [StructLayout(LayoutKind.Sequential)]
        private struct MONITORINFO
        {
            public int cbSize;
            public RECT rcMonitor;
            public RECT rcWork;
            public int dwFlags;
        }

        [StructLayout(LayoutKind.Sequential)]
        private struct MINMAXINFO
        {
            public POINT ptReserved;
            public POINT ptMaxSize;
            public POINT ptMaxPosition;
            public POINT ptMinTrackSize;
            public POINT ptMaxTrackSize;
        }

        [DllImport("dwmapi.dll")]
        private static extern int DwmExtendFrameIntoClientArea(IntPtr hWnd, ref MARGINS m);

        [DllImport("dwmapi.dll")]
        private static extern int DwmSetWindowAttribute(IntPtr hWnd, int attr, ref int value, int size);

        [DllImport("user32.dll")]
        private static extern bool ReleaseCapture();

        [DllImport("user32.dll")]
        private static extern IntPtr SendMessage(IntPtr hWnd, int msg, IntPtr wParam, IntPtr lParam);

        [DllImport("user32.dll")]
        private static extern IntPtr MonitorFromWindow(IntPtr hWnd, int flags);

        [DllImport("user32.dll")]
        private static extern bool GetMonitorInfo(IntPtr hMonitor, ref MONITORINFO mi);

        public ShellForm(int port, bool lan)
        {
            _port = port;
            _lan = lan;

            Text = "ArtHub";
            try
            {
                Icon appIcon = Icon.ExtractAssociatedIcon(Application.ExecutablePath);
                if (appIcon != null)
                {
                    this.Icon = appIcon;
                }
            }
            catch
            {
            }
            FormBorderStyle = FormBorderStyle.None;
            StartPosition = FormStartPosition.CenterScreen;
            ClientSize = new Size(1280, 800);
            MinimumSize = new Size(860, 560);
            BackColor = Color.FromArgb(18, 18, 18);
            Padding = new Padding(4);
            DoubleBuffered = true;
            _displayMode = MODE_WINDOWED_BORDERLESS;

            LoadWindowState();

            _webView = new WebView2();
            _webView.Dock = DockStyle.Fill;
            _webView.DefaultBackgroundColor = Color.FromArgb(20, 20, 20);
            Controls.Add(_webView);
        }

        protected override CreateParams CreateParams
        {
            get
            {
                CreateParams cp = base.CreateParams;
                // 标准 Chrome/VSCode 无边框模式：保留 WS_THICKFRAME + WS_CAPTION 以原生支持拖到屏幕顶部 Aero Snap 一键最大化
                cp.Style = cp.Style | WS_THICKFRAME | WS_CAPTION | WS_MINIMIZEBOX | WS_MAXIMIZEBOX | WS_SYSMENU;
                return cp;
            }
        }

        protected override void OnHandleCreated(EventArgs e)
        {
            base.OnHandleCreated(e);

            try
            {
                int dark = 1;
                DwmSetWindowAttribute(this.Handle, 20, ref dark, sizeof(int));
            }
            catch
            {
            }

            ApplyDwmBorderlessAttributes();
            ApplyPaddingForState();
        }

        private void ApplyDwmBorderlessAttributes()
        {
            if (!IsHandleCreated) return;
            try
            {
                int dark = 1;
                if (DwmSetWindowAttribute(this.Handle, DWMWA_USE_IMMERSIVE_DARK_MODE, ref dark, sizeof(int)) != 0)
                {
                    DwmSetWindowAttribute(this.Handle, DWMWA_USE_IMMERSIVE_DARK_MODE_FALLBACK, ref dark, sizeof(int));
                }
            }
            catch { }

            try
            {
                // 设为深炭黑（与 #121212 融合），在保留 WS_CAPTION 时 Windows 11 DWM 严格遵循此边框色，永不泛白
                int darkBorder = 0x00242424;
                DwmSetWindowAttribute(this.Handle, 34, ref darkBorder, sizeof(int));
            }
            catch { }

            try
            {
                int pref = (WindowState == FormWindowState.Normal && _displayMode == MODE_WINDOWED_BORDERLESS) ? DWMWCP_ROUND : 1;
                DwmSetWindowAttribute(this.Handle, DWMWA_WINDOW_CORNER_PREFERENCE, ref pref, sizeof(int));
            }
            catch { }
        }

        protected override void OnActivated(EventArgs e)
        {
            base.OnActivated(e);
            ApplyDwmBorderlessAttributes();
        }

        protected override void OnShown(EventArgs e)
        {
            base.OnShown(e);
            if (_hasSavedWindowState)
            {
                if (_displayMode == MODE_WINDOWED_NATIVE)
                {
                    FormBorderStyle = FormBorderStyle.Sizable;
                    Padding = Padding.Empty;
                    ApplyNativeDarkTitleBar();
                }
                else if (_displayMode == MODE_FULLSCREEN)
                {
                    _displayMode = MODE_WINDOWED_BORDERLESS;
                    EnterFullscreen();
                }

                if (_savedMaximized && _displayMode != MODE_FULLSCREEN)
                {
                    WindowState = FormWindowState.Maximized;
                }
            }
            _windowReadyForSave = true;
            ApplyDwmBorderlessAttributes();
            ApplyPaddingForState();
            InitWebView();
        }

        private static string WindowStateFilePath()
        {
            return Path.Combine(
                Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),
                "ArtHubOfflineWebUI", "window-state.json");
        }

        private static bool IsBoundsVisibleOnAnyScreen(Rectangle rect)
        {
            if (rect.Width < 200 || rect.Height < 120) return false;
            try
            {
                foreach (Screen scr in Screen.AllScreens)
                {
                    Rectangle inter = Rectangle.Intersect(rect, scr.WorkingArea);
                    if (inter.Width >= 100 && inter.Height >= 60)
                    {
                        return true;
                    }
                }
            }
            catch
            {
            }
            return false;
        }

        private static Rectangle ClampBoundsToWorkingArea(Rectangle rect)
        {
            try
            {
                Screen scr = Screen.FromRectangle(rect);
                Rectangle wa = scr != null ? scr.WorkingArea : Screen.PrimaryScreen.WorkingArea;
                int w = Math.Min(rect.Width, wa.Width);
                int h = Math.Min(rect.Height, wa.Height);
                int x = rect.X;
                int y = rect.Y;
                if (x < wa.Left) x = wa.Left;
                if (x + w > wa.Right) x = Math.Max(wa.Left, wa.Right - w);
                if (y < wa.Top) y = wa.Top;
                if (y + h > wa.Bottom) y = Math.Max(wa.Top, wa.Bottom - h);
                return new Rectangle(x, y, w, h);
            }
            catch
            {
                return rect;
            }
        }

        private void LoadWindowState()
        {
            try
            {
                string path = WindowStateFilePath();
                if (!File.Exists(path)) return;
                string raw = File.ReadAllText(path, Encoding.UTF8);
                if (string.IsNullOrEmpty(raw)) return;

                int x, y, w, h;
                if (TryParseIntField(raw, "x", out x)
                    && TryParseIntField(raw, "y", out y)
                    && TryParseIntField(raw, "width", out w)
                    && TryParseIntField(raw, "height", out h))
                {
                    if (w < MinimumSize.Width) w = MinimumSize.Width;
                    if (h < MinimumSize.Height) h = MinimumSize.Height;
                    Rectangle candidate = new Rectangle(x, y, w, h);
                    if (IsBoundsVisibleOnAnyScreen(candidate))
                    {
                        candidate = ClampBoundsToWorkingArea(candidate);
                        StartPosition = FormStartPosition.Manual;
                        Bounds = candidate;
                        _savedNormalBounds = candidate;
                        _hasSavedWindowState = true;
                    }
                    else
                    {
                        ClientSize = new Size(w, h);
                        _savedNormalBounds = new Rectangle(Location, Size);
                        _hasSavedWindowState = true;
                    }
                }

                bool maxVal;
                if (TryParseBoolField(raw, "maximized", out maxVal))
                {
                    _savedMaximized = maxVal;
                }

                bool topVal;
                if (TryParseBoolField(raw, "alwaysOnTop", out topVal))
                {
                    _alwaysOnTop = topVal;
                    TopMost = topVal;
                }

                string mode = ParseStringField(raw, "displayMode");
                if (mode == MODE_WINDOWED_BORDERLESS || mode == MODE_WINDOWED_NATIVE || mode == MODE_FULLSCREEN)
                {
                    _displayMode = mode;
                }
            }
            catch
            {
            }
        }

        private void SaveWindowState()
        {
            try
            {
                Rectangle rect = _savedNormalBounds;
                if (WindowState == FormWindowState.Normal && _displayMode != MODE_FULLSCREEN)
                {
                    rect = Bounds;
                }
                else if (rect.IsEmpty && RestoreBounds.Width >= MinimumSize.Width && RestoreBounds.Height >= MinimumSize.Height)
                {
                    rect = RestoreBounds;
                }
                if (rect.Width < MinimumSize.Width || rect.Height < MinimumSize.Height)
                {
                    rect = new Rectangle(Location.X, Location.Y, Math.Max(Width, MinimumSize.Width), Math.Max(Height, MinimumSize.Height));
                }
                rect = ClampBoundsToWorkingArea(rect);

                bool maximized = (WindowState == FormWindowState.Maximized) || (_displayMode == MODE_FULLSCREEN && _savedPreFullscreenState == FormWindowState.Maximized);
                string json = string.Format(
                    "{{\"x\":{0},\"y\":{1},\"width\":{2},\"height\":{3},\"maximized\":{4},\"displayMode\":\"{5}\",\"alwaysOnTop\":{6}}}",
                    rect.X, rect.Y, rect.Width, rect.Height,
                    maximized ? "true" : "false",
                    JsonEscape(_displayMode),
                    _alwaysOnTop ? "true" : "false");

                string path = WindowStateFilePath();
                string dir = Path.GetDirectoryName(path);
                if (!string.IsNullOrEmpty(dir) && !Directory.Exists(dir))
                {
                    Directory.CreateDirectory(dir);
                }
                File.WriteAllText(path, json, new UTF8Encoding(false));
            }
            catch
            {
            }
        }

        protected override void OnMove(EventArgs e)
        {
            base.OnMove(e);
            if (_windowReadyForSave && WindowState == FormWindowState.Normal && _displayMode != MODE_FULLSCREEN
                && Width >= MinimumSize.Width && Height >= MinimumSize.Height)
            {
                _savedNormalBounds = Bounds;
            }
        }

        private void ApplyPaddingForState()
        {
            if (_displayMode == MODE_FULLSCREEN)
            {
                Padding = Padding.Empty;
                return;
            }

            if (_displayMode == MODE_WINDOWED_NATIVE)
            {
                Padding = Padding.Empty;
                return;
            }

            if (WindowState == FormWindowState.Maximized)
            {
                Padding = new Padding(0);
            }
            else
            {
                Padding = new Padding(2);
            }
        }

        private static void LogShellError(string context, Exception ex)
        {
            string line = string.Format("[{0:O}] {1}: {2}\r\n", DateTime.Now, context, ex == null ? "unknown" : ex.ToString());
            try
            {
                File.AppendAllText(Path.Combine(AppDomain.CurrentDomain.BaseDirectory, "shell-error.log"), line, new UTF8Encoding(false));
                return;
            }
            catch { }
            try
            {
                string dir = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "ArtHubOfflineWebUI");
                if (!Directory.Exists(dir)) Directory.CreateDirectory(dir);
                File.AppendAllText(Path.Combine(dir, "shell-error.log"), line, new UTF8Encoding(false));
            }
            catch { }
        }

        private void RecreateWebViewControl()
        {
            try
            {
                if (_webView != null)
                {
                    Controls.Remove(_webView);
                    _webView.Dispose();
                }
            }
            catch { }
            _webViewReady = false;
            _webView = new WebView2();
            _webView.Dock = DockStyle.Fill;
            _webView.DefaultBackgroundColor = Color.FromArgb(20, 20, 20);
            Controls.Add(_webView);
        }

        private void ShowWebViewFatalError(Exception ex)
        {
            string detail = ex != null ? ex.Message : "未知错误";
            bool missingRuntime = ex is WebView2RuntimeNotFoundException
                || (detail != null && (detail.IndexOf("WebView2", StringComparison.OrdinalIgnoreCase) >= 0 && detail.IndexOf("not found", StringComparison.OrdinalIgnoreCase) >= 0));
            if (missingRuntime)
            {
                DialogResult res = MessageBox.Show(
                    "未检测到 Microsoft Edge WebView2 运行时，无法渲染界面。\n\n点击「是」前往微软官网下载安装 WebView2 Runtime（Evergreen）后重新打开 ArtHub。",
                    "ArtHub - 缺少 WebView2 运行时",
                    MessageBoxButtons.YesNo,
                    MessageBoxIcon.Warning);
                if (res == DialogResult.Yes)
                {
                    try { Process.Start(new ProcessStartInfo("https://developer.microsoft.com/microsoft-edge/webview2/") { UseShellExecute = true }); }
                    catch { }
                }
            }
            else
            {
                MessageBox.Show(
                    "WebView2 界面引擎初始化失败，已将详情写入 shell-error.log。\n\n错误信息：" + detail,
                    "ArtHub - 启动异常",
                    MessageBoxButtons.OK,
                    MessageBoxIcon.Error);
            }
        }

        private void InitWebView()
        {
            InitWebView(false, false);
        }

        private void InitWebView(bool softwareRender, bool useTempUdf)
        {
            try
            {
                string udf = useTempUdf
                    ? Path.Combine(Path.GetTempPath(), "ArtHubOfflineWebUI-WV2-" + Process.GetCurrentProcess().Id)
                    : Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "ArtHubOfflineWebUI", "WebView2");

                try
                {
                    if (!Directory.Exists(udf))
                    {
                        Directory.CreateDirectory(udf);
                    }
                }
                catch (Exception dirEx)
                {
                    LogShellError("CreateUdfDir", dirEx);
                }

                CoreWebView2EnvironmentOptions options = softwareRender
                    ? new CoreWebView2EnvironmentOptions("--disable-gpu --disable-gpu-compositing")
                    : null;

                CoreWebView2Environment.CreateAsync(null, udf, options).ContinueWith(delegate (System.Threading.Tasks.Task<CoreWebView2Environment> t)
                {
                    if (t.IsFaulted || t.Result == null)
                    {
                        Exception ex = t.Exception != null ? t.Exception.GetBaseException() : new Exception("CoreWebView2Environment returned null");
                        LogShellError("CreateAsync(sw=" + softwareRender + ",tempUdf=" + useTempUdf + ")", ex);
                        try
                        {
                            this.BeginInvoke((MethodInvoker)delegate
                            {
                                if (!useTempUdf && !_udfFallbackTried && !(ex is WebView2RuntimeNotFoundException))
                                {
                                    _udfFallbackTried = true;
                                    InitWebView(softwareRender, true);
                                }
                                else
                                {
                                    ShowWebViewFatalError(ex);
                                }
                            });
                        }
                        catch { }
                        return;
                    }

                    _env = t.Result;

                    try
                    {
                        this.BeginInvoke((MethodInvoker)delegate
                        {
                            try
                            {
                                _webView.EnsureCoreWebView2Async(_env).ContinueWith(delegate (System.Threading.Tasks.Task t2)
                                {
                                    if (t2.IsFaulted)
                                    {
                                        Exception ex2 = t2.Exception != null ? t2.Exception.GetBaseException() : new Exception("EnsureCoreWebView2Async failed");
                                        LogShellError("EnsureCoreWebView2Async", ex2);
                                        try
                                        {
                                            this.BeginInvoke((MethodInvoker)delegate
                                            {
                                                if (!useTempUdf && !_udfFallbackTried)
                                                {
                                                    _udfFallbackTried = true;
                                                    RecreateWebViewControl();
                                                    InitWebView(softwareRender, true);
                                                }
                                                else
                                                {
                                                    ShowWebViewFatalError(ex2);
                                                }
                                            });
                                        }
                                        catch { }
                                        return;
                                    }
                                    try
                                    {
                                        this.BeginInvoke((MethodInvoker)delegate
                                        {
                                            OnWebViewCoreReady();
                                        });
                                    }
                                    catch (Exception uiEx)
                                    {
                                        LogShellError("BeginInvoke OnWebViewCoreReady", uiEx);
                                    }
                                });
                            }
                            catch (Exception ensureEx)
                            {
                                LogShellError("EnsureCoreWebView2Async invoke", ensureEx);
                                ShowWebViewFatalError(ensureEx);
                            }
                        });
                    }
                    catch (Exception invEx)
                    {
                        LogShellError("BeginInvoke EnsureCoreWebView2Async", invEx);
                    }
                });
            }
            catch (Exception ex)
            {
                LogShellError("InitWebView", ex);
                ShowWebViewFatalError(ex);
            }
        }

        private void OnWebViewCoreReady()
        {
            try
            {
                CoreWebView2 core = _webView.CoreWebView2;
                if (core == null)
                {
                    LogShellError("OnWebViewCoreReady", new Exception("CoreWebView2 is null"));
                    return;
                }

                core.Settings.IsStatusBarEnabled = false;
                core.Settings.AreDefaultContextMenusEnabled = true;
                core.Settings.AreDevToolsEnabled = true;
                core.Settings.IsZoomControlEnabled = true;

                core.NewWindowRequested += OnNewWindowRequested;
                core.DownloadStarting += OnExportStarting;
                core.WebMessageReceived += OnWebMessageReceived;
                core.NavigationCompleted += OnNavigationCompleted;
                core.ProcessFailed += OnProcessFailed;

                _webViewReady = true;
                _navRetryCount = 0;

                core.Navigate(string.Format("http://127.0.0.1:{0}/", _port));
            }
            catch (Exception ex)
            {
                LogShellError("OnWebViewCoreReady", ex);
                ShowWebViewFatalError(ex);
            }
        }

        private void OnProcessFailed(object sender, CoreWebView2ProcessFailedEventArgs e)
        {
            LogShellError("ProcessFailed", new Exception("Kind=" + e.ProcessFailedKind + ", Reason=" + e.Reason));
            try
            {
                if (e.ProcessFailedKind == CoreWebView2ProcessFailedKind.GpuProcessExited
                    || e.ProcessFailedKind == CoreWebView2ProcessFailedKind.BrowserProcessExited
                    || e.ProcessFailedKind == CoreWebView2ProcessFailedKind.RenderProcessExited)
                {
                    if (!_gpuFallbackTried)
                    {
                        _gpuFallbackTried = true;
                        this.BeginInvoke((MethodInvoker)delegate
                        {
                            RecreateWebViewControl();
                            InitWebView(true, _udfFallbackTried);
                        });
                    }
                    else if (_webView != null && _webView.CoreWebView2 != null)
                    {
                        this.BeginInvoke((MethodInvoker)delegate
                        {
                            try { _webView.CoreWebView2.Reload(); } catch { }
                        });
                    }
                }
            }
            catch (Exception ex)
            {
                LogShellError("OnProcessFailed recovery", ex);
            }
        }

        private void OnNewWindowRequested(object sender, CoreWebView2NewWindowRequestedEventArgs e)
        {
            try
            {
                string uri = e.Uri;
                if (string.IsNullOrEmpty(uri))
                {
                    e.Handled = true;
                    return;
                }

                Uri u;
                if (!Uri.TryCreate(uri, UriKind.Absolute, out u))
                {
                    e.Handled = true;
                    return;
                }

                bool internalHost = false;
                string host = u.Host == null ? "" : u.Host.ToLowerInvariant();
                if (host == "127.0.0.1" || host == "localhost" || host == "::1")
                {
                    internalHost = true;
                }

                if (!internalHost && (u.Scheme == "http" || u.Scheme == "https"))
                {
                    try
                    {
                        Process.Start(new ProcessStartInfo(uri) { UseShellExecute = true });
                    }
                    catch
                    {
                        try
                        {
                            Process.Start(uri);
                        }
                        catch
                        {
                        }
                    }
                    e.Handled = true;
                }
            }
            catch
            {
                try
                {
                    e.Handled = true;
                }
                catch
                {
                }
            }
        }

        private void OnNavigationCompleted(object sender, CoreWebView2NavigationCompletedEventArgs e)
        {
            ApplyPaddingForState();
            if (!e.IsSuccess && e.WebErrorStatus != CoreWebView2WebErrorStatus.OperationCanceled)
            {
                LogShellError("NavigationCompleted", new Exception("WebErrorStatus=" + e.WebErrorStatus + ", retry=" + _navRetryCount));
                if (_navRetryCount < 3)
                {
                    _navRetryCount++;
                    System.Windows.Forms.Timer retryTimer = new System.Windows.Forms.Timer();
                    retryTimer.Interval = 600;
                    retryTimer.Tick += delegate
                    {
                        retryTimer.Stop();
                        retryTimer.Dispose();
                        try
                        {
                            if (_webView != null && _webView.CoreWebView2 != null)
                            {
                                _webView.CoreWebView2.Navigate(string.Format("http://127.0.0.1:{0}/", _port));
                            }
                        }
                        catch { }
                    };
                    retryTimer.Start();
                    return;
                }
                try
                {
                    if (_webView != null && _webView.CoreWebView2 != null)
                    {
                        string url = string.Format("http://127.0.0.1:{0}/", _port);
                        string html = "<!doctype html><html><head><meta charset='utf-8'><style>body{margin:0;height:100vh;display:flex;align-items:center;justify-content:center;background:#141414;color:#efefef;font:14px/1.6 system-ui,sans-serif}.box{max-width:420px;padding:24px;border:1px solid #333;border-radius:12px;background:#1c1c1c}button{margin-top:14px;padding:8px 16px;border:0;border-radius:8px;background:#efaa75;color:#141414;font-weight:600;cursor:pointer}</style></head><body><div class='box'><h3 style='margin:0 0 8px'>页面加载失败</h3><div>本地服务连接异常（" + e.WebErrorStatus + "）。请确认防火墙未拦截本地回环端口。</div><button onclick=\"location.href='" + url + "'\">重新加载</button></div></body></html>";
                        _webView.CoreWebView2.NavigateToString(html);
                    }
                }
                catch { }
                return;
            }
            _navRetryCount = 0;
            SendState();
        }

        // Only completed, local viewer exports can be revealed. The web page
        // receives a token and cannot supply file names or shell arguments.
        private readonly Dictionary<string,string> _exports = new Dictionary<string,string>();
        private readonly Queue<string> _exportOrder = new Queue<string>();
        private void OnExportStarting(object sender, CoreWebView2DownloadStartingEventArgs e)
        {
            CoreWebView2DownloadOperation op = e.DownloadOperation;
            string source = op.Uri ?? "";
            if (!source.StartsWith("blob:http://127.0.0.1:" + _port + "/", StringComparison.OrdinalIgnoreCase)) return;
            EventHandler<object> changed = null;
            changed = delegate(object unused, object args) {
                if (op.State == CoreWebView2DownloadState.InProgress) return;
                op.StateChanged -= changed;
                string token = "", saved = "";
                try {
                    string path = op.ResultFilePath;
                    if (op.State == CoreWebView2DownloadState.Completed && File.Exists(path)
                        && Regex.IsMatch(path, @"^[A-Za-z]:\\[^\x00-\x1f""]+\.(png|jpg|jpeg|gif|mp4|webm|mov)$", RegexOptions.IgnoreCase)) {
                        saved = Path.GetFullPath(path);
                        token = Guid.NewGuid().ToString("N");
                        _exports[token] = saved;
                        _exportOrder.Enqueue(token);
                        if (_exportOrder.Count > 20) _exports.Remove(_exportOrder.Dequeue());
                    }
                } catch (IOException) {}
                PostJson("{\"event\":\"mediaSaved\",\"url\":\""+JsonEscape(source)+"\",\"id\":\""+token+"\",\"path\":\""+JsonEscape(saved)+"\"}");
            };
            op.StateChanged += changed;
            changed(null,null);
        }

        private void OnWebMessageReceived(object sender, CoreWebView2WebMessageReceivedEventArgs e)
        {
            string raw = null;
            try
            {
                raw = e.TryGetWebMessageAsString();
            }
            catch
            {
                try
                {
                    raw = e.WebMessageAsJson;
                }
                catch
                {
                }
            }

            if (raw == null)
            {
                return;
            }

            string cmd = ParseCommand(raw);
            if (cmd == null)
            {
                return;
            }

            cmd = cmd.Trim().ToLowerInvariant();

            try
            {
                if (cmd == "revealexport")
                {
                    var local = "http://127.0.0.1:" + _port + "/";
                    if (!e.Source.StartsWith(local, StringComparison.OrdinalIgnoreCase)) return;
                    string saved;
                    if (!_exports.TryGetValue(ParseStringField(raw, "id") ?? "", out saved)) return;
                    bool ok = File.Exists(saved);
                    if (ok) {
                        try {
                            Process.Start(new ProcessStartInfo(Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.Windows), "explorer.exe"),
                                "/select,\"" + saved + "\"") { UseShellExecute = false });
                        } catch { ok = false; }
                    }
                    PostJson("{\"reqId\":\""+JsonEscape(ParseStringField(raw,"reqId") ?? "")+"\",\"ok\":"+(ok?"true":"false")+"}");
                }
                else if (cmd == "drag")
                {
                    if (_displayMode != MODE_FULLSCREEN)
                    {
                        ReleaseCapture();
                        SendMessage(this.Handle, 0x0112, (IntPtr)0xF012, IntPtr.Zero);
                    }
                }
                else if (cmd == "minimize")
                {
                    WindowState = FormWindowState.Minimized;
                }
                else if (cmd == "maximize")
                {
                    if (_displayMode == MODE_FULLSCREEN)
                    {
                        SwitchToWindowedBorderless(false);
                    }
                    else
                    {
                        if (WindowState == FormWindowState.Maximized)
                        {
                            WindowState = FormWindowState.Normal;
                        }
                        else
                        {
                            WindowState = FormWindowState.Maximized;
                        }
                    }
                    ApplyDwmBorderlessAttributes();
                    ApplyPaddingForState();
                    SendState();
                }
                else if (cmd == "maximizetoggle")
                {
                    if (_displayMode == MODE_FULLSCREEN)
                    {
                        SwitchToWindowedBorderless(false);
                    }
                    else
                    {
                        if (WindowState == FormWindowState.Maximized)
                        {
                            WindowState = FormWindowState.Normal;
                        }
                        else
                        {
                            WindowState = FormWindowState.Maximized;
                        }
                    }
                    ApplyDwmBorderlessAttributes();
                    ApplyPaddingForState();
                    SendState();
                }
                else if (cmd == "close")
                {
                    Close();
                }
                else if (cmd == "lan")
                {
                    ShowLanInfo();
                }
                else if (cmd == "getstate")
                {
                    SendState();
                }
                else if (cmd == "state")
                {
                    SendState();
                }
                else if (cmd == "setdisplaymode")
                {
                    string mode = ParseStringField(raw, "mode");
                    if (mode != null)
                    {
                        SetDisplayMode(mode.Trim().ToLowerInvariant());
                    }
                }
                else if (cmd == "setalwaysontop")
                {
                    bool value;
                    if (TryParseBoolField(raw, "value", out value))
                    {
                        SetAlwaysOnTop(value);
                    }
                }
                else if (cmd == "setwindowsize")
                {
                    int w;
                    int h;
                    if (TryParseIntField(raw, "width", out w) && TryParseIntField(raw, "height", out h))
                    {
                        SetWindowSize(w, h);
                    }
                }
                else if (cmd == "pickfolder")
                {
                    HandlePickFolder(raw);
                }
                else if (cmd == "mountuserfolder")
                {
                    HandleMountUserFolder(raw);
                }
            }
            catch
            {
            }
        }

        private string ParseCommand(string raw)
        {
            string s = raw.Trim();
            if (s.Length == 0)
            {
                return null;
            }

            if (s.StartsWith("{"))
            {
                Match m = Regex.Match(s, "\"cmd\"\\s*:\\s*\"([^\"]*)\"");
                if (m.Success)
                {
                    return m.Groups[1].Value;
                }
                m = Regex.Match(s, "\"action\"\\s*:\\s*\"([^\"]*)\"");
                if (m.Success)
                {
                    return m.Groups[1].Value;
                }
                m = Regex.Match(s, "\"type\"\\s*:\\s*\"([^\"]*)\"");
                if (m.Success)
                {
                    return m.Groups[1].Value;
                }
                return null;
            }

            if (s.StartsWith("\""))
            {
                string t = s.Trim('"');
                return t;
            }

            return s;
        }

        private static string ParseStringField(string raw, string field)
        {
            if (raw == null)
            {
                return null;
            }

            string pattern = "\"" + Regex.Escape(field) + "\"\\s*:\\s*\"([^\"]*)\"";
            Match m = Regex.Match(raw, pattern);
            if (m.Success)
            {
                return m.Groups[1].Value;
            }

            return null;
        }

        private static bool TryParseIntField(string raw, string field, out int value)
        {
            value = 0;
            if (raw == null)
            {
                return false;
            }

            string pattern = "\"" + Regex.Escape(field) + "\"\\s*:\\s*(-?\\d+)";
            Match m = Regex.Match(raw, pattern);
            if (!m.Success)
            {
                return false;
            }

            return int.TryParse(m.Groups[1].Value, out value);
        }

        private static bool TryParseBoolField(string raw, string field, out bool value)
        {
            value = false;
            if (raw == null)
            {
                return false;
            }

            string pattern = "\"" + Regex.Escape(field) + "\"\\s*:\\s*(true|false|1|0)";
            Match m = Regex.Match(raw, pattern, RegexOptions.IgnoreCase);
            if (!m.Success)
            {
                return false;
            }

            string v = m.Groups[1].Value.ToLowerInvariant();
            value = (v == "true" || v == "1");
            return true;
        }

        private void SetDisplayMode(string mode)
        {
            if (string.IsNullOrEmpty(mode))
            {
                return;
            }

            if (mode == _displayMode)
            {
                SendState();
                return;
            }

            if (mode == MODE_FULLSCREEN)
            {
                EnterFullscreen();
                if (_windowReadyForSave) SaveWindowState();
                return;
            }

            if (mode == MODE_WINDOWED_BORDERLESS)
            {
                SwitchToWindowedBorderless(true);
                if (_windowReadyForSave) SaveWindowState();
                return;
            }

            if (mode == MODE_WINDOWED_NATIVE)
            {
                SwitchToWindowedNative();
                if (_windowReadyForSave) SaveWindowState();
                return;
            }
        }

        private void EnterFullscreen()
        {
            if (_displayMode == MODE_FULLSCREEN)
            {
                SendState();
                return;
            }

            try
            {
                _savedPreFullscreenState = WindowState;
                _savedNormalBounds = Bounds;
            }
            catch
            {
                _savedNormalBounds = Rectangle.Empty;
            }

            try
            {
                WindowState = FormWindowState.Normal;
                FormBorderStyle = FormBorderStyle.None;
                Padding = Padding.Empty;

                Screen scr = Screen.FromControl(this);
                if (scr != null)
                {
                    Bounds = scr.Bounds;
                }

                _displayMode = MODE_FULLSCREEN;
            }
            catch
            {
            }

            SendState();
        }

        private void SwitchToWindowedBorderless(bool restoreBounds)
        {
            bool wasFullscreen = (_displayMode == MODE_FULLSCREEN);

            try
            {
                _displayMode = MODE_WINDOWED_BORDERLESS;
                FormBorderStyle = FormBorderStyle.None;

                Rectangle target = _savedNormalBounds;
                if (restoreBounds && !target.IsEmpty)
                {
                    WindowState = FormWindowState.Normal;
                    Bounds = target;
                }
                else if (wasFullscreen && _savedPreFullscreenState == FormWindowState.Maximized)
                {
                    WindowState = FormWindowState.Maximized;
                }

                ApplyPaddingForState();
                ApplyDwmEffectsForMode();
            }
            catch
            {
            }

            SendState();
        }

        private void SwitchToWindowedNative()
        {
            bool wasFullscreen = (_displayMode == MODE_FULLSCREEN);

            try
            {
                _displayMode = MODE_WINDOWED_NATIVE;
                FormBorderStyle = FormBorderStyle.Sizable;
                Padding = Padding.Empty;

                Rectangle target = _savedNormalBounds;
                if (!target.IsEmpty)
                {
                    WindowState = FormWindowState.Normal;
                    Bounds = target;
                }
                else if (wasFullscreen && _savedPreFullscreenState == FormWindowState.Maximized)
                {
                    WindowState = FormWindowState.Maximized;
                }

                if (this.Handle != IntPtr.Zero)
                {
                    ApplyNativeDarkTitleBar();
                }
            }
            catch
            {
            }

            SendState();
        }

        private void ApplyNativeDarkTitleBar()
        {
            try
            {
                int dark = 1;
                int hr = DwmSetWindowAttribute(this.Handle, DWMWA_USE_IMMERSIVE_DARK_MODE, ref dark, sizeof(int));
                if (hr != 0)
                {
                    hr = DwmSetWindowAttribute(this.Handle, DWMWA_USE_IMMERSIVE_DARK_MODE_FALLBACK, ref dark, sizeof(int));
                }
            }
            catch
            {
            }
        }

        private void ApplyDwmEffectsForMode()
        {
            if (this.Handle == IntPtr.Zero)
            {
                return;
            }

            if (_displayMode == MODE_WINDOWED_BORDERLESS)
            {
                try
                {
                    MARGINS m = new MARGINS();
                    m.cxLeftWidth = 1;
                    m.cxRightWidth = 1;
                    m.cyTopHeight = 1;
                    m.cyBottomHeight = 1;
                    DwmExtendFrameIntoClientArea(this.Handle, ref m);
                }
                catch
                {
                }

                try
                {
                    int pref = DWMWCP_ROUND;
                    DwmSetWindowAttribute(this.Handle, DWMWA_WINDOW_CORNER_PREFERENCE, ref pref, sizeof(int));
                }
                catch
                {
                }
            }
        }

        private void SetAlwaysOnTop(bool value)
        {
            try
            {
                _alwaysOnTop = value;
                this.TopMost = value;
            }
            catch
            {
            }

            SendState();
        }

        private void SetWindowSize(int width, int height)
        {
            try
            {
                if (_displayMode == MODE_FULLSCREEN)
                {
                    SwitchToWindowedBorderless(false);
                }

                if (WindowState == FormWindowState.Maximized)
                {
                    WindowState = FormWindowState.Normal;
                }

                int minW = MinimumSize.Width > 0 ? MinimumSize.Width : 400;
                int minH = MinimumSize.Height > 0 ? MinimumSize.Height : 300;

                Screen scr = Screen.FromControl(this);
                Rectangle work = (scr != null) ? scr.WorkingArea : Screen.PrimaryScreen.WorkingArea;

                int maxW = work.Width > 0 ? work.Width : 1920;
                int maxH = work.Height > 0 ? work.Height : 1080;

                int w = width;
                int h = height;

                if (w < minW) w = minW;
                if (h < minH) h = minH;
                if (w > maxW) w = maxW;
                if (h > maxH) h = maxH;

                Size target = new Size(w, h);

                int x = work.Left + (work.Width - w) / 2;
                int y = work.Top + (work.Height - h) / 2;
                if (x < work.Left) x = work.Left;
                if (y < work.Top) y = work.Top;

                Bounds = new Rectangle(x, y, w, h);

                ApplyPaddingForState();
            }
            catch
            {
            }

            SendState();
        }

        private void ToggleFullscreen()
        {
            if (_displayMode == MODE_FULLSCREEN)
            {
                SwitchToWindowedBorderless(true);
            }
            else
            {
                EnterFullscreen();
            }
        }

        protected override bool ProcessCmdKey(ref Message msg, Keys keyData)
        {
            try
            {
                if (keyData == Keys.F11)
                {
                    ToggleFullscreen();
                    return true;
                }

                if (keyData == (Keys.Alt | Keys.Enter))
                {
                    ToggleFullscreen();
                    return true;
                }
            }
            catch
            {
            }

            return base.ProcessCmdKey(ref msg, keyData);
        }

        private void ShowLanInfo()
        {
            List<string> addrs = Program.GetLanAddresses();
            StringBuilder sb = new StringBuilder();
            sb.AppendLine("局域网访问地址（需在同一网络下）：");
            sb.AppendLine();

            if (addrs == null || addrs.Count == 0)
            {
                sb.AppendLine("未检测到可用的 IPv4 地址。");
            }
            else
            {
                for (int i = 0; i < addrs.Count; i++)
                {
                    sb.AppendLine(string.Format("http://{0}:{1}/", addrs[i], _port));
                }
            }

            sb.AppendLine();
            sb.AppendLine("是否复制到剪贴板？");

            DialogResult r = MessageBox.Show(this, sb.ToString(), "ArtHub 局域网",
                MessageBoxButtons.YesNo, MessageBoxIcon.Information);

            if (r == DialogResult.Yes)
            {
                StringBuilder clip = new StringBuilder();
                if (addrs != null && addrs.Count > 0)
                {
                    for (int i = 0; i < addrs.Count; i++)
                    {
                        if (i > 0)
                        {
                            clip.Append(Environment.NewLine);
                        }
                        clip.Append(string.Format("http://{0}:{1}/", addrs[i], _port));
                    }
                }

                try
                {
                    Clipboard.SetText(clip.ToString());
                }
                catch
                {
                }
            }
        }

        private void SendState()
        {
            if (!_webViewReady)
            {
                return;
            }

            try
            {
                CoreWebView2 core = _webView.CoreWebView2;
                if (core == null)
                {
                    return;
                }

                bool max = (WindowState == FormWindowState.Maximized);
                int w = 0;
                int h = 0;
                try
                {
                    w = ClientSize.Width;
                    h = ClientSize.Height;
                }
                catch
                {
                }

                string json = string.Format(
                    "{{\"desktop\":true,\"maximized\":{0},\"displayMode\":\"{1}\",\"alwaysOnTop\":{2},\"width\":{3},\"height\":{4},\"lan\":{5},\"port\":{6}}}",
                    max ? "true" : "false",
                    _displayMode,
                    _alwaysOnTop ? "true" : "false",
                    w,
                    h,
                    _lan ? "true" : "false",
                    _port);

                core.PostWebMessageAsString(json);
            }
            catch
            {
            }
        }

        protected override void OnResize(EventArgs e)
        {
            base.OnResize(e);
            if (_windowReadyForSave && WindowState == FormWindowState.Normal && _displayMode != MODE_FULLSCREEN
                && Width >= MinimumSize.Width && Height >= MinimumSize.Height)
            {
                _savedNormalBounds = Bounds;
            }
            ApplyDwmBorderlessAttributes();
            ApplyPaddingForState();
            SendState();
        }

        protected override void OnSizeChanged(EventArgs e)
        {
            base.OnSizeChanged(e);
            ApplyDwmBorderlessAttributes();
            ApplyPaddingForState();
            SendState();
        }

        protected override void WndProc(ref Message m)
        {
            if (_displayMode == MODE_WINDOWED_NATIVE)
            {
                base.WndProc(ref m);
                return;
            }

            if (_displayMode == MODE_FULLSCREEN)
            {
                if (m.Msg == WM_NCHITTEST)
                {
                    m.Result = (IntPtr)HTCLIENT;
                    return;
                }

                base.WndProc(ref m);
                return;
            }

            if (m.Msg == WM_NCACTIVATE)
            {
                // 阻止失焦（点击桌面任务栏）时系统重绘旧版 1px 白色非客户区顶边
                m.Result = (IntPtr)1;
                return;
            }
            else if (m.Msg == WM_NCCALCSIZE)
            {
                if (m.WParam != IntPtr.Zero)
                {
                    if (WindowState == FormWindowState.Maximized)
                    {
                        int pad = GetSystemMetrics(SM_CXPADDEDBORDER);
                        int fx = GetSystemMetrics(SM_CXSIZEFRAME) + pad;
                        int fy = GetSystemMetrics(SM_CYSIZEFRAME) + pad;
                        NCCALCSIZE_PARAMS nc = (NCCALCSIZE_PARAMS)Marshal.PtrToStructure(m.LParam, typeof(NCCALCSIZE_PARAMS));
                        nc.rgrc0.left += fx;
                        nc.rgrc0.top += fy;
                        nc.rgrc0.right -= fx;
                        nc.rgrc0.bottom -= fy;
                        Marshal.StructureToPtr(nc, m.LParam, false);
                    }
                    m.Result = IntPtr.Zero;
                    return;
                }
            }
            else if (m.Msg == WM_GETMINMAXINFO)
            {
                if (MaximizeWorkArea(ref m))
                {
                    return;
                }
            }
            else if (m.Msg == WM_NCHITTEST)
            {
                if (WindowState == FormWindowState.Maximized)
                {
                    base.WndProc(ref m);
                    return;
                }

                int result = HitTestResize(m.LParam);
                if (result != 0)
                {
                    m.Result = (IntPtr)result;
                    return;
                }
            }

            base.WndProc(ref m);
        }

        private bool MaximizeWorkArea(ref Message m)
        {
            try
            {
                IntPtr hMon = MonitorFromWindow(this.Handle, 2);
                if (hMon == IntPtr.Zero)
                {
                    return false;
                }

                MONITORINFO mi = new MONITORINFO();
                mi.cbSize = Marshal.SizeOf(typeof(MONITORINFO));
                if (!GetMonitorInfo(hMon, ref mi))
                {
                    return false;
                }

                MINMAXINFO info = (MINMAXINFO)Marshal.PtrToStructure(m.LParam, typeof(MINMAXINFO));

                int workW = mi.rcWork.right - mi.rcWork.left;
                int workH = mi.rcWork.bottom - mi.rcWork.top;

                info.ptMaxPosition.x = mi.rcWork.left - mi.rcMonitor.left;
                info.ptMaxPosition.y = mi.rcWork.top - mi.rcMonitor.top;
                info.ptMaxSize.x = workW;
                info.ptMaxSize.y = workH;
                info.ptMaxTrackSize.x = workW;
                info.ptMaxTrackSize.y = workH;

                int minW = MinimumSize.Width > 0 ? MinimumSize.Width : 400;
                int minH = MinimumSize.Height > 0 ? MinimumSize.Height : 300;
                info.ptMinTrackSize.x = minW;
                info.ptMinTrackSize.y = minH;

                Marshal.StructureToPtr(info, m.LParam, false);
                m.Result = IntPtr.Zero;
                return true;
            }
            catch
            {
                return false;
            }
        }

        private int HitTestResize(IntPtr lParam)
        {
            try
            {
                long lp = lParam.ToInt64();
                int x = unchecked((short)(lp & 0xFFFF));
                int y = unchecked((short)((lp >> 16) & 0xFFFF));

                Point client = PointToClient(new Point(x, y));
                int edge = 8;

                int w = ClientSize.Width;
                int h = ClientSize.Height;

                bool left = client.X < edge;
                bool right = client.X > w - edge;
                bool top = client.Y < edge;
                bool bottom = client.Y > h - edge;

                if (left && top) return HTTOPLEFT;
                if (right && top) return HTTOPRIGHT;
                if (left && bottom) return HTBOTTOMLEFT;
                if (right && bottom) return HTBOTTOMRIGHT;
                if (left) return HTLEFT;
                if (right) return HTRIGHT;
                if (top) return HTTOP;
                if (bottom) return HTBOTTOM;
            }
            catch
            {
            }
            return 0;
        }

        private string JsonEscape(string s)
        {
            if (string.IsNullOrEmpty(s)) return "";
            StringBuilder sb = new StringBuilder(s.Length + 8);
            for (int i = 0; i < s.Length; i++)
            {
                char c = s[i];
                if (c == '\\') sb.Append("\\\\");
                else if (c == '"') sb.Append("\\\"");
                else if (c == '\r') sb.Append("\\r");
                else if (c == '\n') sb.Append("\\n");
                else if (c == '\t') sb.Append("\\t");
                else sb.Append(c);
            }
            return sb.ToString();
        }

        private void PostJson(string json)
        {
            try
            {
                if (_webView != null && _webView.CoreWebView2 != null)
                {
                    _webView.CoreWebView2.PostWebMessageAsString(json);
                }
            }
            catch
            {
            }
        }

        private int CountModelHints(string root, out bool hasAnimators, out bool hasModels, out bool hasInteraction)
        {
            hasAnimators = false;
            hasModels = false;
            hasInteraction = false;
            int hints = 0;
            int scanned = 0;
            try
            {
                Queue<string> q = new Queue<string>();
                q.Enqueue(root);
                while (q.Count > 0 && scanned < 3000)
                {
                    string dir = q.Dequeue();
                    string dirName = Path.GetFileName(dir);
                    if (string.Equals(dirName, "animators", StringComparison.OrdinalIgnoreCase)) hasAnimators = true;
                    if (string.Equals(dirName, "models", StringComparison.OrdinalIgnoreCase)) hasModels = true;
                    if (string.Equals(dirName, "interaction", StringComparison.OrdinalIgnoreCase)) hasInteraction = true;

                    string[] files = null;
                    try { files = Directory.GetFiles(dir); } catch { }
                    if (files != null)
                    {
                        for (int i = 0; i < files.Length && scanned < 3000; i++)
                        {
                            scanned++;
                            string lower = files[i].ToLowerInvariant();
                            if (lower.EndsWith(".skel") || lower.EndsWith(".atlas") || lower.EndsWith(".model3.json") || lower.EndsWith(".moc3"))
                            {
                                hints++;
                            }
                        }
                    }

                    string[] subs = null;
                    try { subs = Directory.GetDirectories(dir); } catch { }
                    if (subs != null)
                    {
                        for (int i = 0; i < subs.Length; i++) q.Enqueue(subs[i]);
                    }
                }
            }
            catch
            {
            }
            return hints;
        }

        private string DetectEngine(string folderPath, bool hasAnimators, bool hasModels, bool hasInteraction)
        {
            string lower = (folderPath ?? "").ToLowerInvariant();
            if (lower.Contains("azurlane") || (hasAnimators && hasModels)) return "azurlane";
            if (lower.Contains("fated")) return "bd2:fated";
            if (lower.Contains("crosscore") && (hasInteraction || lower.Contains("interaction"))) return "crosscore:interaction";
            if (lower.Contains("nikke") || lower.Contains("nikki")) return "nikki";
            if (lower.Contains("bd2")) return "bd2";
            if (lower.Contains("crosscore")) return "crosscore";
            if (lower.Contains("riichicity")) return "riichicity";
            if (lower.Contains("majsoul")) return "majsoul";
            return "local";
        }

        private void HandlePickFolder(string raw)
        {
            string reqId = ParseStringField(raw, "reqId") ?? "";
            string folderPath = null;
            bool canceled = false;
            try
            {
                using (FolderBrowserDialog dlg = new FolderBrowserDialog())
                {
                    dlg.Description = "选择包含 Spine 或 Live2D 资源的本地文件夹";
                    dlg.ShowNewFolderButton = false;
                    if (dlg.ShowDialog(this) == DialogResult.OK)
                    {
                        folderPath = dlg.SelectedPath;
                    }
                    else
                    {
                        canceled = true;
                    }
                }
            }
            catch
            {
                canceled = true;
            }

            if (canceled || string.IsNullOrEmpty(folderPath))
            {
                PostJson(string.Format("{{\"event\":\"folderPicked\",\"reqId\":\"{0}\",\"canceled\":true}}", JsonEscape(reqId)));
                return;
            }

            bool hasAnimators;
            bool hasModels;
            bool hasInteraction;
            int hints = CountModelHints(folderPath, out hasAnimators, out hasModels, out hasInteraction);
            string engine = DetectEngine(folderPath, hasAnimators, hasModels, hasInteraction);
            string name = "";
            try { name = new DirectoryInfo(folderPath).Name; } catch { }

            PostJson(string.Format(
                "{{\"event\":\"folderPicked\",\"reqId\":\"{0}\",\"canceled\":false,\"path\":\"{1}\",\"name\":\"{2}\",\"detectedEngine\":\"{3}\",\"modelHints\":{4}}}",
                JsonEscape(reqId), JsonEscape(folderPath), JsonEscape(name), JsonEscape(engine), hints));
        }

        private void HandleMountUserFolder(string raw)
        {
            string reqId = ParseStringField(raw, "reqId") ?? "";
            string id = ParseStringField(raw, "id") ?? "";
            string path = ParseStringField(raw, "path") ?? "";
            if (string.IsNullOrEmpty(path) || !Directory.Exists(path))
            {
                PostJson(string.Format("{{\"event\":\"userFolderMounted\",\"reqId\":\"{0}\",\"ok\":false,\"error\":\"目录不存在\"}}", JsonEscape(reqId)));
                return;
            }

            StringBuilder safeSb = new StringBuilder();
            for (int i = 0; i < id.Length; i++)
            {
                char c = id[i];
                if ((c >= 'a' && c <= 'z') || (c >= 'A' && c <= 'Z') || (c >= '0' && c <= '9') || c == '-')
                {
                    safeSb.Append(char.ToLowerInvariant(c));
                }
            }
            string safeId = safeSb.Length > 0 ? safeSb.ToString() : "lib";
            string hostName = string.Format("userlib-{0}.arthub.local", safeId);
            string baseUrl = "https://" + hostName;

            try
            {
                CoreWebView2 core = _webView == null ? null : _webView.CoreWebView2;
                if (core == null)
                {
                    PostJson(string.Format("{{\"event\":\"userFolderMounted\",\"reqId\":\"{0}\",\"ok\":false,\"error\":\"WebView2 未就绪\"}}", JsonEscape(reqId)));
                    return;
                }
                core.SetVirtualHostNameToFolderMapping(hostName, path, CoreWebView2HostResourceAccessKind.Allow);
            }
            catch (Exception ex)
            {
                PostJson(string.Format("{{\"event\":\"userFolderMounted\",\"reqId\":\"{0}\",\"ok\":false,\"error\":\"{1}\"}}", JsonEscape(reqId), JsonEscape(ex.Message)));
                return;
            }

            List<string> rels = new List<string>();
            try
            {
                string root = Path.GetFullPath(path).TrimEnd('\\', '/');
                Queue<string> queue = new Queue<string>();
                queue.Enqueue(root);
                while (queue.Count > 0 && rels.Count < 2500)
                {
                    string cur = queue.Dequeue();
                    string[] files = null;
                    try { files = Directory.GetFiles(cur); } catch { }
                    if (files != null)
                    {
                        for (int i = 0; i < files.Length && rels.Count < 2500; i++)
                        {
                            string f = files[i];
                            string ext = Path.GetExtension(f);
                            if (string.Equals(ext, ".exe", StringComparison.OrdinalIgnoreCase)
                                || string.Equals(ext, ".mp4", StringComparison.OrdinalIgnoreCase)
                                || string.Equals(ext, ".mkv", StringComparison.OrdinalIgnoreCase)
                                || string.Equals(ext, ".avi", StringComparison.OrdinalIgnoreCase))
                            {
                                continue;
                            }
                            string rel = f.Length > root.Length ? f.Substring(root.Length).TrimStart('\\', '/') : Path.GetFileName(f);
                            rel = rel.Replace('\\', '/');
                            if (!string.IsNullOrEmpty(rel)) rels.Add(rel);
                        }
                    }
                    string[] subs = null;
                    try { subs = Directory.GetDirectories(cur); } catch { }
                    if (subs != null)
                    {
                        for (int i = 0; i < subs.Length; i++) queue.Enqueue(subs[i]);
                    }
                }
            }
            catch
            {
            }

            StringBuilder arr = new StringBuilder();
            arr.Append("[");
            for (int i = 0; i < rels.Count; i++)
            {
                if (i > 0) arr.Append(",");
                arr.Append("\"").Append(JsonEscape(rels[i])).Append("\"");
            }
            arr.Append("]");

            PostJson(string.Format(
                "{{\"event\":\"userFolderMounted\",\"reqId\":\"{0}\",\"ok\":true,\"host\":\"{1}\",\"files\":{2}}}",
                JsonEscape(reqId), JsonEscape(baseUrl), arr.ToString()));
        }

        protected override void OnFormClosing(FormClosingEventArgs e)
        {
            SaveWindowState();
            base.OnFormClosing(e);

            try
            {
                if (_webView != null && _webView.CoreWebView2 != null)
                {
                    _webView.CoreWebView2.NewWindowRequested -= OnNewWindowRequested;
                    _webView.CoreWebView2.DownloadStarting -= OnExportStarting;
                    _webView.CoreWebView2.WebMessageReceived -= OnWebMessageReceived;
                    _webView.CoreWebView2.NavigationCompleted -= OnNavigationCompleted;
                }
            }
            catch
            {
            }
        }

        protected override void Dispose(bool disposing)
        {
            if (disposing)
            {
                try
                {
                    if (_webView != null)
                    {
                        _webView.Dispose();
                        _webView = null;
                    }
                }
                catch
                {
                }
            }
            base.Dispose(disposing);
        }
    }
}
