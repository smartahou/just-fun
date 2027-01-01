# v7.262 · YouTube 本机授权

## 原因与影响

- 之前的 YouTube 下载器仅允许公开档，服务与扩展都没有账号授权入口。仅凭链接可访问的「不公开列出」视频也会被过滤。
- 旧错误分类先匹配通用的「不可用」，会把「所选格式不可用」误报为需要登录。截图未提供原链接或具体站点错误，无法判定那条视频属于哪一种情况。
- 扩展 2.5.0 和本机服务 7.262.0 配套。改动涵盖弹窗、任务处理、下载器、说明和回归。已检查并更新 `PENDING-ACCEPTANCE.md`，常规专项纳入统一 CI。

## 处理

- YouTube 默认匿名保存公开和「不公开列出」的视频。分别提示登录、网页验证、授权失效、内容已移除、格式和连接错误。B 站继续仅接收公开投稿。
- 登录提示下可显式为当前视频授权。Windows 支持本机选择文件，也可使用主目录的 `JustFun-YouTube.cookies.txt`。扩展没有增加权限，不读取浏览器账号，不上传文件。授权要求同源本机写请求、同一库、同一视频及可授权的失败任务，10 分钟内单次使用，不进入自动待导入队列。选文件后可回原标签页查询任务结果。
- 只接受用户提供的 YouTube 专用 Netscape 文件，拒绝混入其他域、超限、过期和格式错误的文件。按 [yt-dlp 授权说明](https://github.com/yt-dlp/yt-dlp/wiki/Extractors#exporting-youtube-cookies) 调用本机工具。下载器可能回写 Cookie 文件，因此使用媒体库之外的任务副本，在任务结束和正常退出时清理。原文件由用户保管。
- 仍校验返回的视频编号、成片分辨率、音视频轨和时长。跳过直播、预告和受保护内容。不改变原文件保留和高清副本策略。

## 实际验证

Windows、Node 24.19.0、Python 3.12 UTF-8、Chromium、FFmpeg、FFprobe、yt-dlp 2026.07.04。仅使用隔离临时目录、模拟站点、合成视频和虚构授权数据。

- `tests/youtube-authorization-v7262.py` 常规及 `--tool` 模式通过。加载服务提供的 ZIP，使用 Chromium 工具栏触发匿名失败，展开说明、点击授权、核对入库结果。关闭再打开小窗只查询原任务，没有再次提交。真实工具模式使用回环 HTTP 音画和本地清单，验证授权条件下的音画合并、查重与不公开链接。
- 验证错误分类、无权访问、直播和受保护内容，拦截重放、错视频、缺少媒体库绑定、跨平台和额外参数。检查授权原件未修改、临时副本清理、接口响应和服务日志未返回模拟凭证。Windows 调用了 PowerShell 和 Windows Forms，模拟确认与取消，验证中文文件名。另检查了深浅色弹窗、授权说明和选择入口。
- `tests/youtube-clipper-v7260.py` 常规及 `--tool`、`tests/bilibili-clipper-v7261.py` 常规及 `--extractor --hash` 通过。
- `tests/clipper-queue-v7240.js`、`tests/video-import-v7239.js`、`tests/x-video-proxy-v7251.js`、`tests/douyin-clip-v7239.js` 通过。
- `tests/web-clipper-v7233.py`、`tests/web-quick-v7239.py`、`tests/clipper-flow-v7239.py`、`tests/clipper-action-v7240.py`、`tests/x-capture-v7248.py`、`tests/x-embed-v7249.py`、`tests/x-clipper-v7248.py` 通过。
- `node scripts/build.js` 通过，sourceSha256 为 `a273942da17bb102d3c8d2e24b9be4157f00ffe8822af6018a5621675b83d26d`。`node dist/douyin.js --doctor` 正常退出，`tests/release-gate-v703.py --self-test` 通过 5/5，`git diff --check` 通过。

## 未验证与限制

未接触真实账号、授权文件或用户媒体，未用真实 YouTube 链接下载，未操作实体系统选择框、实测站点验证或真实长片，未验证异常断电后的临时副本清理、非 Windows 系统和全量门禁。远端 CI 未计入本机结果。账号访问权、站点验证、网络和本机工具版本均会影响最终可用性及画质。
