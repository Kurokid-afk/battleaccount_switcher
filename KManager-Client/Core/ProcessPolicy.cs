using System.IO;

namespace KManager.Core;

internal static class ProcessPolicy
{
    // Only accept Agent.exe directly in Battle.net's Agent directory or its numbered builds.
    internal static bool IsBattleNetAgent(string? executable, string commonData)
    {
        if (string.IsNullOrWhiteSpace(executable) || !Path.IsPathFullyQualified(executable)
            || string.IsNullOrWhiteSpace(commonData) || !Path.IsPathFullyQualified(commonData))
            return false;

        var root = Path.Combine(commonData, "Battle.net", "Agent");
        var relative = Path.GetRelativePath(root, executable);
        const StringComparison comparison = StringComparison.OrdinalIgnoreCase;
        if (relative.Equals("Agent.exe", comparison))
            return true;

        var parts = relative.Split(Path.DirectorySeparatorChar);
        return parts.Length == 2 && parts[1].Equals("Agent.exe", comparison)
            && parts[0].StartsWith("Agent.", comparison)
            && parts[0].Length > "Agent.".Length
            && parts[0]["Agent.".Length..].All(char.IsAsciiDigit);
    }
}
