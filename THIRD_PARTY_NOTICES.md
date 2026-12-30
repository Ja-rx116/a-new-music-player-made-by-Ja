# Lunaria 1.3.0 · 来源与分发说明

## 仓库实际包含的内容

| 文件 | 来源与许可 |
| --- | --- |
| 播放器前端、Electron 集成、构建及测试代码 | [项目 MIT 许可](LICENSE)。这是基于 Lunaria 1.3.0 最终交付源代码整理的公开版本，移除了试用码，增加了联网确认，第三方运行时改为按需安装 |
| `media_backend/mediagrab/` | MediaGrab 的适配代码，保留 [MediaGrab contributors 的 MIT 许可](media_backend/LICENSE)。包含 JSON 行通信、目录与任务管理，不含其第三方 vendor 目录 |
| `assets/`、图标、日常短句 | 海风小站背景由 AI 辅助生成，保留了[生成说明](assets/artwork.md)。其他背景为项目内 SVG，图标生成逻辑见 [icon.js](scripts/icon.js)。项目许可仅覆盖有权授予的部分，不承诺生成内容具有独占性 |

仓库没有随附歌曲、唱片封面、外部字体包、用户媒体库、登录资料、构建缓存、安装包或历史云测试材料。

## 开发与运行时另行取得的组件

| 组件 | 用途与上游信息 |
| --- | --- |
| [Electron](https://github.com/electron/electron/blob/main/LICENSE) 45.8.2 | 桌面外壳，MIT。分发时还需核对 Electron 包内的 Chromium 及第三方通知 |
| [CPython](https://docs.python.org/3/license.html) 与 [python-build-standalone](https://github.com/astral-sh/python-build-standalone) | 媒体处理环境。核对具体构建随附的 Python 及其他组件许可 |
| [yt-dlp](https://github.com/yt-dlp/yt-dlp#licensing) 2026.12.12 | 解析授权链接。锁定的 Python wheel 标注 Unlicense。不同发行物可能包含其他许可的代码 |
| [PySocks](https://github.com/Anorov/PySocks/blob/master/LICENSE) 1.7.1 和 [certifi](https://github.com/certifi/python-certifi/blob/master/LICENSE) 2026.11.20 | 网络与证书支持。分别保留 BSD 类许可及 MPL-2.0 通知。可选依赖的下载摘要见 [requirements.txt](requirements.txt) |
| [FFmpeg 与 FFprobe](https://ffmpeg.org/legal.html) | 独立命令行进程。许可取决于实际构建配置，可能适用 LGPL 或 GPL 等条款，项目 MIT 许可不覆盖它们 |
| 构建辅助程序 | Windows 打包使用 7-Zip、NSIS、rcedit 等。macOS 打包还使用 Go、go-dmg-writer 和 apple-codesign。脚本会在构建缓存中调整 DMG 写入工具以保留文件模式和链接 |

下载地址与 SHA-256 见 [Windows 构建清单](scripts/win.lock.json)和 [macOS 构建清单](scripts/runtime.lock.json)。摘要用于核对文件完整性，不是再分发许可。

## 发布二进制文件前

逐项记录实际打入成品的版本、来源和构建参数，核对依赖与编解码器的分发条件，保留许可、署名和所需修改说明。按相应许可准备与二进制匹配的完整对应源码和构建材料或其他合规提供方式，并测试获取路径。不能只附一个通用的上游首页。涉及商标、专利、客户素材或跨地区发行时，应另行审核。未能完成这些检查时，请只分享已审查的源码。
