namespace KManager.Core;

// Tracks the last profile applied by KManager, not a verified Battle.net login.
internal static class SwitchGuard
{
    internal static void Mark(IEnumerable<AccountInfo> accounts, string? id)
    {
        foreach (var account in accounts) account.IsLastProfile = account.Id == id;
    }

    internal static void Initialize(List<AccountInfo> accounts)
    {
        // Only infer the previous selection on upgrade. Explicit "none" must survive
        // deleting the selected profile or opening the login page for a new account.
        if (accounts.Count == 0) return;
        if (accounts.All(a => !a.IsLastProfile.HasValue))
        {
            var latest = accounts.Max(a => a.LastUsed);
            var candidates = accounts.Where(a => a.LastUsed == latest).Take(2).ToArray();
            Mark(accounts, latest > DateTime.MinValue && candidates.Length == 1 ? candidates[0].Id : null);
        }
        else if (accounts.Count(a => a.IsLastProfile == true) > 1)
            Mark(accounts, null);
    }

    internal static SwitchAccountResult? TryReuse(AccountInfo target, bool reapply, bool hasLocalConfig,
        Func<ClientExit.State> check, Func<SwitchAccountResult> launch)
    {
        if (target.IsLastProfile != true || reapply) return null;
        return check() switch
        {
            ClientExit.State.Running => new SwitchAccountResult { Success = true, Error = "already_open" },
            ClientExit.State.Closed when hasLocalConfig => launch(),
            ClientExit.State.Closed => null,
            _ => new SwitchAccountResult { Error = "client_unverified" }
        };
    }
}
