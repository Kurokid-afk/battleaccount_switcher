using KManager.Core;
using System.Text.Json;

static class SwitchGuardTests
{
    public static void Run()
    {
        int n=0, launches=0, checks=0;
        void Assert(bool ok) { if (!ok) throw new Exception($"switch guard case {n+1}"); n++; }
        var a = new AccountInfo { Id="a", LastUsed=new DateTime(2026,1,2) };
        var b = new AccountInfo { Id="b", LastUsed=new DateTime(2026,1,1) };
        List<AccountInfo> accounts = [b,a];
        SwitchGuard.Initialize(accounts);
        Assert(a.IsLastProfile == true && b.IsLastProfile == false);
        SwitchAccountResult? Request(AccountInfo target, ClientExit.State state, bool config=true, bool force=false) =>
            SwitchGuard.TryReuse(target, force, config, () => { checks++; return state; },
                () => { launches++; return new SwitchAccountResult { Success=true, Error="opened_in_place" }; });
        Assert(Request(a, ClientExit.State.Closed)?.Error == "opened_in_place" && launches==1);
        Assert(Request(a, ClientExit.State.Running)?.Error == "already_open" && launches==1);
        Assert(Request(a, ClientExit.State.Running, false)?.Error == "already_open");
        Assert(Request(a, ClientExit.State.Closed, false) == null);
        Assert(Request(a, ClientExit.State.Unverified)?.Error == "client_unverified");
        Assert(Request(a, ClientExit.State.Closed, force:true)==null);
        Assert(Request(b, ClientExit.State.Running)==null);
        Assert(launches==1 && checks==5);
        SwitchGuard.Mark(accounts,b.Id);
        var restored=JsonSerializer.Deserialize<List<AccountInfo>>(JsonSerializer.Serialize(accounts))!;
        SwitchGuard.Initialize(restored);
        Assert(Request(restored[0], ClientExit.State.Closed)?.Success==true && launches==2);
        Assert(Request(restored[1], ClientExit.State.Closed)==null);
        restored.RemoveAt(0);
        SwitchGuard.Initialize(restored);
        Assert(!restored.Any(x => x.IsLastProfile==true));
        SwitchGuard.Mark(accounts,null);
        SwitchGuard.Initialize(accounts);
        Assert(!accounts.Any(x => x.IsLastProfile==true));
        a.IsLastProfile=b.IsLastProfile=null;
        a.LastUsed=b.LastUsed;
        SwitchGuard.Initialize(accounts);
        Assert(!accounts.Any(x => x.IsLastProfile==true));
        a.IsLastProfile=b.IsLastProfile=true;
        SwitchGuard.Initialize(accounts);
        Assert(!accounts.Any(x => x.IsLastProfile==true));
        SwitchGuard.Mark(accounts,a.Id);
        var failed=SwitchGuard.TryReuse(a,false,true,()=>ClientExit.State.Closed,
            ()=>new SwitchAccountResult {Error="launch_failed"});
        Assert(failed is {Success:false,Error:"launch_failed"});
        Console.WriteLine($"{n} switch guard checks passed.");
    }
}
