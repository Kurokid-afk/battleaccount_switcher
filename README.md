# KManager · 战网账号切换与守望先锋战报

Windows x64 桌面工具，基于 [kingkideng/KManager v2.0.1](https://github.com/kingkideng/KManager/tree/v2.0.1) 修改。当前版本为 `2.0.1-local.14`。界面截图使用模拟数据。

[下载 Windows x64 完整绿色版](https://github.com/Kurokid-afk/battleaccount_switcher/releases/download/v2.0.1-local.14/KManager-v2.0.1-local.14-win-x64.zip) · [发布说明](https://github.com/Kurokid-afk/battleaccount_switcher/releases/latest)

![账号列表与七日战绩](docs/guard-main.png)

## 覆盖升级

从托盘退出 KManager。将完整 ZIP 解压到原 `KManager-Win` 的上一级，合并文件夹并替换同名程序文件。不要删除旧目录，也不要嵌套第二层 `KManager-Win`。

绿色版不含账号、分组、战网登录状态和战报授权。账号记录位于 `%LOCALAPPDATA%\KManager\Data`，战报默认位于 `%LOCALAPPDATA%\KManager\Reports`。仍在使用早期独立战报测试版的用户请保留原安装位置和测试版的 `private` 目录。升级前建议在本机备份个人数据。已过期的战网登录或第三方授权仍需重新验证。

## 界面和后台占用

首次从旧版升级时，会尝试复制主题、分组展开状态、引导设置和旧版头像。之后直接加载本机页面，减少启动等待。原有设置不会被删除。

顶部切换账号管理和战报中心。左侧可以直接打开上次使用的战网账号。七日概览使用常用英雄头像。切页、弹窗、战绩条和头像支持短动画，并遵循系统减少动画设置。

单击或双击 KManager 的托盘图标即可恢复管理窗口。隐藏或最小化时暂停战报轮询。短时间返回可复用原窗口。持续约 60 秒后，空闲窗口会释放 WebView2 和战报子进程，再次打开时重建界面。临时授权、扫码和未完成的操作可能延迟释放。重新打开会优先加载本机账号，再刷新战报。

## 使用

1. 在战网官方客户端登录自己的账号。保存登录状态前，从托盘菜单退出战网，保留登录状态，然后在 KManager 中添加账号或更新登录状态。
2. 在账号列表中点击「切换」或双击一行。切换到其他账号时，程序会先尝试正常退出战网。若无法确认已退出，请从托盘手动退出再试。
3. 标有「上次使用」的账号显示「打开」。如果战网已关闭且本地配置仍在，直接启动战网。如果战网正在运行，尝试将主窗口从后台、最小化或系统托盘恢复到前台，保留当前登录。若战网收进托盘后没有可用的主窗口，KManager 会尝试通过对应的战网启动器唤醒窗口，10 秒内最多请求一次。若战网允许多开，可能会出现额外窗口。若 Windows 未允许切到前台，可点击托盘中的战网图标。标记依据 KManager 的操作记录，无法验证在外部手动登录的账号。战网登录过期时仍需重新验证。
4. 战报中心需要单独使用网易大神扫码，首次逐个选择绑定角色。选择记住授权后，可在授权有效期内刷新。可查看近七天快速和竞技战绩。英雄、地图、胜负和记分板取决于接口返回，维护时可能只有部分数据。

![对局记录示例](docs/guard-matchlist.png)

### 如何识别胜负与英雄

启动和手动「刷新全部」会查询所有已授权角色。窗口可见且战报空闲时，约每 3 分钟检查一个角色的四种模式。优先上次使用的国服账号，每四轮留一轮给其他角色。未匹配到上次使用的账号时轮询全部角色。查看对局、扫码和管理授权时暂停，自动查询失败后约 10 分钟重试。

已授权角色通过本人的资料卡读取对局，无需公开昵称搜索。打开列表时自动加载至多八页，点击单局查看换人、时长和记分板。此查询方式参考 [Watch Overwatch 数据模型](https://github.com/kcn-judu/watch-overwatch/blob/main/docs/data-model.md)。

程序优先使用逐局记录。缺少逐局字段时，它会按角色和模式对比相邻的七日战报。若明细完整、没有旧局滚出，且只新增一局，可从胜负平的变化和常用前三英雄的出场次数变化推测这一局。多局结果一致时也能推测胜负。推测有单独标记，可能遗漏不在前三的英雄，无法唯一判断的项目留空。英雄胜率不用于推测出场。

勾选记住授权会同时在本机单独加密保存对比记录。取消记住或移除角色会清除对应记录。临时授权仅在当前会话中对比。

请只在可信电脑上管理自己的账号。战网配置、账号备份和战报授权均属于个人数据，请勿上传或分享。记住的战报授权由当前 Windows 用户的 DPAPI 保护。

## 从源码构建

在 Windows x64 上安装 .NET 8 SDK、Node.js 22.18 或更新版本、带有 Python Launcher 和 pip 的 Python 3.12 x64。运行程序需要 WebView2。首次构建需联网下载依赖。

在仓库根目录用 PowerShell 执行以下命令。先准备战报运行环境和前端，再发布桌面端。

```powershell
.\scripts\prepare-reports.ps1
npm.cmd --prefix KManager-UI ci
npm.cmd --prefix KManager-UI run build
dotnet publish KManager-Client/KManager.csproj -c Release -r win-x64 --self-contained true -o outputs/KManager-Win -p:InformationalVersion=2.0.1-local.14 -p:IncludeSourceRevisionInInformationalVersion=false -p:DebugType=None -p:DebugSymbols=false
```

运行 `outputs/KManager-Win/KManager.exe`。移动时保留整个目录。GitHub 的 Download ZIP 下载的是源码。

## 测试

完成前端构建后，可运行切换策略、前后端通信和模拟界面测试。

```powershell
dotnet run --project tests/PolicyChecks/PolicyChecks.csproj
node --test tests/bridge.test.mjs
py -3.12 -B tests/report_history.py
.\outputs\KManager-Win\Reports\python\python.exe -B tests/own_report.py
npm.cmd install --prefix work/ui-check --no-save jsdom@26.1.0
node tests/ui.cjs KManager-UI/out
```

## 来源

原项目由 kingkideng 开发，保留 [MIT 许可证](LICENSE) 和[上游更新记录](CHANGELOG.md)。战报模块使用 OWStats 插件与 Overstats，详见[第三方说明](KManager-Client/Reports/NOTICE.txt)。第三方代码和素材的权利归各自权利人所有。本项目与网易、暴雪无官方关联。
