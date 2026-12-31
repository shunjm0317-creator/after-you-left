using System;
using System.Diagnostics;
using System.Drawing;
using System.Drawing.Drawing2D;
using System.Drawing.Imaging;
using System.IO;
using System.Runtime.InteropServices;
using System.Text;
using System.Text.RegularExpressions;
using System.Threading;
using System.Windows.Forms;

namespace AylWinWatch
{
    static class Program
    {
        [DllImport("user32.dll")]
        static extern bool SetProcessDPIAware();

        [DllImport("user32.dll")]
        static extern IntPtr GetForegroundWindow();

        [DllImport("user32.dll", CharSet = CharSet.Unicode)]
        static extern int GetWindowTextW(IntPtr hWnd, StringBuilder lpString, int nMaxCount);

        [DllImport("user32.dll")]
        static extern uint GetWindowThreadProcessId(IntPtr hWnd, out uint lpdwProcessId);

        [DllImport("user32.dll")]
        static extern bool GetWindowRect(IntPtr hWnd, out RECT lpRect);

        [DllImport("user32.dll")]
        static extern IntPtr MonitorFromWindow(IntPtr hwnd, uint dwFlags);

        [DllImport("user32.dll", CharSet = CharSet.Unicode)]
        static extern bool GetMonitorInfoW(IntPtr hMonitor, ref MONITORINFO lpmi);

        [DllImport("user32.dll")]
        static extern bool GetLastInputInfo(ref LASTINPUTINFO plii);

        [DllImport("user32.dll", SetLastError = true)]
        static extern IntPtr OpenInputDesktop(uint dwFlags, bool fInherit, uint dwDesiredAccess);

        [DllImport("user32.dll", SetLastError = true)]
        static extern bool CloseDesktop(IntPtr hDesktop);

        const uint MONITOR_DEFAULTTONEAREST = 2;
        const uint DESKTOP_SWITCHDESKTOP = 0x0100;

        [StructLayout(LayoutKind.Sequential)]
        struct RECT
        {
            public int Left;
            public int Top;
            public int Right;
            public int Bottom;
        }

