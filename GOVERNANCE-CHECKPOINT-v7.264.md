# v7.264 · YouTube 分段响应和原页接收

## 根因与证据

- 7.263 的匿名任务失败后，扩展会尝试当前播放器提供的完整地址。服务用本机 HTTPS 客户端重新请求，只有 200 且不含 Content-Range 才继续。正常的 [HTTP 206 分段响应](https://developer.mozilla.org/en-US/docs/Web/HTTP/Reference/Status/206)、403、410 和 429 都会进入同一句「直链失效或作品未开放下载」。此路径缺少原页接收能力。用户点「重试」时会重复同样的流程，选择本机授权文件一直是可选操作。
- 在旧版上，隔离测试用上述四种响应复现相同提示，连续分段和仅原页可读的合成文件均未入库。截图无法确定当时具体的 HTTP 状态。
- 用用户提供的公开链接独立检查了匿名页面和下载器。网页返回 HTTP 200，播放器状态为 `LOGIN_REQUIRED`，没有列出音视频格式。按应用参数运行本机 yt-dlp `--simulate` 返回登录验证要求，退出码 1，临时目录内没有生成文件。另用空白 Chromium 临时配置只读取一次原网页 HTML，禁用页面脚本并拦截子资源，得到 HTTP 200、同样的 `LOGIN_REQUIRED` 和 0 个格式。这只确认了匿名路径，无法代替用户当前标签页的结果。

## 改动与范围

- Just Fun 7.264.0 配合扩展 2.7.0。只为 YouTube 播放器提供的完整媒体文件支持连续字节范围。核对起止位置、总长、实收长度和响应提供的版本标识，发现缺段、重叠或版本变化就终止。不处理播放清单、加密参数或受保护视频。
- 本机收到 403、502、503 或 504 且尚未接收该轨数据时，扩展会在原文档中尝试一次相同的文件地址。只读取浏览器按[跨源访问规则](https://developer.chrome.com/docs/extensions/develop/concepts/network-requests)允许的响应，不带登录凭据，不跟随重定向。已有的其他音画轨复用。过期、限流和分段错误不会触发补取。
- 扩展在隔离环境中按需读取，每次最多传 512 KiB 文件数据，写入确认后继续。收件接口校验本机同源、媒体库、活动任务、当前轨、位置和大小，空闲超时回收。原页关闭或传输中断不发布残片。沿用成片校验与去重。没有新增扩展权限，不向外站自动提交链接。
- 弹窗区分本机、原页和匿名验证。更新 README 和 `PENDING-ACCEPTANCE.md`，传输专项加入统一 CI。没有改动阅读器、音频界面、CSS 和文件移动。

## 实际验证

Windows、Node 24.19.0、Python 3.12 UTF-8、Chromium、FFmpeg、FFprobe、yt-dlp 2026.07.04。所有入库回归仅使用隔离临时目录与合成文件。

- `tests/youtube-transport-v7264.py` 先复现旧错误，修复后通过。实际加载服务 ZIP，用 Chromium 工具栏触发，核对 206 连续接收、403 后原页可读、单独补音轨、原页同样被拒、HTTP 410/429、错位、文件变更、长度不符、错误媒体库及重放。两个整片与合成原文件逐字节相同，三个成片均通过 FFmpeg 完整音画解码。实看深浅色弹窗，另在 390×844 视口下复跑。
- `tests/youtube-player-v7263.py`、`tests/clipper-queue-v7240.js`、`npm run test:request-body` 通过。YouTube `youtube-clipper-v7260.py` 和 `youtube-authorization-v7262.py` 各自常规及 `--tool` 均通过。B 站 `bilibili-clipper-v7261.py` 常规及 `--extractor --hash` 均通过。
- `video-import-v7239.js`、`x-video-proxy-v7251.js`、`douyin-clip-v7239.js`、`x-capture-v7248.py`、`x-embed-v7249.py`、`x-clipper-v7248.py`、`web-clipper-v7233.py`、`web-quick-v7239.py`、`clipper-flow-v7239.py`、`clipper-action-v7240.py` 通过。
- `node scripts/build.js` 通过，sourceSha256 为 `38093dda2eac235a8c4b67eacd64df1a744a729c0a3bc700a1195921d54b1470`。只读 `node dist/douyin.js --doctor`、`tests/release-gate-v703.py --self-test`（5/5）、`git diff --check` 通过。门禁环境检查在 PATH 未找到 chromium，实际浏览器用例使用本机已有的 Playwright Chromium 和项目约定的兼容路径。

## 冒烟测试与限制

`tests/release-gate-v703.py --smoke --timeout 120` 首次 39/49 通过。补齐临时 PyMuPDF、tinycss2 依赖，给 Pillow 指定本机已有字体目录，测试克隆跳过 Git LFS 下载后，笔记图片、PDF 合并和本机部署复测通过。`--resume` 结果为 42/49，冒烟门禁未通过。

在修改前的 e4cb3c0 隔离副本上也复现了以下 7 项失败。

- `txt-reflow-screenshot-v700` 等待 `#jfReadMask` 超时。 `audio-batch-ui-v725` 的窄屏音频提取按钮位于视口之外。
- `css-budget-v703` 的 !important 数量超过旧预算，`css-cascade-v704` 检出 283 项被覆盖的声明。
- `windows-npm-bootstrap-v7231` 期望旧的 npm install 命令，实际为 npm ci。 `windows-crlf-build-v7232` 的临时副本缺少书籍字体清单。
- `move-folder-discovery-v729` 读取旧字段 `managedName` 失败。

未下载用户链接中的实际影片，未访问用户的登录会话、Cookie 文件或媒体库。未实测该用户原标签页、真实长片的完整传输、非 Windows 平台或全量门禁。远端 CI 未计入本机结果。原页缺少可直接读取的完整文件或站点仍要求验证时，仍可能无法保存。
