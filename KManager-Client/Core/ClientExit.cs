using System.Diagnostics;
using System.IO;
using System.Runtime.InteropServices;
using System.Text;
using Microsoft.Win32;

namespace KManager.Core;

// The switch path must fail closed if the launcher is still present.
internal static class ClientExit
{
    internal enum State { Closed, Running, Unverified }
    internal enum Request { Check, CloseWindow, ExitApplication }

    internal static async Task<string> WaitAsync(
        Func<Request, State> probe, Action<string> report,
        Func<int, Task>? delay = null, Func<long>? elapsed = null)
    {
        var timer = Stopwatch.StartNew();
        elapsed ??= () => timer.ElapsedMilliseconds;
        delay ??= ms => Task.Delay(ms);
        var state = probe(Request.Check);
        if (state == State.Closed) return "";
        if (state == State.Unverified) return "client_unverified";

        report("closing");
        state = probe(Request.CloseWindow);
        bool requested = false;
        long? absentSince = null;
        while (elapsed() < 45000)
        {
            if (state == State.Unverified) return "client_unverified";
            if (state == State.Closed)
            {
                absentSince ??= elapsed();
                if (elapsed() - absentSince >= 2000) return "";
            }
            else
            {
                absentSince = null;
                if (!requested && elapsed() >= 2500)
                {
                    requested = true;
                    report("tray");
                    state = probe(Request.ExitApplication);
                    continue;
                }
                if (elapsed() >= 6500) report("waiting");
            }
            await delay(250).ConfigureAwait(false);
            state = probe(Request.Check);
        }
        return "client_exit_timeout";
    }

    internal static bool IsInstalledClient(string? image, string? root)
    {
        if (string.IsNullOrWhiteSpace(image) || string.IsNullOrWhiteSpace(root)
            || !Path.IsPathFullyQualified(image) || !Path.IsPathFullyQualified(root)) return false;
        var parts = Path.GetRelativePath(root, image).Split(Path.DirectorySeparatorChar);
        if (!parts[^1].Equals("Battle.net.exe", StringComparison.OrdinalIgnoreCase)) return false;
        if (parts.Length == 1) return true;
        const string prefix = "Battle.net.";
        return parts.Length == 2 && parts[0].StartsWith(prefix, StringComparison.OrdinalIgnoreCase)
            && parts[0].Length > prefix.Length && parts[0][prefix.Length..].All(char.IsAsciiDigit);
    }

    internal static State Probe(Request request) => Probe(request, null);

    // Only expose process IDs after checking the session and install path of every client.
    internal static State Probe(Request request, HashSet<int>? verified) => Probe(request, verified, out _);

    internal static State Probe(Request request, HashSet<int>? verified, out string? verifiedRoot)
    {
        verifiedRoot = null;
        var processes = Process.GetProcessesByName("Battle.net");
        try
        {
            if (processes.Length == 0) return State.Closed;
            using var self = Process.GetCurrentProcess();
            const string key = @"HKEY_LOCAL_MACHINE\SOFTWARE\WOW6432Node\Microsoft\Windows\CurrentVersion\Uninstall\Battle.net";
            var install = Registry.GetValue(key, "InstallLocation", null) as string;
            var standard = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.ProgramFilesX86), "Battle.net");
            var clients = new List<Process>();
            string? sharedRoot = null;
            foreach (var p in processes)
            {
                if (p.HasExited) continue;
                if (p.SessionId != self.SessionId) return State.Unverified;
                var image = p.MainModule?.FileName;
                var root = IsInstalledClient(image, install) ? install :
                    IsInstalledClient(image, standard) ? standard : null;
                if (root == null) return State.Unverified;
                if (clients.Count == 0) sharedRoot = root;
                else if (!string.Equals(sharedRoot, root, StringComparison.OrdinalIgnoreCase))
                    sharedRoot = null; // No unambiguous launcher for a tray request.
                clients.Add(p);
            }
            if (clients.Count == 0) return State.Closed;
            verifiedRoot = sharedRoot;
            if (verified != null)
                foreach (var p in clients) verified.Add(p.Id);
            if (request == Request.CloseWindow)
            {
                foreach (var p in clients)
                    if (!p.HasExited && p.MainWindowHandle != IntPtr.Zero) p.CloseMainWindow();
            }
            else if (request == Request.ExitApplication)
            {
                // Register the launcher only, not child renderers, files, services or games.
                var launcher = clients.MinBy(p => p.StartTime)!;
                if (!launcher.HasExited) AskWindowsToExit(launcher);
            }
            return State.Running;
        }
        catch (InvalidOperationException) { return State.Running; } // Exit during enumeration. Recheck.
        catch (Exception e) when (e is System.ComponentModel.Win32Exception or UnauthorizedAccessException
            or System.Security.SecurityException or IOException or NotSupportedException)
        {
            return State.Unverified;
        }
        finally { foreach (var p in processes) p.Dispose(); }
    }

    [StructLayout(LayoutKind.Sequential)]
    private struct AppIdentity
    {
        public uint Pid;
        public uint StartLow;
        public uint StartHigh;
    }

    [DllImport("rstrtmgr.dll", CharSet = CharSet.Unicode, ExactSpelling = true)]
    private static extern uint RmStartSession(out uint session, uint flags, [Out] StringBuilder key);
    [DllImport("rstrtmgr.dll")]
    private static extern uint RmRegisterResources(uint session, uint fileCount, IntPtr files,
        uint count, ref AppIdentity app, uint serviceCount, IntPtr services);
    [DllImport("rstrtmgr.dll")]
    private static extern uint RmShutdown(uint session, uint flags, IntPtr callback);
    [DllImport("rstrtmgr.dll")]
    private static extern uint RmEndSession(uint session);

    private static void AskWindowsToExit(Process p)
    {
        long start = p.StartTime.ToFileTimeUtc();
        var app = new AppIdentity { Pid = (uint)p.Id, StartLow = (uint)start, StartHigh = (uint)(start >> 32) };
        try
        {
            if (RmStartSession(out var session, 0, new StringBuilder(33)) != 0) return;
            try
            {
                if (RmRegisterResources(session, 0, IntPtr.Zero, 1, ref app, 0, IntPtr.Zero) == 0)
                    RmShutdown(session, 0, IntPtr.Zero); // No force flag. Always recheck the actual process.
            }
            finally { RmEndSession(session); }
        }
        catch (Exception e) when (e is DllNotFoundException or EntryPointNotFoundException)
        {
            // A manual tray exit can still complete the pending operation.
        }
    }
}
