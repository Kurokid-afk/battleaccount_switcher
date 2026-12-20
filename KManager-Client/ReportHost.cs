using System;
using System.Diagnostics;
using System.IO;
using System.Text;
using System.Text.Json;
using System.Threading;
using System.Threading.Tasks;
using Microsoft.Web.WebView2.Core;

namespace KManager;

// The reports frame has a separate origin. It never receives the account-switching bridge.
internal sealed class ReportHost : IDisposable
{
    internal const string Url = "https://reports.kmanager.invalid/index.html";
    private readonly string _folder;
    private readonly string _state;
    private readonly SemaphoreSlim _serial = new(1, 1);
    private Process? _worker;
    private bool _disposed;
    internal bool Busy => _serial.CurrentCount == 0;

    internal ReportHost(CoreWebView2 web, string folder, string state)
    {
        _folder = folder;
        _state = state;
        web.SetVirtualHostNameToFolderMapping("reports.kmanager.invalid", Path.Combine(folder,"ui"),
            CoreWebView2HostResourceAccessKind.DenyCors);
        web.FrameCreated += (_, args) =>
        {
            var frame = args.Frame;
            frame.NavigationStarting += (_, e) => {
                if (e.Uri != Url && e.Uri != "about:blank") e.Cancel = true;
            };
            frame.WebMessageReceived += async (_, e) =>
            {
                if (_disposed || e.Source != Url) return;
                int id = 0;
                string message;
                try
                {
                    message = e.TryGetWebMessageAsString();
                    if (message.Length > 65536 || message.Contains('\n') || message.Contains('\r')) return;
                    using var req = JsonDocument.Parse(message);
                    if (!req.RootElement.TryGetProperty("id",out var i) || !i.TryGetInt32(out id)) return;
                }
                catch { return; }
                await _serial.WaitAsync();
                try
                {
                    if (_disposed) return;
                    _worker ??= StartWorker();
                    using var timeout = new CancellationTokenSource(TimeSpan.FromSeconds(56));
                    await _worker.StandardInput.WriteLineAsync(message.AsMemory(),timeout.Token);
                    var response = await _worker.StandardOutput.ReadLineAsync(timeout.Token);
                    if (response == null) throw new EndOfStreamException();
                    using var json = JsonDocument.Parse(response);
                    if (json.RootElement.GetProperty("id").GetInt32() != id) throw new InvalidDataException();
                    if (!_disposed) frame.PostWebMessageAsJson(response);
                }
                catch
                {
                    StopWorker();
                    if (!_disposed)
                    {
                        try { frame.PostWebMessageAsJson(JsonSerializer.Serialize(new {
                            id, reply = new { status="error", message="战报服务未响应，请重新加载战报或检查程序文件。" }
                        })); } catch { }
                    }
                }
                finally { _serial.Release(); }
            };
        };
    }

    private Process StartWorker()
    {
        var utf8 = new UTF8Encoding(false);
        var start = new ProcessStartInfo(Path.Combine(_folder,"python","python.exe"),"-B -u probe.py")
        {
            WorkingDirectory=_folder, UseShellExecute=false, CreateNoWindow=true,
            RedirectStandardInput=true, RedirectStandardOutput=true, RedirectStandardError=true,
            StandardInputEncoding=utf8, StandardOutputEncoding=utf8
        };
        start.Environment["KM_REPORT_STORAGE"] = _state;
        var process = Process.Start(start) ?? throw new IOException();
        process.ErrorDataReceived += (_, _) => { };
        process.BeginErrorReadLine();
        return process;
    }

    private void StopWorker()
    {
        var child = _worker;
        _worker = null;
        if (child == null) return;
        try { child.StandardInput.Close(); } catch { }
        _ = Task.Run(() => {
            using (child)
            {
                try { if (!child.WaitForExit(1500)) child.Kill(); } catch { }
            }
        });
    }

    public void Dispose()
    {
        _disposed=true;
        StopWorker();
    }
}
