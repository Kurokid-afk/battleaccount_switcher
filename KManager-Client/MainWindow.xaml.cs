using System;
using System.Diagnostics;
using System.IO;
using System.Runtime.InteropServices;
using System.Threading.Tasks;
using System.Windows;
using System.Windows.Input;
using System.Windows.Interop;
using Microsoft.Web.WebView2.Core;

namespace KManager
{
    public partial class MainWindow : Window
    {
        private const string WebView2BootstrapperPath = @"Resources\MicrosoftEdgeWebview2Setup.exe";
        private static readonly TimeSpan WebView2InstallTimeout = TimeSpan.FromSeconds(120);
        private System.Drawing.Icon? _trayIcon;
        private bool _webViewInitialized;
        private ReportHost? _reports;
        private WebBridge? _bridge;
        private bool _released, _closed;
        private int _visibilityChange;
        private readonly System.Windows.Threading.DispatcherTimer _idle =
            new() { Interval = TimeSpan.FromSeconds(60) };

        [DllImport("user32.dll")]
        private static extern bool SetForegroundWindow(IntPtr hWnd);

        public MainWindow()
        {
            InitializeComponent();
            Title = AppIdentity.DisplayName;
            TrayIcon.ToolTipText = AppIdentity.DisplayName;
            ApplyResponsiveWindowSize();
            Loaded += async (_, _) => await InitializeWebViewAsync();
            IsVisibleChanged += (_, _) => UpdateActivity();
            StateChanged += (_, _) => UpdateActivity();
            _idle.Tick += ReleaseWhenIdle;
            try {
                CreateAndSetIcon();
            } catch { }
        }

        private void ApplyResponsiveWindowSize()
        {
            var workArea = SystemParameters.WorkArea;
            var width = Math.Clamp(Math.Floor(workArea.Width * 0.82), 900, 1180);
            var height = Math.Clamp(Math.Floor(workArea.Height * 0.86), 680, 780);

            if (workArea.Width < 1100 || workArea.Height < 800)
            {
                width = Math.Min(900, Math.Floor(workArea.Width * 0.94));
                height = Math.Min(720, Math.Floor(workArea.Height * 0.90));
            }

            MinWidth = Math.Min(690, width);
            MinHeight = Math.Min(470, height);
            Width = width;
            Height = height;
        }

        private void CreateAndSetIcon()
        {
            try {
                var explicitIconPath = GetExplicitIconPath();
                if (!string.IsNullOrEmpty(explicitIconPath) && File.Exists(explicitIconPath))
                {
                    using var explicitIcon = new System.Drawing.Icon(explicitIconPath);
                    _trayIcon?.Dispose();
                    _trayIcon = (System.Drawing.Icon)explicitIcon.Clone();
                    TrayIcon.Icon = _trayIcon;
                    Icon = System.Windows.Media.Imaging.BitmapFrame.Create(new Uri(explicitIconPath, UriKind.Absolute));
                    return;
                }

                var appPath = System.Diagnostics.Process.GetCurrentProcess().MainModule?.FileName;
                if (string.IsNullOrEmpty(appPath))
                    return;

                var icon = System.Drawing.Icon.ExtractAssociatedIcon(appPath);
                if (icon != null) {
                    _trayIcon?.Dispose();
                    _trayIcon = icon;
                    TrayIcon.Icon = _trayIcon;
                    Icon = System.Windows.Interop.Imaging.CreateBitmapSourceFromHIcon(icon.Handle, System.Windows.Int32Rect.Empty, System.Windows.Media.Imaging.BitmapSizeOptions.FromEmptyOptions());
                }
            } catch { }
        }

        private static string? GetExplicitIconPath()
        {
#if KM_TEST_BUILD
            return Path.Combine(AppContext.BaseDirectory, "app-beta.ico");
#else
            return null;
#endif
        }

        protected override void OnClosed(EventArgs e)
        {
            _closed=true;
            _idle.Stop();
            _reports?.Dispose();
            if (!_released) webView.Dispose();
            base.OnClosed(e);
            _trayIcon?.Dispose();
        }

        private bool Backgrounded => !IsVisible || WindowState == WindowState.Minimized;

