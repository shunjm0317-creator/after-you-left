// Win32 低级鼠标侧键只读监听穿透器 (desktop/mouse-hook.cs)
// 永远立即调用 CallNextHookEx，绝不拦截浏览器或游戏的原前进/后退功能。
using System;
using System.Diagnostics;
using System.IO;
using System.Runtime.InteropServices;
using System.Threading;

internal static class MouseHookProgram {
    private const int WH_MOUSE_LL = 14;
    private const int WM_XBUTTONDOWN = 0x020B;
    private const int WM_XBUTTONUP = 0x020C;
    private const int XBUTTON1 = 1; // 后退键 (Back)
    private const int XBUTTON2 = 2; // 前进键 (Forward)

    private delegate IntPtr LowLevelMouseProc(int nCode, IntPtr wParam, IntPtr lParam);

    [StructLayout(LayoutKind.Sequential)]
    private struct POINT {
        public int x;
        public int y;
    }

    [StructLayout(LayoutKind.Sequential)]
    private struct MSLLHOOKSTRUCT {
        public POINT pt;
        public uint mouseData;
        public uint flags;
        public uint time;
        public IntPtr dwExtraInfo;
    }

    [StructLayout(LayoutKind.Sequential)]
    private struct MSG {
        public IntPtr hwnd;
        public uint message;
        public IntPtr wParam;
        public IntPtr lParam;
        public uint time;
        public POINT pt;
    }

    [DllImport("user32.dll", CharSet = CharSet.Auto, SetLastError = true)]
    private static extern IntPtr SetWindowsHookEx(int idHook, LowLevelMouseProc lpfn, IntPtr hMod, uint dwThreadId);

    [DllImport("user32.dll", CharSet = CharSet.Auto, SetLastError = true)]
    [return: MarshalAs(UnmanagedType.Bool)]
    private static extern bool UnhookWindowsHookEx(IntPtr hhk);

    [DllImport("user32.dll", CharSet = CharSet.Auto, SetLastError = true)]
    private static extern IntPtr CallNextHookEx(IntPtr hhk, int nCode, IntPtr wParam, IntPtr lParam);

    [DllImport("kernel32.dll", CharSet = CharSet.Auto, SetLastError = true)]
    private static extern IntPtr GetModuleHandle(string lpModuleName);

    [DllImport("user32.dll")]
    private static extern int GetMessage(out MSG lpMsg, IntPtr hWnd, uint wMsgFilterMin, uint wMsgFilterMax);

    [DllImport("user32.dll")]
    private static extern bool PostThreadMessage(uint idThread, uint Msg, IntPtr wParam, IntPtr lParam);

    [DllImport("kernel32.dll")]
    private static extern uint GetCurrentThreadId();

    [DllImport("user32.dll")]
    private static extern bool AllowSetForegroundWindow(uint dwProcessId);

    [DllImport("user32.dll")]
    private static extern IntPtr GetForegroundWindow();

    [DllImport("user32.dll")]
    private static extern uint GetWindowThreadProcessId(IntPtr hWnd, out uint lpdwProcessId);

    [DllImport("user32.dll")]
    private static extern bool AttachThreadInput(uint idAttach, uint idAttachTo, bool fAttach);

    [DllImport("user32.dll")]
    private static extern bool SetForegroundWindow(IntPtr hWnd);

    [DllImport("user32.dll")]
    private static extern bool BringWindowToTop(IntPtr hWnd);

    [DllImport("user32.dll")]
    private static extern void keybd_event(byte bVk, byte bScan, uint dwFlags, UIntPtr dwExtraInfo);

    private const byte VK_MENU = 0x12;
    private const uint KEYEVENTF_EXTENDEDKEY = 0x0001;
    private const uint KEYEVENTF_KEYUP = 0x0002;
    private const uint WM_QUIT = 0x0012;

    private static IntPtr _hookId = IntPtr.Zero;
    private static LowLevelMouseProc _proc;
    private static uint _parentPid = 0;
    private static bool _backDown = false;
    private static long _lastBackTicks = 0;
    private static long _lastBackUpTicks = 0;
    private static long _lastForwardTicks = 0;
    private static readonly long DebounceTicks = TimeSpan.FromMilliseconds(180).Ticks;

