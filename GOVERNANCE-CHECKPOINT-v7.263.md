# v7.263 · 简化 YouTube 保存

## 根因与范围

- 本机 yt-dlp 的匿名请求和浏览器里的播放器是两个独立请求。截图表明前者遇到网页验证。7.262 直接在弹窗引导用户准备授权文件，遗漏了原页可能已经提供的完整音画。未提供具体视频链接，不能断定当时的页面有完整文件。
- 配套 Just Fun 7.263.0 和扩展 2.6.0。影响 YouTube 错误处理、播放器读取、弹窗以及共用的 HTTPS 传输。已核对并更新 `PENDING-ACCEPTANCE.md`。

## 变更

- 保留按单条规范链接匿名入库的首选流程。遇到网页验证、格式缺失等可尝试的失败，在原标签页核对网址、视频编号、播放器状态和时长。只读取当前点播的现成完整地址，不读取浏览器 Cookie。主动登录授权收在「更多选项」中。
- 过滤广告、标记为受限或受保护的内容、加密参数、片段和过期链接。按短边、像素、帧率、码率选择，分轨需匹配媒体标识，优先默认 M4A 音轨。支持 MP4 整片、MP4 或 WebM 视频配 M4A。仅向 FFmpeg 提供本机临时文件，复制音画轨合并，复用 MP4、尺寸、双轨时长、同片去重和保留原版的校验。
- 同源、同媒体库、同条视频的失败任务可在 10 分钟内使用一次。服务校验 Google 视频 CDN、路径、格式、重定向、公网地址、总量及长度。临时媒体 URL 不写入待导入队列或媒体库。共用下载器按文件计算偏移量，X 代理隧道仍校验目标主机。
- 无法直接取得文件时可点「复制并打开 iiiLab」。只把规范链接复制到剪贴板，打开 [iiiLab 首页](https://youtube.iiilab.com/)，由用户决定是否粘贴。没有自动转交、第三方解析接口或从外站自动入库。扩展权限未变。
- 新增专项已接入统一 CI。

## 实际验证

Windows、Node 24.19.0、Python 3.12 UTF-8、Chromium、FFmpeg、FFprobe 和 yt-dlp 2026.07.04。回归只使用隔离临时目录、模拟站点、合成媒体与虚构授权数据。

- `tests/youtube-player-v7263.py` 通过。服务下发的扩展在 Chromium 工具栏触发本机匿名失败，自动选择 640×360 分轨、合并音画并核对入库元数据。覆盖重复点击、320×180 整片、模拟缺少 yt-dlp 时使用 WebM 和 M4A、无整片、页面切换、复制规范链接、跨库保护、重放、错误来源、跳转、部分响应、长度、画质和缺音轨。剪贴板写入和新标签创建用替身核对参数。查看了深色和浅色的实际弹窗截图。
- `tests/clipper-queue-v7240.js` 通过，含播放器广告、媒体保护、非当前作品、格式选择和队列回归。
- `tests/youtube-clipper-v7260.py` 与 `tests/youtube-authorization-v7262.py` 各自的常规及 `--tool` 模式通过。真实本机工具只读取回环测试素材。Windows 文件选择模拟选择和取消。
- `tests/bilibili-clipper-v7261.py` 常规及 `--extractor --hash` 通过。另通过 `video-import-v7239.js`、`x-video-proxy-v7251.js`、`douyin-clip-v7239.js`、`x-capture-v7248.py`、`x-embed-v7249.py`、`x-clipper-v7248.py`、`web-clipper-v7233.py`、`web-quick-v7239.py`、`clipper-flow-v7239.py`、`clipper-action-v7240.py`。
- `node scripts/build.js` 通过，sourceSha256 为 `1f8b4eab6cb733642fb3bd1652c5eb27a44dededee5ca9357fb3841435e65675`。只读 `node dist/douyin.js --doctor`、`tests/release-gate-v703.py --self-test`（5/5）与 `git diff --check` 通过。

## 未验证与限制

未使用真实 YouTube 视频、账号或用户文件，未验证实际站点成功率、长片或真实系统代理下的直连、系统剪贴板写入、第三方解析下载、非 Windows 系统和全量门禁。远端 CI 不计入本机结果。若只提供[分段播放流](https://github.com/yt-dlp/yt-dlp/issues/12482)、直链受限或缺少可合并音轨，自动尝试仍可能失败。
