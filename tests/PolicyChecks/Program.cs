using KManager.Core;

// Use synthetic path strings only. No process enumeration, file access or client startup.
const string root = @"C:\ExampleData";
const string agent = root + @"\Battle.net\Agent";
(string? Path, bool Expected)[] cases = [
    (agent + @"\Agent.exe", true),
    (agent + @"\Agent.12345\Agent.exe", true),
    (agent + @"\agent.12\AGENT.EXE", true),
    (null, false),
    ("", false),
    ("Agent.exe", false),
    (@"C:\OtherApp\Agent.exe", false),
    (agent + @"2\Agent.exe", false),
    (agent + @"\Agent.fake\Agent.exe", false),
    (agent + @"\Agent.123\Other\Agent.exe", false),
    (agent + @"\Agent.123\Other.exe", false),
    (agent + @"\..\Other\Agent.exe", false),
    (@"D:\ExampleData\Battle.net\Agent\Agent.exe", false)
];
foreach (var test in cases)
    if (ProcessPolicy.IsBattleNetAgent(test.Path, root) != test.Expected)
        throw new Exception($"Unexpected decision for {test.Path}");
Console.WriteLine($"{cases.Length} path checks passed.");
IndexTests.Run();
await ExitTests.Run();
SwitchGuardTests.Run();
await ClientWindowTests.Run();