        private async void UpdateActivity()
        {
            _visibilityChange++;
            _idle.Stop();
            if (_closed || _isExiting) return;
            if (_released)
            {
                if (Backgrounded) return;
                _released=false;
                webView=new Microsoft.Web.WebView2.Wpf.WebView2 {
                    DefaultBackgroundColor=System.Drawing.Color.FromArgb(21,23,30)
                };
                Shell.Children.Add(webView);
                _webViewInitialized=false;
                await InitializeWebViewAsync();
                return;
            }
            webView.Visibility=Backgrounded ? Visibility.Hidden : Visibility.Visible;
            if (Backgrounded) _idle.Start();
            try
            {
                if (webView.CoreWebView2 is { } core)
                    core.MemoryUsageTargetLevel=Backgrounded ? CoreWebView2MemoryUsageTargetLevel.Low :
                        CoreWebView2MemoryUsageTargetLevel.Normal;
            }
            catch (Exception) { /* Older WebView2 builds may not expose this hint. */ }
        }

        private async void ReleaseWhenIdle(object? sender, EventArgs e)
        {
            _idle.Stop();
            var generation=_visibilityChange;
            if (_released || _closed || !Backgrounded) return;
            if (webView.CoreWebView2 is not { } core || _reports?.Busy==true)
            {
                _idle.Start();
                return;
            }
            // Leave unfinished forms, temporary logins and QR flows in memory.
            string state;
            try
            {
                state=await core.ExecuteScriptAsync("""
                    (() => {
                      const app=document.querySelector('.explorer');
                      if(!app||app.inert) return 'busy';
                      const frame=app.querySelector('iframe');
                      if(frame && frame.dataset.rest!=='ready') return frame.dataset.rest || 'busy';
                      return 'ready';
                    })()
                    """);
            }
            catch { return; }
            if (_closed || _released || !Backgrounded || generation!=_visibilityChange) return;
            if (state!="\"ready\"" || _reports?.Busy==true)
            {
                if (state!="\"hold\"") _idle.Start();
                return;
            }
            _released=true;
            _reports?.Dispose();
            _reports=null;
            Shell.Children.Remove(webView);
            webView.Dispose();
        }

        private async Task InitializeWebViewAsync()
        {
            if (_webViewInitialized)
                return;

            _webViewInitialized = true;

            try
            {
                if (_bridge==null && !await EnsureWebView2RuntimeAsync())
                {
                    Application.Current.Shutdown();
                    return;
                }

                // Overlap local account initialization with browser startup.
                _bridge ??= new WebBridge();
                await StartWebViewAsync();
            }
            catch (Exception ex)
            {
                if (_closed) return;
                if (await OfferWebView2RepairAsync(ex))
                    return;

                ShowStartupError(
                    "KManager 无法启动 WebView2。请安装或修复 Microsoft Edge WebView2 Runtime，然后重启 KManager。",
                    ex);
            }
        }

        private async Task StartWebViewAsync()
        {
            var cacheDir = Path.Combine(
                Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),
                AppIdentity.AppName,
                "WebView2Cache");
            Directory.CreateDirectory(cacheDir);
            var marker = Path.Combine(cacheDir, "ui-preferences-v2");
            bool upgrade = !File.Exists(marker) && Directory.Exists(
                Path.Combine(cacheDir, "EBWebView", "Default", "Local Storage"));

            var wwwrootDir = Path.Combine(AppDomain.CurrentDomain.BaseDirectory, "wwwroot");
            var indexPath = Path.Combine(wwwrootDir, "index.html");
            if (!File.Exists(indexPath))
                throw new FileNotFoundException("KManager front-end files are missing.", indexPath);

            // Keep the runtime's GPU and memory heuristics. Opt out only on incompatible drivers.
            bool software = File.Exists(Path.Combine(AppContext.BaseDirectory, "software-rendering.flag"));
            var options = new CoreWebView2EnvironmentOptions(software ? "--disable-gpu" : "");
            var env = await CoreWebView2Environment.CreateAsync(null, cacheDir, options);
            await webView.EnsureCoreWebView2Async(env);
            if (_closed) return;
            webView.CoreWebView2.Settings.AreDefaultContextMenusEnabled = false;
            var view=webView;

            webView.CoreWebView2.ProcessFailed += (_, args) =>
            {
                if (_closed || _released || view!=webView) return;
                ShowStartupError($"WebView2 进程异常退出：{args.ProcessFailedKind}");
            };

