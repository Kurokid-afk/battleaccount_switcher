using KManager.Core;
using static KManager.Core.ClientExit;

static class ExitTests
{
    public static async Task Run()
    {
        int checks = 0;
        void Check(bool value, string name)
        {
            if (!value) throw new Exception(name);
            checks++;
        }
        const string root = @"D:\Games\Battle.net";
        Check(IsInstalledClient(root + @"\Battle.net.exe", root), "direct install");
        Check(IsInstalledClient(root + @"\Battle.net.12345\BATTLE.NET.EXE", root), "versioned install");
        Check(!IsInstalledClient(root + @"2\Battle.net.exe", root), "sibling");
        Check(!IsInstalledClient(root + @"\Battle.net.fake\Battle.net.exe", root), "fake version");
        Check(!IsInstalledClient(root + @"\Battle.net.123\Agent.exe", root), "different image");
        Check(!IsInstalledClient(root + @"\..\Other\Battle.net.exe", root), "escaped root");
        Check(!IsInstalledClient(null, root), "no image");
        Check(!IsInstalledClient(root + @"\Battle.net.exe", null), "no root");

        async Task Scenario(string name, Func<long, State> state, string expected, int close, int tray, long end)
        {
            long now = 0;
            var phases = new List<string>();
            int closeCalls = 0, trayCalls = 0;
            State Probe(Request r)
            {
                if (r == Request.CloseWindow) closeCalls++;
                if (r == Request.ExitApplication)
                {
                    Check(now >= 2500 && state(now) == State.Running, name + " premature exit");
                    trayCalls++;
                }
                return state(now);
            }
            string error = await WaitAsync(Probe, phases.Add, ms => { now += ms; return Task.CompletedTask; }, () => now);
            Check(error == expected, name + " result");
            Check(closeCalls == close && trayCalls == tray, name + " requests");
            Check(now == end, name + " time " + now);
            Check(phases.Contains("waiting") == (end >= 9000), name + " manual fallback");
        }
        await Scenario("idle", _ => State.Closed, "", 0, 0, 0);
        await Scenario("unverified", _ => State.Unverified, "client_unverified", 0, 0, 0);
        await Scenario("normal", t => t < 750 ? State.Running : State.Closed, "", 1, 0, 2750);
        await Scenario("tray", t => t < 3000 ? State.Running : State.Closed, "", 1, 1, 5000);
        await Scenario("manual", t => t < 7250 ? State.Running : State.Closed, "", 1, 1, 9250);
        await Scenario("restart", t => t < 250 || t is >= 1750 and < 3250 ? State.Running : State.Closed, "", 1, 1, 5250);
        await Scenario("identity changed", t => t < 1500 ? State.Running : State.Unverified, "client_unverified", 1, 0, 1500);
        await Scenario("timeout", _ => State.Running, "client_exit_timeout", 1, 1, 45000);
        Console.WriteLine($"{checks} client exit checks passed.");
    }
}
