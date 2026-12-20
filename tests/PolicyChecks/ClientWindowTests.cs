using KManager.Core;
using static KManager.Core.ClientWindow;

static class ClientWindowTests
{
    public static async Task Run()
    {
        int count = 0;
        void Check(bool ok)
        {
            if (!ok) throw new Exception($"foreground check {count + 1}");
            count++;
        }
        Check(ShowCommand(true, true) == Restore);
        Check(ShowCommand(false, false) == Show);
        Check(ShowCommand(false, true) == 0);
        Check(Rank("Battle.net", 1400, 830, false, false) > 0);
        Check(Rank("战网", 160, 24, true, true) > 0);
        Check(Rank("Battle.net notification", 170, 100, true, false) == 0);
        Check(Rank("helper", 900, 800, false, false) == 0);
        Check(Rank("Battle.net", 1400, 830, false, false) > Rank("Friends", 400, 500, true, false));
        Check(Rank("Battle.net", 1400, 830, true, false) > Rank("Battle.net", 1400, 830, false, false));

        int calls = 0, waited = 0, wakes = 0, wakeAt = 0;
        async Task<string> RunCase(string code, Func<int, Status> next, bool success = true, bool accepted = true)
        {
            calls = waited = wakes = wakeAt = 0;
            var result = await ShowAsync(new SwitchAccountResult { Success=success, Error=code },
                () => next(++calls), ms => { waited += ms; return Task.CompletedTask; },
                () => { wakes++; wakeAt = calls; return accepted; });
            return result.Error;
        }
        Check(await RunCase("already_open", _ => Status.Active) == "already_open" && calls == 1 && waited == 0);
        Check(await RunCase("opened_in_place", n => n < 5 ? Status.Waiting : Status.Active) == "opened_in_place" && calls == 5);
        Check(await RunCase("just_launched", _ => Status.Active) == "already_open" && calls == 1);
        Check(await RunCase("already_open", _ => Status.Waiting) == "window_unavailable" && waited < 1000 && wakes == 0);
        Check(await RunCase("already_open", n => n <= 2 ? Status.Tray : Status.Active) == "already_open" && wakes == 0);
        Check(await RunCase("already_open", n => n < 9 ? Status.Tray : Status.Active) == "already_open" && wakes == 1 && wakeAt == 3);
        Check(await RunCase("already_open", n => n == 3 ? Status.Waiting : Status.Tray) == "window_unavailable" && wakes == 1 && wakeAt == 6);
        Check(await RunCase("already_open", _ => Status.Tray) == "window_unavailable" && wakes == 1 && waited < 5000);
        Check(await RunCase("already_open", _ => Status.Tray, accepted: false) == "window_unavailable" && wakes == 1 && calls == 6);
        Check(await RunCase("already_open", n => n < 3 ? Status.Tray : Status.Stop) == "window_unavailable" && wakes == 0 && calls == 3);
        Check(await RunCase("opened_in_place", _ => Status.Tray) == "window_unavailable" && wakes == 0);
        Check(await RunCase("just_launched", _ => Status.Tray) == "window_unavailable" && wakes == 0);
        Check(await RunCase("already_open", _ => Status.Tray, false) == "already_open" && wakes == 0 && calls == 0);
        Check(await RunCase("opened_in_place", _ => Status.Stop) == "window_unavailable" && calls == 1);
        Check(await RunCase("opened_in_place", _ => Status.Waiting) == "window_unavailable" && waited < 7000);
        Check(await RunCase("launch_failed", _ => Status.Active, false) == "launch_failed" && calls == 0);
        Check(await RunCase("", _ => Status.Active) == "" && calls == 0);
        Console.WriteLine($"{count} foreground checks passed.");
    }
}