            // Avoid the .local lookup delay on every launch. Only the old UI preferences
            // need moving. No bridge or reports are available during this step.
            const string home = "https://kmanager-ui.invalid/index.html";
            var core = view.CoreWebView2;
            core.SetVirtualHostNameToFolderMapping("kmanager-ui.invalid", wwwrootDir,
                CoreWebView2HostResourceAccessKind.DenyCors);
            string allowed = home;
            core.NavigationStarting += (_, e) => {
                if (e.Uri != allowed) e.Cancel = true;
            };
            core.NewWindowRequested += (_, e) => e.Handled = true;
            if (upgrade && File.Exists(Path.Combine(wwwrootDir, "preferences.html")))
            {
                async Task OpenPreferences(string url)
                {
                    allowed = url;
                    var loaded = new TaskCompletionSource<bool>(TaskCreationOptions.RunContinuationsAsynchronously);
                    void Completed(object? _, CoreWebView2NavigationCompletedEventArgs e) =>
                        loaded.TrySetResult(e.IsSuccess && core.Source == url);
                    core.NavigationCompleted += Completed;
                    try
                    {
                        core.Navigate(url);
                        if (!await loaded.Task.WaitAsync(TimeSpan.FromSeconds(8)))
                            throw new IOException("Preference page unavailable");
                    }
                    finally { core.NavigationCompleted -= Completed; }
                }
                try
                {
                    core.SetVirtualHostNameToFolderMapping("app.local", wwwrootDir,
                        CoreWebView2HostResourceAccessKind.DenyCors);
                    await OpenPreferences("http://app.local/preferences.html");
                    var legacy = await core.ExecuteScriptAsync("""
                        Object.entries(localStorage).filter(([k]) =>
                            ['km_theme','kmanager_help_seen_version','kmanager_expanded_groups'].includes(k)
                            || k.startsWith('avatar_'))
                        """);
                    if (legacy != "[]")
                    {
                        await OpenPreferences("https://kmanager-ui.invalid/preferences.html");
                        var saved = await core.ExecuteScriptAsync($$"""
                            (() => {
                              const entries=JSON.parse({{System.Text.Json.JsonSerializer.Serialize(legacy)}});
                              for(const [key,value] of entries)
                                if(localStorage.getItem(key)===null) localStorage.setItem(key,value);
                              return true;
                            })()
                            """);
                        if (saved != "true") throw new IOException("Could not copy preferences");
                    }
                    File.WriteAllText(marker, "1");
                }
                catch (Exception) { /* Keep the old values intact, retry on a later launch. */ }
                finally { allowed = home; }
                if (_closed) return;
                core.ClearVirtualHostNameToFolderMapping("app.local");
            }
            else if (!upgrade && !File.Exists(marker))
            {
                try { File.WriteAllText(marker, "1"); } catch (IOException) { }
            }

            webView.NavigationCompleted += (_, args) =>
            {
                if (!_closed && !_released && view==webView && !args.IsSuccess)
                    ShowStartupError($"KManager 界面加载失败：{args.WebErrorStatus}");
            };

