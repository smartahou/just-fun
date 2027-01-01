# v7.261 · B 站分 P 收藏

## 原因与处理

- 原有本机下载器只识别 YouTube。B 站同一投稿的多个分 P 共用 BV 号，同一集还可能有 AV 和 BV 两种链接。仅靠投稿号会合并不同集，按原始链接则会重复入库。
- 扩展 2.4.0 沿用工具栏和站内右键菜单，提取普通投稿编号与分 P，去掉追踪与时间参数。无效或歧义分 P 直接报错。保留专栏、动态正文和选段收藏。未增加常驻站点权限。
- 本机只接受编号和严格一致的规范链接。按 yt-dlp 的 [B 站解析规则](https://github.com/yt-dlp/yt-dlp/blob/2026.07.04/yt_dlp/extractor/bilibili.py#L757-L800) 核对返回的 BV 和分 P。AV 链接先核对旧归档编号，再用解析出的 BV 和分 P 去重与保存。卡片「在 B 站打开」回到对应一集。
- B 站与 YouTube 共用本机下载、进度、校验与发布流程。优先选可取得的高分辨率音画，保留原有文件。限定单条公开点播，不读取浏览器 Cookie、个人下载器配置或插件，成片上限 8 GiB，下载合并限时 2 小时。
- 已更新使用说明和 `PENDING-ACCEPTANCE.md`。统一 CI 新增常规离线专项，无需安装 yt-dlp。

## 实际验证

Windows、Node 24.19.0、Python 3.12 UTF-8、Chromium、FFmpeg、FFprobe，全部使用隔离目录与合成素材。

- `tests/bilibili-clipper-v7261.py` 常规模式和 `--extractor --hash` 模式均通过。后者使用 yt-dlp 2026.07.04 的 B 站解析器，替换网页和接口响应，用回环服务提供两集不同的合成画面。实际取 640×360 视频和独立音频，跳过码率更大的 320×180 档，核对合并后音轨、时长、播放和两集解码画面哈希。
- 从服务 ZIP 加载扩展，在 Chromium 触发工具栏操作，验证第 2 P、AV 重复链接、另存第 1 P、移动端链接、作者和回到原分 P。验证错误稿件、错集、受限、HTTP 412、额外直链、残留目录。另在 390×844 窗口检查回原页与播放，查看浅色与深色弹窗截图。
- `tests/clipper-queue-v7240.js` 通过，涵盖 B 站右键、离线队列、无痕、旧服务和歧义链接。另通过 `tests/video-import-v7239.js`、`tests/x-video-proxy-v7251.js`、`tests/douyin-clip-v7239.js`。
- `tests/youtube-clipper-v7260.py` 常规模式与 `--tool` 均通过。`tests/web-clipper-v7233.py`、`tests/web-quick-v7239.py`、`tests/clipper-flow-v7239.py`、`tests/clipper-action-v7240.py`、`tests/x-capture-v7248.py`、`tests/x-embed-v7249.py`、`tests/x-clipper-v7248.py` 通过。
- `node scripts/build.js` 通过，sourceSha256 为 `35cfd922a158126bcb6749e776ff2025d5928123a95948bce156dc4f3d99fcd7`。`node dist/douyin.js --doctor` 正常退出，`tests/release-gate-v703.py --self-test` 通过 5/5，`git diff --check` 通过。

## 边界与未验证

未连 B 站或 YouTube 实站下载，未使用真实用户媒体，未验证真实长视频、代理链路、实体 Chrome / Edge、8 GiB 实传或两小时等待。公开可取得的清晰度受站点、网络及工具版本影响，可能低于登录档。未提供批量抓取、番剧、直播、付费或受保护内容下载。未跑全量门禁及全部历史用例，未将远端 CI 计入本机测试。
