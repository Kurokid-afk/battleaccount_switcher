# KManager · 战网账号切换与守望先锋战报

Windows x64 桌面工具，基于 [kingkideng/KManager v2.0.1](https://github.com/kingkideng/KManager/tree/v2.0.1) 修改。当前版本为 `2.0.1-local.8`。界面截图使用模拟数据。

![账号列表与七日战绩](docs/guard-main.png)

## 使用

1. 在战网官方客户端登录自己的账号。保存登录状态前，从托盘菜单退出战网，保留登录状态，然后在 KManager 中添加账号或更新登录状态。
2. 在账号列表中点击「切换」或双击一行。切换到其他账号时，程序会先尝试正常退出战网。若无法确认已退出，请从托盘手动退出再试。
3. 标有「上次使用」的账号显示「打开」。如果战网已关闭且本地配置仍在，直接启动战网。如果战网正在运行，保留当前会话。标记依据 KManager 的操作记录，无法验证在外部手动登录的账号。战网登录过期时仍需重新验证。
4. 战报中心需要单独使用网易大神扫码，首次逐个选择绑定角色。选择记住授权后，可在授权有效期内刷新。可查看近七天快速和竞技战绩。英雄、地图、胜负和记分板取决于接口返回，维护时可能只有部分数据。

![对局记录示例](docs/guard-matchlist.png)

请只在可信电脑上管理自己的账号。战网配置、账号备份和战报授权均属于个人数据，请勿上传或分享。记住的战报授权由当前 Windows 用户的 DPAPI 保护。

## 从源码构建

在 Windows x64 上安装 .NET 8 SDK、Node.js 22.18 或更新版本、带有 Python Launcher 和 pip 的 Python 3.12 x64。运行程序需要 WebView2。首次构建需联网下载依赖。

在仓库根目录用 PowerShell 执行以下命令。先准备战报运行环境和前端，再发布桌面端。

```powershell
.\scripts\prepare-reports.ps1
npm.cmd --prefix KManager-UI ci
npm.cmd --prefix KManager-UI run build
dotnet publish KManager-Client/KManager.csproj -c Release -r win-x64 --self-contained true -o outputs/KManager-Win -p:InformationalVersion=2.0.1-local.8
```

运行 `outputs/KManager-Win/KManager.exe`。移动时保留整个目录。GitHub 的 Download ZIP 下载的是源码。

## 测试

完成前端构建后，可运行切换策略、前后端通信和模拟界面测试。

```powershell
dotnet run --project tests/PolicyChecks/PolicyChecks.csproj
node --test tests/bridge.test.mjs
npm.cmd install --prefix work/ui-check --no-save jsdom@26.1.0
node tests/ui.cjs KManager-UI/out
```

## 来源

原项目由 kingkideng 开发，保留 [MIT 许可证](LICENSE) 和[上游更新记录](CHANGELOG.md)。战报模块使用 OWStats 插件与 Overstats，详见[第三方说明](KManager-Client/Reports/NOTICE.txt)。第三方代码和素材的权利归各自权利人所有。本项目与网易、暴雪无官方关联。