            var reportFolder = Path.Combine(AppContext.BaseDirectory, "Reports");
            var storage = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),
                AppIdentity.AppName, "Reports");
            // Reuse the local test installation's encrypted store in place, never put it in a release.
            var project = Path.GetFullPath(Path.Combine(AppContext.BaseDirectory, "..", ".."));
            var testApp = Path.Combine(project, "战绩测试");
            if (Path.GetFileName(Path.TrimEndingDirectorySeparator(Path.GetFullPath(Path.Combine(AppContext.BaseDirectory, ".."))))
                    .Equals("outputs",StringComparison.OrdinalIgnoreCase) &&
                File.Exists(Path.Combine(testApp, "战绩测试.exe")) && Directory.Exists(Path.Combine(testApp,"private")))
                storage=Path.Combine(testApp,"private");
            if (File.Exists(Path.Combine(reportFolder,"ui","index.html")))
                _reports = new ReportHost(webView.CoreWebView2, reportFolder, storage);

            webView.CoreWebView2.AddHostObjectToScript("bridge", _bridge!);

            webView.Source = new Uri(home);
            UpdateActivity();
        }

        private async Task<bool> EnsureWebView2RuntimeAsync()
        {
            if (IsWebView2RuntimeAvailable())
                return true;

            var result = MessageBox.Show(
                this,
                "KManager 需要 Microsoft Edge WebView2 Runtime 才能显示界面。\n\n点击“确定”后将使用随程序附带的 Bootstrapper 联网下载并安装运行环境。安装完成后 KManager 会继续启动。",
                "KManager 缺少运行环境",
                MessageBoxButton.OKCancel,
                MessageBoxImage.Information);

            if (result != MessageBoxResult.OK)
                return false;

            return await InstallWebView2RuntimeAsync();
        }

        private async Task<bool> OfferWebView2RepairAsync(Exception startupException)
        {
            var result = MessageBox.Show(
                this,
                $"WebView2 运行环境启动失败，可能缺失或损坏。\n\n点击“确定”后将联网下载并尝试安装/修复 Microsoft Edge WebView2 Runtime。\n\n{startupException.Message}",
                "KManager 启动失败",
                MessageBoxButton.OKCancel,
                MessageBoxImage.Warning);

            if (result != MessageBoxResult.OK)
                return false;

            if (!await InstallWebView2RuntimeAsync())
                return false;

            try
            {
                await StartWebViewAsync();
                return true;
            }
            catch (Exception retryException)
            {
                ShowStartupError(
                    "WebView2 Runtime 已尝试安装/修复，但 KManager 仍然无法启动界面。请重启电脑后再试，或在系统应用列表中修复 Microsoft Edge WebView2 Runtime。",
                    retryException);
                return true;
            }
        }

        private async Task<bool> InstallWebView2RuntimeAsync()
        {
            var bootstrapperPath = Path.Combine(AppDomain.CurrentDomain.BaseDirectory, WebView2BootstrapperPath);
            if (!File.Exists(bootstrapperPath))
            {
                ShowStartupError("KManager 安装包缺少 WebView2 Runtime Bootstrapper，请重新下载安装包。");
                return false;
            }

            try
            {
                var startInfo = new ProcessStartInfo
                {
                    FileName = bootstrapperPath,
                    Arguments = "/silent /install",
                    UseShellExecute = false,
                    CreateNoWindow = true
                };

                using var process = Process.Start(startInfo);

                var deadline = DateTime.UtcNow + WebView2InstallTimeout;
                while (DateTime.UtcNow < deadline)
                {
                    if (IsWebView2RuntimeAvailable())
                        return true;

                    await Task.Delay(2000);
                }

                ShowStartupError("WebView2 Runtime 安装程序已启动，但暂时没有检测到安装完成。请确认网络可用，等待安装完成后重新打开 KManager。");
                return false;
            }
            catch (Exception ex)
            {
                ShowStartupError("WebView2 Runtime 联网安装失败。请确认网络可用，或手动安装 Microsoft Edge WebView2 Runtime 后再启动 KManager。", ex);
                return false;
            }
        }

        private static bool IsWebView2RuntimeAvailable()
        {
            try
            {
                var version = CoreWebView2Environment.GetAvailableBrowserVersionString();
                return !string.IsNullOrWhiteSpace(version) && !version.StartsWith("0.0.0.0", StringComparison.Ordinal);
            }
            catch
            {
                return false;
            }
        }

        private void ShowStartupError(string message, Exception? exception = null)
        {
            var detail = exception == null ? "" : $"{Environment.NewLine}{Environment.NewLine}{exception.Message}";
            MessageBox.Show(this, message + detail, "KManager 启动失败", MessageBoxButton.OK, MessageBoxImage.Error);
        }

        private void Window_MouseLeftButtonDown(object sender, MouseButtonEventArgs e)
        {
            if (e.ButtonState == MouseButtonState.Pressed)
            {
                this.DragMove();
            }
        }

        private void CloseButton_Click(object sender, RoutedEventArgs e)
        {
            this.Close(); // Will be handled by OnClosing
        }

        private bool _isExiting = false;

        internal void ShowAndActivate()
        {
            if (!IsVisible)
                Show();

            if (WindowState == WindowState.Minimized)
                WindowState = WindowState.Normal;

            Activate();

            Topmost = true;
            Topmost = false;

            var hwnd = new WindowInteropHelper(this).Handle;
            if (hwnd != IntPtr.Zero)
                SetForegroundWindow(hwnd);
        }

        private void TrayIcon_TrayMouseDoubleClick(object sender, RoutedEventArgs e)
        {
            ShowAndActivate();
        }

        private void MenuShow_Click(object sender, RoutedEventArgs e)
        {
            ShowAndActivate();
        }

        private void MenuExit_Click(object sender, RoutedEventArgs e)
        {
            _isExiting = true;
            Application.Current.Shutdown();
        }

        protected override void OnClosing(System.ComponentModel.CancelEventArgs e)
        {
            if (!_isExiting)
            {
                e.Cancel = true;
                this.Hide();
            }
            base.OnClosing(e);
        }

    }
}

