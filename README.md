# Pocket Codex 2.3.0

用 Android 手机查看 Windows 电脑上的 Codex 会话、追加指令、处理审批和下载项目文件。电脑主动建立 SSH 反向隧道，手机通过自己的 HTTPS 域名连接。手机无需直连模型服务，电脑仍需有可用的 Codex 账号和网络。

这是个人开发的实验性客户端，与 OpenAI 无隶属关系。仓库仅提供源码和配置示例，不提供公共中转服务、签名密钥或预配对的安装包。

## 组件与版本

- Windows 后台（pc）负责连接 Codex App Server、共享会话、文件传输和 SSH 隧道。后台需要在电脑端运行。
- PocketCodex 0.3.0（marketplace）是可选的本地 Codex 插件，包含手机配对和状态管理两个技能。
- Pocket 2.3.0（android）是安卓客户端。请使用自己的中转地址和签名构建 APK，不要将个人安装包或密钥提交到仓库。

## 工作方式

手机 Pocket → HTTPS 中转站 → SSH 反向隧道 → Windows Pocket → Codex App Server

- 手机与电脑之间用 AES-256-GCM 加密请求和响应。中转站仍能看到连接地址、流量和时间。
- 手机可以查看历史、折叠工作进度和命令输出，以及归档和恢复会话。会话运行中发送的消息会追加到当前轮次。
- 要在电脑和手机上同时操作，两个客户端需要连接同一个 App Server。已被其他进程占用的活动会话无法直接迁移。
- 通知依赖客户端持续接收状态。Android 暂停或终止应用时可能漏掉提醒。

## 配置自己的中转站

1. 准备有 HTTPS 证书和 OpenSSH 的 Linux 主机。在现有 Nginx HTTPS server 块内引入 [路径配置](deploy/pocket.conf)，检查配置后再加载。只需公开 HTTPS 和用于电脑连接的 SSH，转发端口 42761 应只监听主机回环地址。
2. 给电脑配置专用 SSH 账号和密钥，仅允许所需的反向转发。确认服务器指纹已在当前用户的 known_hosts 中。Pocket 使用严格主机校验和非交互式认证。
3. 在 Windows x64 安装 Node.js 22、OpenSSH 客户端，配置好 Codex。打开 PowerShell，在项目目录设置以下变量，并将示例值换成自己的配置。

```powershell
$env:POCKET_ROOT = (Get-Location).Path
$env:POCKET_RELAY_ORIGIN = 'https://relay.example.org'
$env:POCKET_SSH_HOST = 'pocket@relay.example.org'
$env:POCKET_SSH_KEY = Join-Path $HOME '.ssh\pocket_relay'
npm.cmd ci --ignore-scripts
npm.cmd test
```

HTTPS 地址不要带末尾斜杠。安卓构建和电脑运行要使用相同地址。以上环境变量只在当前终端及其子进程生效。可选的 POCKET_WORKSPACE 指向已有工作目录，默认按日期在项目的 Work 下新建会话目录。

## 构建 Android 客户端

需要 JDK 17 和 Android SDK 35。设置 JAVA_HOME 或 POCKET_JDK。将工具放在以下位置，目录内保留 SDK 的完整工具和库。

| 位置 | 内容 |
| --- | --- |
| .tools/sdk/android-15/ | Windows Build Tools 35.0.0，包含 aapt2.exe、zipalign.exe 和 lib/ |
| .tools/platform/android-35/android.jar | Android Platform 35 |
| .tools/zxing.jar | ZXing Core 3.5.3 |

执行 `npm.cmd run apk`，安装 dist 下的 APK。首次构建会在 .private 生成个人签名密钥和密码。请妥善备份，同一包名的覆盖安装需要同一签名。应用包名为 org.pocketcodex.mobile。中转域名会编入安装包，部署到其他域名需要重新构建。

## 连接与使用

1. 在配置好环境变量的终端运行 `.\Start-Pocket.cmd`，等待外网已连接。保持电脑唤醒和控制台运行。
2. 用手机 Pocket 扫描电脑显示的配对码。按 P 回车生成新二维码，按 T 回车使用文本。配对码五分钟内有效，绑定新手机会替换原手机。
3. 在另一个继承相同配置的终端运行 `.\Codex-Console.cmd` 可使用共享终端。实验性启动器 `.\Open-Codex-Shared.cmd` 依赖 Windows 商店版桌面程序的内部连接选项，兼容性随版本变化。先等独立桌面任务结束再切换。
4. 手机丢失时在电脑按 R 回车撤销授权。按 Q 会关闭服务并可能中断连接的桌面任务。

## 可选的 Codex 插件

从仓库根目录在已配置上述变量的终端执行以下命令。插件调用本地脚本，需让桌面进程继承 POCKET_ROOT 和中转配置，并能通过 PATH 找到 node.exe。保持同一份项目目录，避免建立多套配对状态。

```powershell
codex plugin marketplace add .\marketplace
codex plugin add pocketcodex@pocket-local
```

重新打开 Codex 后可在会话中说“连接手机”“检查 Pocket”“查看 Pocket 传输记录”。配对图片是五分钟有效的临时授权，请勿分享。更新命令只加载本地兼容的业务代码。解除手机绑定需要明确确认。

## 2.3.0 功能

- 支持引导和队列、按轮次创建分支、会话搜索、归档、项目分组、模型与推理档位、任务计划和代码变更。执行中的任务不支持跨 App Server 迁移。
- 支持多文件、图片和拍照上传，单文件上限 100 MiB。上传中断后可在 30 分钟内重选同一文件续传。已发送附件保留在项目目录。
- 手机支持深色模式、草稿、进度通知、连接诊断和手动压缩。额度、Skills 和用量显示取决于宿主接口。
- 网页预览允许配对手机读取项目 HTML 和指定开发端口的本机 HTTP GET 资源。用 POCKET_WEB_PORTS 指定允许的端口列表，逗号分隔，仅选择可供手机访问的开发服务。

## 数据与权限

配对设备能查看本机 Codex 历史并发起操作，只绑定自己的设备。公开版手机新任务默认请求工作区写入、按需审批。继续现有任务时请核对宿主的权限。工作区限制无法保证对话、命令输出和产物中没有敏感内容。

不要上传 .private、Work、.tools、dist、配对截图、个人配置、日志或签名材料。报告问题前请隐藏连接地址、项目路径、会话和账号信息。请在受信任的个人电脑上使用。

## 开发

`node android/build.js --ui` 只构建界面，随后运行 `node test/ui.js` 可以用虚构数据预览。单元测试使用合成数据，覆盖配对、文件访问、审批和同轮追加。

## 许可证

Pocket Codex 采用 [MIT 许可证](LICENSE)。

第三方依赖各自适用其许可证。参见 [Apache-2.0](licenses/Apache-2.0.txt) 和 [Codex 声明](licenses/Codex-NOTICE.txt)。安卓客户端内可查看打包依赖的许可信息。
