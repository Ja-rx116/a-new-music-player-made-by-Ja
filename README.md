# Lunaria · 音乐与日常

**1.3.0 开源版**　把自己的歌曲、歌单、专注计时和一周日程放在同一个播放器里。填一个昵称就能进入，不需要注册、密码或激活码。

![海风小站，Lunaria 的默认背景。海边铁路上的列车与云层](assets/seaside.png)

## 先听一首自己的歌

1. [下载源码 ZIP](https://github.com/Ja-rx116/a-new-music-player-made-by-Ja/archive/refs/heads/main.zip)，完整解压，保留子目录。
2. 用近期版本的 Edge 或 Chrome 打开根目录的 **index.html**。输入昵称，在「我的音乐」中导入一个本地文件或文件夹。
3. 点击歌曲播放。可以收藏、加入歌单，或在「设置」里切换背景。空格暂停或继续，左右方向键切歌，Ctrl / ⌘ + K 聚焦搜索框。

仓库不提供歌曲、歌词、平台账号或安装程序。浏览器是否能播放特定格式取决于系统和解码器。请始终保留原始文件。

## 选择运行方式

| 方式 | 启动方法 | 数据位置与能力 |
| --- | --- | --- |
| 浏览器 | 打开 `index.html`，或构建单文件 HTML | IndexedDB 保存导入的媒体副本和歌单，站点存储保存日程等偏好。可导出歌单信息。联网只打开所选网站的搜索页 |
| Electron 桌面 | `npm install` 后运行 `npm start` | 默认在系统音乐目录下的 `Lunaria/` 管理音乐，可切换文件夹。可选装媒体组件 |
| Windows 本机网页 | 安装桌面依赖后运行 `npm run web` | 服务绑定 `127.0.0.1`，与桌面版共用歌曲和歌单。保留启动窗口，关闭后服务停止 |

浏览器存储可能随浏览器配置、文件路径和站点数据清理而改变。桌面版的 `Tracks/` 是导入副本，`Downloads/` 存放获准保存的媒体，`Lunaria.json` 记录歌单、收藏和播放信息。桌面版与网页的日程和部分设置分别保存。昵称用于本地显示，多人共用设备时不能隔离资料。

## 开发与验证

以下命令在仓库根目录执行。浏览器单文件构建只用 Python 标准库。开发环境可使用 Python 3.12、Node.js 24 与 npm。

```sh
python -X utf8 scripts/browser.py
node --test tests/http.test.js tests/search.test.js
```

生成的 `dist/Lunaria-1.3.0.html` 包含前端和背景，复制这一份即可离线播放本地音乐。安装 npm 依赖后，`npm run test:browser` 会用自制静音片段检查导入、歌单、播放、背景加载和刷新后恢复。

### 可选媒体组件

本地听歌无需 Python 媒体后端。若具备来源授权并需要媒体解析与转码，先准备同目录下的 FFmpeg 与 FFprobe，再安装锁定的 Python 依赖。下面在 Windows PowerShell 中演示，要求对应命令已在 PATH 中。

```powershell
python -X utf8 scripts/dependencies.py
$env:LUNARIA_PYTHON = (Get-Command python).Source
$env:LUNARIA_FFMPEG = (Get-Command ffmpeg).Source
npm start
```

使用其他系统时把这两个环境变量设为相应可执行文件的绝对路径。可选组件安装在 `.cache/vendor/`。桌面版运行 `npm start -- --lunaria-check` 可在临时资料目录中自检。此测试需要上述组件和支持 MP3 编码的 FFmpeg。

Windows x64 上的 `npm run dist:win` 与 `npm run dist` 分别是 Windows 和 macOS 的本地打包脚本，需 Python、pip、curl 和 tar，并从锁定地址获取构建工具。输出位于 `dist/`。脚本不提供发行者签名或公证。此次开源没有重做安装程序和 macOS 真机验收，二次分发前请先阅读[第三方说明](THIRD_PARTY_NOTICES.md)。

## 联网、隐私与版权

- 输入文字只做本地筛选。在搜索框按回车或主动打开平台时会请求确认。桌面和本机网页的跨站搜索会向 QQ 音乐、哔哩哔哩、网易云音乐和抖音发送关键词，并尝试解析匹配链接。手动解析会访问目标站点及其相关服务。平台可能限制请求或更改接口，项目与这些平台无隶属或背书关系。
- 剪贴板由用户按键触发读取。请勿粘贴带凭据、私人令牌或私密信息的链接。不要分享本机网页的会话地址。播放记录、昵称、文件路径、日程和媒体任务可能保存在本机，请按个人需要管理备份与清理。
- 请仅处理自己创作、明确获准或依法可用且平台允许处理的内容。公开可访问、可试听或已购买，不自动表示可以下载、转码或再传播。请勿规避登录、付费、会员、地区或 DRM 等访问限制。界面确认无法代替授权核验。相关法律可参阅[国家版权局公布的《中华人民共和国著作权法》](https://www.ncac.gov.cn/xxfb/flfg/flfg_532/202103/t20210309_50530.html)。
- 本仓库中作者有权许可的源码、文档及随附项目资源采用 [MIT 许可证](LICENSE)。使用、修改、商用和分发时，请按许可保留版权与许可声明。外部组件、平台商标及用户导入的内容分别适用各自权利和条款。软件按原样提供。

反馈问题可在 [Issues](https://github.com/Ja-rx116/a-new-music-player-made-by-Ja/issues) 注明版本、系统和最短复现步骤。权利问题请指出具体文件与权利依据。请先移除真实歌单、会话地址和私密资料。