    private static void ForceForeground(IntPtr hWnd) {
        if (hWnd == IntPtr.Zero) return;
        try {
            if (_parentPid > 1) AllowSetForegroundWindow(_parentPid);
            IntPtr fg = GetForegroundWindow();
            if (fg == hWnd) return;
            uint p1, p2;
            uint curTid = GetCurrentThreadId();
            uint fgTid = fg != IntPtr.Zero ? GetWindowThreadProcessId(fg, out p1) : 0;
            uint targetTid = GetWindowThreadProcessId(hWnd, out p2);
            bool a1 = fgTid != 0 && fgTid != curTid && AttachThreadInput(curTid, fgTid, true);
            bool a2 = targetTid != 0 && targetTid != curTid && AttachThreadInput(curTid, targetTid, true);
            try {
                BringWindowToTop(hWnd);
                SetForegroundWindow(hWnd);
            } finally {
                if (a2) AttachThreadInput(curTid, targetTid, false);
                if (a1) AttachThreadInput(curTid, fgTid, false);
            }
            if (GetForegroundWindow() != hWnd) {
                // Windows 11 前台锁兜底：发送极短 Alt 虚拟键释放前台锁后再切焦点
                keybd_event(VK_MENU, 0, KEYEVENTF_EXTENDEDKEY, UIntPtr.Zero);
                keybd_event(VK_MENU, 0, KEYEVENTF_EXTENDEDKEY | KEYEVENTF_KEYUP, UIntPtr.Zero);
                BringWindowToTop(hWnd);
                SetForegroundWindow(hWnd);
            }
        } catch {
            // 焦点辅助失败不影响主监听
        }
    }

    private static IntPtr HookCallback(int nCode, IntPtr wParam, IntPtr lParam) {
        try {
            if (nCode >= 0 && wParam == (IntPtr)WM_XBUTTONDOWN) {
                MSLLHOOKSTRUCT info = (MSLLHOOKSTRUCT)Marshal.PtrToStructure(lParam, typeof(MSLLHOOKSTRUCT));
                int button = (int)((info.mouseData >> 16) & 0xFFFF);
                long nowTicks = DateTime.UtcNow.Ticks;
                if (button == XBUTTON1) {
                    if (!_backDown && nowTicks - _lastBackTicks >= DebounceTicks && nowTicks - _lastBackUpTicks >= DebounceTicks) {
                        _backDown = true;
                        _lastBackTicks = nowTicks;
                        Console.Out.WriteLine("back");
                        Console.Out.Flush();
                    }
                } else if (button == XBUTTON2) {
                    if (nowTicks - _lastForwardTicks >= DebounceTicks) {
                        _lastForwardTicks = nowTicks;
                        if (_parentPid > 1) AllowSetForegroundWindow(_parentPid);
                        Console.Out.WriteLine("forward");
                        Console.Out.Flush();
                    }
                }
            } else if (nCode >= 0 && wParam == (IntPtr)WM_XBUTTONUP) {
                MSLLHOOKSTRUCT info = (MSLLHOOKSTRUCT)Marshal.PtrToStructure(lParam, typeof(MSLLHOOKSTRUCT));
                int button = (int)((info.mouseData >> 16) & 0xFFFF);
                if (button == XBUTTON1 && _backDown) {
                    _backDown = false;
                    _lastBackUpTicks = DateTime.UtcNow.Ticks;
                    Console.Out.WriteLine("back_up");
                    Console.Out.Flush();
                }
            }
        } catch {
            // 只读监听异常绝不影响鼠标事件透传
        }
        return CallNextHookEx(_hookId, nCode, wParam, lParam);
    }

    private static void Main(string[] args) {
        int parentPid = 0;
        if (args.Length >= 1) int.TryParse(args[0], out parentPid);
        if (parentPid > 1) _parentPid = (uint)parentPid;

        uint mainThreadId = GetCurrentThreadId();
        Thread cmdReader = new Thread(() => {
            try {
                string line;
                while ((line = Console.In.ReadLine()) != null) {
                    line = line.Trim();
                    if (line.StartsWith("focus ")) {
                        long rawHwnd;
                        if (long.TryParse(line.Substring(6).Trim(), out rawHwnd) && rawHwnd != 0) {
                            ForceForeground(new IntPtr(rawHwnd));
                        }
                    }
                }
            } catch {
                // stdin 关闭时静默退出读取线程
            }
        });
        cmdReader.IsBackground = true;
        cmdReader.Start();
        if (parentPid > 1) {
            Thread watcher = new Thread(() => {
                while (true) {
                    try {
                        Process p = Process.GetProcessById(parentPid);
                        if (p.HasExited) break;
                    } catch {
                        break;
                    }
                    Thread.Sleep(1500);
                }
                PostThreadMessage(mainThreadId, WM_QUIT, IntPtr.Zero, IntPtr.Zero);
            });
            watcher.IsBackground = true;
            watcher.Start();
        }

        _proc = HookCallback;
        using (Process curProcess = Process.GetCurrentProcess())
        using (ProcessModule curModule = curProcess.MainModule) {
            _hookId = SetWindowsHookEx(WH_MOUSE_LL, _proc, GetModuleHandle(curModule.ModuleName), 0);
        }
        if (_hookId == IntPtr.Zero) {
            Console.Error.WriteLine("SetWindowsHookEx failed: " + Marshal.GetLastWin32Error());
            Environment.Exit(1);
        }

        Console.Out.WriteLine("ready");
        Console.Out.Flush();

        try {
            MSG msg;
            while (GetMessage(out msg, IntPtr.Zero, 0, 0) > 0) { }
        } finally {
            UnhookWindowsHookEx(_hookId);
        }
    }
}
