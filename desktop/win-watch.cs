using System;
using System.Diagnostics;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading;

namespace AylWinWatch
{
    static class Program
    {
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

        const uint MONITOR_DEFAULTTONEAREST = 2;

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

        static readonly string[] ShellProcesses = new string[]
        {
            "explorer",
            "searchhost",
            "shellexperiencehost",
            "startmenuexperiencehost",
            "lockapp"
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

        static void Main(string[] args)
        {
            Console.OutputEncoding = Encoding.UTF8;
            int parentPid = 0;
            if (args.Length > 0 && int.TryParse(args[0], out parentPid) && parentPid > 1)
            {
                StartParentWatcher(parentPid);
            }

            Console.Out.WriteLine("ready");
            Console.Out.Flush();

            string lastSig = null;
            var titleBuf = new StringBuilder(512);

            while (true)
            {
                try
                {
                    IntPtr hwnd = GetForegroundWindow();
                    if (hwnd != IntPtr.Zero)
                    {
                        uint pid = 0;
                        GetWindowThreadProcessId(hwnd, out pid);
                        if (pid != 0 && (parentPid <= 1 || pid != (uint)parentPid))
                        {
                            string procName = "";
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

                            if (!IsShellProcess(procName))
                            {
                                titleBuf.Length = 0;
                                GetWindowTextW(hwnd, titleBuf, titleBuf.Capacity);
                                string title = (titleBuf.ToString() ?? "").Trim();
                                if (title.Length > 180) title = title.Substring(0, 180);
                                bool fs = IsFullscreen(hwnd);
                                string sig = procName + "\n" + title + "\n" + (fs ? "1" : "0");
                                if (sig != lastSig)
                                {
                                    lastSig = sig;
                                    string json = "{\"process\":\"" + EscapeJson(procName)
                                        + "\",\"title\":\"" + EscapeJson(title)
                                        + "\",\"fullscreen\":" + (fs ? "true" : "false") + "}";
                                    Console.Out.WriteLine(json);
                                    Console.Out.Flush();
                                }
                            }
                        }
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