        [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
        struct MONITORINFO
        {
            public int cbSize;
            public RECT rcMonitor;
            public RECT rcWork;
            public uint dwFlags;
        }

        [StructLayout(LayoutKind.Sequential)]
        struct LASTINPUTINFO
        {
            public uint cbSize;
            public uint dwTime;
        }

        static readonly object StdoutLock = new object();

        // 注意：故意移除 "lockapp"，锁屏进程必须显式识别并上报 isLocked=true（修复旧版漏报 Bug）
        static readonly string[] ShellProcesses = new string[]
        {
            "explorer",
            "searchhost",
            "shellexperiencehost",
            "startmenuexperiencehost"
        };

        static bool IsShellProcess(string name)
        {
            if (string.IsNullOrEmpty(name)) return true;
            string low = name.ToLowerInvariant();
            for (int i = 0; i < ShellProcesses.Length; i++)
            {
                if (low == ShellProcesses[i]) return true;
            }
            return false;
        }

        static bool IsLockProcess(string name)
        {
            if (string.IsNullOrEmpty(name)) return false;
            string low = name.ToLowerInvariant();
            return low == "lockapp" || low == "logonui" || low.EndsWith(".scr");
        }

        static bool IsDesktopLockedByHandle()
        {
            IntPtr hDesktop = IntPtr.Zero;
            try
            {
                hDesktop = OpenInputDesktop(0, false, DESKTOP_SWITCHDESKTOP);
                if (hDesktop == IntPtr.Zero) return true;
                return false;
            }
            catch
            {
                return false;
            }
            finally
            {
                if (hDesktop != IntPtr.Zero)
                {
                    try { CloseDesktop(hDesktop); } catch { }
                }
            }
        }

        static uint GetIdleSeconds()
        {
            try
            {
                LASTINPUTINFO lii = new LASTINPUTINFO();
                lii.cbSize = (uint)Marshal.SizeOf(typeof(LASTINPUTINFO));
                if (!GetLastInputInfo(ref lii)) return 0;
                uint tick = unchecked((uint)Environment.TickCount);
                uint diffMs = unchecked(tick - lii.dwTime);
                return diffMs / 1000u;
            }
            catch
            {
                return 0;
            }
        }

        static long UnixTimeMs()
        {
            return (long)(DateTime.UtcNow - new DateTime(1970, 1, 1, 0, 0, 0, DateTimeKind.Utc)).TotalMilliseconds;
        }

        static string EscapeJson(string s)
        {
            if (string.IsNullOrEmpty(s)) return "";
            var sb = new StringBuilder(s.Length + 8);
            foreach (char c in s)
            {
                switch (c)
                {
                    case '\\': sb.Append("\\\\"); break;
                    case '"': sb.Append("\\\""); break;
                    case '\b': sb.Append("\\b"); break;
                    case '\f': sb.Append("\\f"); break;
                    case '\n': sb.Append("\\n"); break;
                    case '\r': sb.Append("\\r"); break;
                    case '\t': sb.Append("\\t"); break;
                    default:
                        if (c < 32)
                            sb.AppendFormat("\\u{0:x4}", (int)c);
                        else
                            sb.Append(c);
                        break;
                }
            }
            return sb.ToString();
        }

        static void WriteLineSafe(string line)
        {
            lock (StdoutLock)
            {
                Console.Out.WriteLine(line);
                Console.Out.Flush();
            }
        }

        static void StartParentWatcher(int parentPid)
        {
            var t = new Thread(() =>
            {
                try
                {
                    var parent = Process.GetProcessById(parentPid);
                    parent.WaitForExit();
                }
                catch
                {
                    // Parent already exited or inaccessible
                }
                Environment.Exit(0);
            });
            t.IsBackground = true;
            t.Start();
        }

        static bool IsFullscreen(IntPtr hwnd)
        {
            RECT wr;
            if (!GetWindowRect(hwnd, out wr)) return false;
            IntPtr mon = MonitorFromWindow(hwnd, MONITOR_DEFAULTTONEAREST);
            if (mon == IntPtr.Zero) return false;
            MONITORINFO mi = new MONITORINFO();
            mi.cbSize = Marshal.SizeOf(typeof(MONITORINFO));
            if (!GetMonitorInfoW(mon, ref mi)) return false;
            RECT mr = mi.rcMonitor;
            return wr.Left <= mr.Left + 2
                && wr.Top <= mr.Top + 2
                && wr.Right >= mr.Right - 2
                && wr.Bottom >= mr.Bottom - 2;
        }

        static Rectangle ResolveForegroundMonitorBounds()
        {
            try
            {
                IntPtr hwnd = GetForegroundWindow();
                if (hwnd != IntPtr.Zero)
                {
                    IntPtr mon = MonitorFromWindow(hwnd, MONITOR_DEFAULTTONEAREST);
                    if (mon != IntPtr.Zero)
                    {
                        MONITORINFO mi = new MONITORINFO();
                        mi.cbSize = Marshal.SizeOf(typeof(MONITORINFO));
                        if (GetMonitorInfoW(mon, ref mi))
                        {
                            int w = mi.rcMonitor.Right - mi.rcMonitor.Left;
                            int h = mi.rcMonitor.Bottom - mi.rcMonitor.Top;
                            if (w > 100 && h > 100)
                            {
                                return new Rectangle(mi.rcMonitor.Left, mi.rcMonitor.Top, w, h);
                            }
                        }
                    }
                }
            }
            catch { }
            return Screen.PrimaryScreen != null ? Screen.PrimaryScreen.Bounds : new Rectangle(0, 0, 1920, 1080);
        }

        static ImageCodecInfo FindJpegEncoder()
        {
            ImageCodecInfo[] codecs = ImageCodecInfo.GetImageEncoders();
            for (int i = 0; i < codecs.Length; i++)
            {
                if (codecs[i].FormatID == ImageFormat.Jpeg.Guid) return codecs[i];
            }
            return null;
        }

        static bool SampleIsBlackFrame(Bitmap bmp)
        {
            int w = bmp.Width;
            int h = bmp.Height;
            if (w < 8 || h < 8) return true;
            int brightCount = 0;
            for (int gy = 0; gy < 8; gy++)
            {
                int py = Math.Min(h - 1, (gy * h) / 8 + h / 16);
                for (int gx = 0; gx < 8; gx++)
                {
                    int px = Math.Min(w - 1, (gx * w) / 8 + w / 16);
                    Color c = bmp.GetPixel(px, py);
                    int lum = (c.R * 299 + c.G * 587 + c.B * 114) / 1000;
                    if (lum >= 8) brightCount++;
                }
            }
            return brightCount == 0;
        }

        static string ExtractJsonString(string json, string key)
        {
            var m = Regex.Match(json, "\"" + Regex.Escape(key) + "\"\\s*:\\s*\"((?:\\\\.|[^\"\\\\])*)\"");
            if (!m.Success) return "";
            return Regex.Unescape(m.Groups[1].Value);
        }

        static int ExtractJsonInt(string json, string key, int fallback)
        {
            var m = Regex.Match(json, "\"" + Regex.Escape(key) + "\"\\s*:\\s*(-?\\d+)");
            int v;
            if (m.Success && int.TryParse(m.Groups[1].Value, out v)) return v;
            return fallback;
        }

        static void HandleCaptureCommand(string line)
        {
            string reqId = ExtractJsonString(line, "reqId");
            string outPath = ExtractJsonString(line, "outPath");
            int maxWidth = Math.Max(320, Math.Min(2560, ExtractJsonInt(line, "maxWidth", 1280)));
            int quality = Math.Max(40, Math.Min(95, ExtractJsonInt(line, "quality", 80)));

            if (string.IsNullOrEmpty(outPath))
            {
                WriteLineSafe("{\"type\":\"capture_result\",\"reqId\":\"" + EscapeJson(reqId) + "\",\"ok\":false,\"error\":\"missing_out_path\"}");
                return;
            }
            if (IsDesktopLockedByHandle())
            {
                WriteLineSafe("{\"type\":\"capture_result\",\"reqId\":\"" + EscapeJson(reqId) + "\",\"ok\":false,\"error\":\"desktop_locked\"}");
                return;
            }

            try
            {
                string dir = Path.GetDirectoryName(outPath);
                if (!string.IsNullOrEmpty(dir) && !Directory.Exists(dir))
                {
                    Directory.CreateDirectory(dir);
                }

                Rectangle bounds = ResolveForegroundMonitorBounds();
                using (Bitmap raw = new Bitmap(bounds.Width, bounds.Height, PixelFormat.Format24bppRgb))
                {
                    using (Graphics g = Graphics.FromImage(raw))
                    {
                        g.CopyFromScreen(bounds.Left, bounds.Top, 0, 0, bounds.Size, CopyPixelOperation.SourceCopy);
                    }

                    int targetW = bounds.Width;
                    int targetH = bounds.Height;
                    Bitmap output = raw;
                    bool ownsOutput = false;

                    if (bounds.Width > maxWidth)
                    {
                        double ratio = (double)maxWidth / (double)bounds.Width;
                        targetW = maxWidth;
                        targetH = Math.Max(180, (int)Math.Round(bounds.Height * ratio));
                        output = new Bitmap(targetW, targetH, PixelFormat.Format24bppRgb);
                        ownsOutput = true;
                        using (Graphics sg = Graphics.FromImage(output))
                        {
                            sg.InterpolationMode = InterpolationMode.Bilinear;
                            sg.SmoothingMode = SmoothingMode.HighSpeed;
                            sg.DrawImage(raw, 0, 0, targetW, targetH);
                        }
                    }

                    try
                    {
                        bool blackFrame = SampleIsBlackFrame(output);
                        ImageCodecInfo jpgEnc = FindJpegEncoder();
                        if (jpgEnc != null)
                        {
                            using (EncoderParameters ep = new EncoderParameters(1))
                            {
                                ep.Param[0] = new EncoderParameter(System.Drawing.Imaging.Encoder.Quality, (long)quality);
                                output.Save(outPath, jpgEnc, ep);
                            }
                        }
                        else
                        {
                            output.Save(outPath, ImageFormat.Jpeg);
                        }

                        WriteLineSafe(
                            "{\"type\":\"capture_result\",\"reqId\":\"" + EscapeJson(reqId)
                            + "\",\"ok\":true,\"path\":\"" + EscapeJson(outPath)
                            + "\",\"width\":" + targetW
                            + ",\"height\":" + targetH
                            + ",\"blackFrame\":" + (blackFrame ? "true" : "false")
                            + "}"
                        );
                    }
                    finally
                    {
                        if (ownsOutput && output != null) output.Dispose();
                    }
                }
            }
            catch (Exception ex)
            {
                WriteLineSafe("{\"type\":\"capture_result\",\"reqId\":\"" + EscapeJson(reqId) + "\",\"ok\":false,\"error\":\"" + EscapeJson(ex.Message) + "\"}");
            }
        }

        static void StartStdinReader()
        {
            var t = new Thread(() =>
            {
                try
                {
                    string line;
                    while ((line = Console.In.ReadLine()) != null)
                    {
                        string trimmed = line.Trim();
                        if (trimmed.Length == 0) continue;
                        if (trimmed.Contains("\"capture\""))
                        {
                            HandleCaptureCommand(trimmed);
                        }
                        else if (trimmed.Contains("\"quit\""))
                        {
                            Environment.Exit(0);
                        }
                    }
                }
                catch { }
            });
            t.IsBackground = true;
            t.Start();
        }

        static void EmitForeground(string procName, string title, bool fs, uint idleSec, bool isLocked, bool heartbeat)
        {
            string json = "{\"type\":\"fg\",\"process\":\"" + EscapeJson(procName)
                + "\",\"title\":\"" + EscapeJson(title)
                + "\",\"fullscreen\":" + (fs ? "true" : "false")
                + ",\"idleSec\":" + idleSec
                + ",\"isLocked\":" + (isLocked ? "true" : "false")
                + ",\"heartbeat\":" + (heartbeat ? "true" : "false")
                + ",\"ts\":" + UnixTimeMs()
                + "}";
            WriteLineSafe(json);
        }

        static void Main(string[] args)
        {
            try { SetProcessDPIAware(); } catch { }
            Console.OutputEncoding = Encoding.UTF8;
            Console.InputEncoding = Encoding.UTF8;

            int parentPid = 0;
            if (args.Length > 0 && int.TryParse(args[0], out parentPid) && parentPid > 1)
            {
                StartParentWatcher(parentPid);
            }

            StartStdinReader();
            WriteLineSafe("ready");

            string lastSig = null;
            string lastProc = "";
            string lastTitle = "";
            bool lastFs = false;
            bool lastLocked = false;
            long lastEmitMs = 0;
            var titleBuf = new StringBuilder(512);

            while (true)
            {
                try
                {
                    long nowMs = UnixTimeMs();
                    uint idleSec = GetIdleSeconds();
                    bool desktopLocked = IsDesktopLockedByHandle();

                    string procName = "";
                    string title = "";
                    bool fs = false;
                    bool isLocked = desktopLocked;
                    bool hasValidSample = desktopLocked;

                    if (desktopLocked)
                    {
                        procName = "LockApp";
                        title = "系统锁屏";
                        fs = false;
                    }
                    else
                    {
                        IntPtr hwnd = GetForegroundWindow();
                        if (hwnd != IntPtr.Zero)
                        {
                            uint pid = 0;
                            GetWindowThreadProcessId(hwnd, out pid);
                            if (pid != 0 && (parentPid <= 1 || pid != (uint)parentPid))
                            {
                                try
                                {
                                    using (var p = Process.GetProcessById((int)pid))
                                    {
                                        procName = p.ProcessName ?? "";
                                    }
                                }
                                catch
                                {
                                    procName = "";
                                }

                                if (IsLockProcess(procName))
                                {
                                    isLocked = true;
                                    procName = "LockApp";
                                    title = "系统锁屏";
                                    fs = false;
                                    hasValidSample = true;
                                }
                                else if (!IsShellProcess(procName))
                                {
                                    titleBuf.Length = 0;
                                    GetWindowTextW(hwnd, titleBuf, titleBuf.Capacity);
                                    title = (titleBuf.ToString() ?? "").Trim();
                                    if (title.Length > 180) title = title.Substring(0, 180);
                                    fs = IsFullscreen(hwnd);
                                    hasValidSample = true;
                                }
                            }
                        }
                    }

                    if (hasValidSample)
                    {
                        string sig = procName + "\n" + title + "\n" + (fs ? "1" : "0") + "\n" + (isLocked ? "1" : "0");
                        if (sig != lastSig)
                        {
                            lastSig = sig;
                            lastProc = procName;
                            lastTitle = title;
                            lastFs = fs;
                            lastLocked = isLocked;
                            lastEmitMs = nowMs;
                            EmitForeground(procName, title, fs, idleSec, isLocked, false);
                        }
                        else if (nowMs - lastEmitMs >= 15000)
                        {
                            lastEmitMs = nowMs;
                            EmitForeground(lastProc, lastTitle, lastFs, idleSec, lastLocked, true);
                        }
                    }
                    else if (!string.IsNullOrEmpty(lastProc) && (nowMs - lastEmitMs >= 15000))
                    {
                        lastEmitMs = nowMs;
                        EmitForeground(lastProc, lastTitle, lastFs, idleSec, lastLocked, true);
                    }
                }
                catch
                {
                    // Ignore transient Win32 access errors
                }
                Thread.Sleep(1500);
            }
        }
    }
}
