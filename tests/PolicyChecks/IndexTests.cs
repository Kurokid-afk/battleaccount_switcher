using System.Text;
using System.Text.Json;

namespace KManager.Core;

// This constructor exists only in the test binary. Never run the desktop migration.
public partial class BattleNetCore
{
    internal BattleNetCore(DirectoryInfo scratch)
    {
        _appDataPath = _dataDir = _legacyDataDir = scratch.FullName;
        _configFilePath = _migrationStatePath = "";
        _accountsJsonPath = Path.Combine(_dataDir, "accounts.json");
        _groupsJsonPath = Path.Combine(_dataDir, "groups.json");
    }
}

internal static class IndexTests
{
    internal static void Run()
    {
        var scratch = Directory.CreateTempSubdirectory("km-check-");
        var core = new BattleNetCore(scratch);
        var a = Path.Combine(scratch.FullName, "accounts.json");
        var g = Path.Combine(scratch.FullName, "groups.json");
        var count = 0;
        void Check(bool condition, string name)
        {
            if (!condition) throw new Exception(name);
            count++;
        }
        void MustFail(Action action, string name)
        {
            try { action(); }
            catch (Exception ex) when (ex is JsonException or InvalidDataException or IOException or InvalidOperationException
                || (name == "locked index" && ex is UnauthorizedAccessException))
            { count++; return; }
            throw new Exception("Unexpected success: " + name);
        }
        try
        {
            Check(core.GetAccounts().Count == 0 && core.GetGroups().Single().Id == "default", "first run");
            Check(!File.Exists(a) && !File.Exists(g), "reads do not write files");
            File.WriteAllText(a, "[{\"Id\":\"sample\",\"Remark\":\"示例\"}]", Encoding.UTF8);
            Check(core.GetAccounts().Single().Remark == "示例", "UTF-8 BOM");
            var group = core.CreateGroup(" Test ")!;
            Check(core.CreateGroup("test")!.Id == group.Id, "duplicate name");
            Check(core.RenameGroup(group.Id, "测试") && !core.RenameGroup("default", "Other"), "rename");
            Check(core.MoveAccountToGroup("sample",group.Id) && core.GetAccounts().Single().GroupId == group.Id, "move");
            string image = "data:image/png;base64," + Convert.ToBase64String(new byte[700*1024]);
            Check(core.UpdateAccountInfo("sample","账号","Demo","asia",image) &&
                new BattleNetCore(scratch).GetAccounts().Single().AvatarDataUrl == image, "700 KiB avatar after restart");
            Check(core.DeleteGroup(group.Id) && core.GetAccounts().Single().GroupId == "default", "delete group keeps account");
            var before = File.ReadAllText(a);
            MustFail(() => core.DeleteAccount("missing"), "unknown delete");
            MustFail(() => MetadataFile.Write(a,new List<AccountInfo>{new(){Id="x"},new(){Id="X"}}), "duplicate IDs");
            using (File.Open(a,FileMode.Open,FileAccess.Read,FileShare.Read))
                MustFail(()=>core.UpdateAccountInfo("sample","new","","asia",""), "locked index");
            Check(File.ReadAllText(a)==before && !scratch.GetFiles("*.tmp").Any(),"failed writes leave index untouched");
            File.WriteAllText(g,"{broken");
            MustFail(()=>core.GetGroups(),"broken groups");
            MustFail(()=>core.DeleteAccount("sample"),"unreadable groups");
            Check(File.ReadAllText(a)==before && File.ReadAllText(g)=="{broken","damaged groups preserved");
            File.WriteAllText(g,"[]");
            foreach(var invalid in new[]{"null","[","[{}]","[{\"Id\":\"..\"}]","[null]"})
            {
                File.WriteAllText(a,invalid);
                MustFail(()=>core.DeleteAccount("sample"), "invalid accounts");
                Check(File.ReadAllText(a)==invalid,"damaged accounts preserved");
            }
            File.WriteAllText(a,before);
            core.DeleteAccount("sample");
            Check(core.GetAccounts().Count==0,"remove test record");
            Console.WriteLine($"{count} index checks passed.");
        }
        finally
        {
            File.Delete(a);
            File.Delete(g);
            scratch.Delete();
        }
    }
}
