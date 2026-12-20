using System.IO;
using System.Text.Json;

namespace KManager.Core;

// Only for the two JSON indexes. A missing index is valid on first use.
// An unreadable one must never look like an empty list to a later write.
internal static class MetadataFile
{
    internal static List<T> Read<T>(string path)
    {
        FileStream input;
        try { input = File.OpenRead(path); }
        catch (FileNotFoundException) { return new(); }

        using (input)
        using (var reader = new StreamReader(input))
        using (var json = JsonDocument.Parse(reader.ReadToEnd()))
        {
            if (json.RootElement.ValueKind != JsonValueKind.Array)
                throw new InvalidDataException("Expected a list of records.");
            var ids = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
            foreach (var item in json.RootElement.EnumerateArray())
            {
                if (item.ValueKind != JsonValueKind.Object ||
                    !item.TryGetProperty("Id", out var id) || id.ValueKind != JsonValueKind.String ||
                    !ValidId(id.GetString()) || !ids.Add(id.GetString()!))
                    throw new InvalidDataException("Invalid or duplicate record ID.");
            }
            return json.RootElement.Deserialize<List<T>>()!;
        }
    }

    internal static bool ValidId(string? id) =>
        !string.IsNullOrWhiteSpace(id) && id != "." && id != ".." &&
        id == id.Trim() && !id.EndsWith('.') && id.IndexOfAny(Path.GetInvalidFileNameChars()) < 0;

    internal static void Write<T>(string path, List<T> items)
    {
        var temp = path + "." + Guid.NewGuid().ToString("N") + ".tmp";
        try
        {
            using (var output = new FileStream(temp, FileMode.CreateNew, FileAccess.Write, FileShare.None))
            {
                JsonSerializer.Serialize(output, items);
                output.Flush(true);
            }
            // Check the new file before replacing the last readable version.
            Read<T>(temp);
            File.Move(temp, path, overwrite: true);
        }
        finally
        {
            if (File.Exists(temp)) File.Delete(temp);
        }
    }
}
