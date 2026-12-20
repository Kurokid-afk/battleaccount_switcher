using System.Runtime.InteropServices;
using System.Text;

namespace KManager.Core;

// Called only on a user-initiated open. Never restart a running client to activate it.
internal static class ClientWindow
{
    internal enum Status { Waiting, Active, Stop }
    internal const int Restore = 9, Show = 5;
    internal static int ShowCommand(bool minimized, bool visible) =>
        minimized ? Restore : visible ? 0 : Show;

    internal static async Task<SwitchAccountResult> ShowAsync(SwitchAccountResult result,
        Func<Status>? attempt = null, Func<int, Task>? delay = null)
    {
        if (!result.Success || result.Error is not ("already_open" or "opened_in_place" or "just_launched"))
            return result;
        attempt ??= Activate;
        delay ??= Task.Delay;
        // A fresh launcher can take a few seconds to construct its main window.
        int limit = result.Error == "already_open" ? 6 : 17;
        for (int n = 0; n < limit; n++)
        {
            if (n > 0) await delay(n < 3 ? 90 : n < 6 ? 200 : 500).ConfigureAwait(false);
            var status = attempt();
            if (status == Status.Active)
            {
                if (result.Error == "just_launched") result.Error = "already_open";
                return result;
            }
            if (status == Status.Stop) break;
        }
        // Opening and activating are separate. A denied foreground request must never
        // fall through to switching, closing Battle.net or reapplying a saved profile.
        result.Error = "window_unavailable";
        return result;
    }

    private static Status Activate()
    {
        var ids = new HashSet<int>();
        var state = ClientExit.Probe(ClientExit.Request.Check, ids);
        if (state == ClientExit.State.Unverified) return Status.Stop;
        if (state == ClientExit.State.Closed || ids.Count == 0) return Status.Waiting;
        return ActivateVerified(ids);
    }

    internal static Status ActivateVerified(HashSet<int> ids)
    {
        nint best = 0;
        long rank = 0;
        EnumWindows((hwnd, _) =>
        {
            if (!ids.Contains(OwnerPid(hwnd)) || GetWindow(hwnd, 4 /* GW_OWNER */) != 0 ||
                (GetWindowLongW(hwnd, -20 /* GWL_EXSTYLE */) & 0x80 /* WS_EX_TOOLWINDOW */) != 0 ||
                !GetWindowRect(hwnd, out var rect)) return true;
            var title = new StringBuilder(160);
            GetWindowTextW(hwnd, title, title.Capacity);
            long score = Rank(title.ToString(), rect.Right - rect.Left, rect.Bottom - rect.Top,
                IsWindowVisible(hwnd), IsIconic(hwnd));
            if (score > rank) { best = hwnd; rank = score; }
            return true;
        }, 0);
        if (best == 0) return Status.Waiting;

        var active = GetForegroundWindow();
        var target = best;
        if (!IsWindowEnabled(best))
        {
            // A modal sign-in or security prompt may be blocking the main window.
            var dialog = GetLastActivePopup(best);
            if (dialog != 0 && IsWindowVisible(dialog) && ids.Contains(OwnerPid(dialog)))
                target = dialog;
        }
        if (active == target && !IsIconic(best) && IsWindowVisible(best)) return Status.Active;
        // A delayed startup must not take focus back after the user moves to another app.
        if (active != 0 && OwnerPid(active) != Environment.ProcessId && !ids.Contains(OwnerPid(active)))
            return Status.Stop;
        if (!ids.Contains(OwnerPid(best)) || !ids.Contains(OwnerPid(target))) return Status.Waiting;
        int cmd = ShowCommand(IsIconic(best), IsWindowVisible(best));
        if (cmd != 0) ShowWindowAsync(best, cmd);
        SetForegroundWindow(target);
        return GetForegroundWindow() == target && IsWindowVisible(best) && !IsIconic(best)
            ? Status.Active : Status.Waiting;
    }

    // Ignore splash, notification and plumbing windows. A minimized window can report
    // tiny dimensions and a tray window can be absent from Process.MainWindowHandle.
    internal static long Rank(string title, int width, int height, bool visible, bool minimized)
    {
        bool named = title.Contains("Battle.net", StringComparison.OrdinalIgnoreCase)
            || title.Contains("战网", StringComparison.Ordinal);
        if (!minimized && (width < 300 || height < 320)) return 0;
        if (!visible && !named) return 0;
        if (!named && title.Length == 0 && !minimized && (width < 760 || height < 480)) return 0;
        return (named ? 1L << 40 : 0) + (visible ? 1L << 39 : 0)
            + Math.Max(1L, (long)width * height);
    }

    private static int OwnerPid(nint hwnd)
    {
        GetWindowThreadProcessId(hwnd, out int pid);
        return pid;
    }

    [StructLayout(LayoutKind.Sequential)]
    private struct Rect { public int Left, Top, Right, Bottom; }
    private delegate bool Visitor(nint hwnd, nint data);
    [DllImport("user32.dll")] private static extern bool EnumWindows(Visitor callback, nint data);
    [DllImport("user32.dll")] private static extern uint GetWindowThreadProcessId(nint hwnd, out int pid);
    [DllImport("user32.dll")] private static extern nint GetForegroundWindow();
    [DllImport("user32.dll")] private static extern bool SetForegroundWindow(nint hwnd);
    [DllImport("user32.dll")] private static extern bool ShowWindowAsync(nint hwnd, int command);
    [DllImport("user32.dll")] private static extern bool IsWindowVisible(nint hwnd);
    [DllImport("user32.dll")] private static extern bool IsIconic(nint hwnd);
    [DllImport("user32.dll")] private static extern bool IsWindowEnabled(nint hwnd);
    [DllImport("user32.dll")] private static extern nint GetLastActivePopup(nint hwnd);
    [DllImport("user32.dll")] private static extern nint GetWindow(nint hwnd, uint cmd);
    [DllImport("user32.dll")] private static extern bool GetWindowRect(nint hwnd, out Rect rect);
    [DllImport("user32.dll")] private static extern int GetWindowLongW(nint hwnd, int index);
    [DllImport("user32.dll", CharSet = CharSet.Unicode, ExactSpelling = true)]
    private static extern int GetWindowTextW(nint hwnd, StringBuilder title, int capacity);
}
