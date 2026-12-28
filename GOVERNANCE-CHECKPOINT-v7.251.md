# v7.251 · X 视频下载停在 0.0 MB 后超时

## 复现与原因

扩展已选到 3840×2160、25,128 kbps 的公开 MP4。浏览器能经 Windows 当前用户启用的本机 HTTP 代理打开预览，本机服务的 `node:https` 下载请求却始终直连，20 秒未收到响应就超时。用同一视频地址做 HEAD 对照，直连等到探测脚本的 21 秒截止仍未收到响应，走本机代理约 250 毫秒返回 HTTP 200。

## 改动与影响

- 在 `src/server/45c-video-import.js` 中，仅在下载 X 视频时读取 Windows 当前用户的手动代理和例外列表。支持统一设置或 HTTPS 对应的本机 HTTP 代理。地址仅接受回环 IP 或 localhost 和有效端口，不接受网页与扩展传入的代理。没有匹配设置或命中例外时沿用原连接方式。
- 每次跳转仍核对域名、路径和附件编号。先检查所有 DNS 结果均为公网地址，再向本机代理提交所选 IP 和 443 端口。隧道内使用原域名进行 TLS 证书校验并发送 HTTP 请求。代理拒绝、等待响应超时、取消时释放连接。X 视频在建立连接时超时会提示检查网络与系统代理。
- 保留原选档、体积和累计传输上限、MP4 完整性检查、分辨率检查、临时文件清理与去重。未调整抖音下载、网页导入、浏览器权限、系统代理设置或媒体库格式。扩展仍为 2.2.2，更新本机服务后需重启该服务。
- 更新版本、使用说明、待实机验收项和统一 CI 的测试清单。

## 已执行验证

Windows、Node 24、Python 3.12 UTF-8，回归使用隔离临时目录和合成素材。`node scripts/build.js` 通过，`sourceSha256` 为 `38e7810deb7dc6ccf65995a257331993883fff0a10b9cff23f79f72cde952210`。

- 通过真实公开预览定位上述视频。诊断脚本加载正式下载模块，将 GET 改为 HEAD，经过当前用户代理设置读取、公网地址校验、CONNECT 和 TLS，约 285 毫秒收到 HTTP 200，证书校验通过，类型为 video/mp4，长度为 211,346,831 字节。耗时仅代表本次响应头探测。
- 新增 `tests/x-video-proxy-v7251.js`，用本地 CONNECT 代理、临时证书与 FFmpeg 生成的 4K MP4 验证完整写入、文件逐字节一致、尺寸、Host 和 SNI、代理请求不含媒体路径与参数、混合私网解析拒绝、非受信证书、代理 407、连接超时和取消后的套接字释放。扩充视频导入用例，检查代理和例外解析、拒绝异常配置、抖音不读取代理。
- 另用临时脚本将合成样片用 MP4 free 区块填充至 211,346,831 字节，返回响应头后延迟发送正文。完整传输后字节逐一比对一致，解析尺寸为 3840×2160。
- tests 下专项及扩展回归通过。运行了 `x-video-proxy-v7251.js`、`video-import-v7239.js`、`web-fetch-v7231.js`、`x-embed-v7249.py`、`x-capture-v7248.py`、`clipper-queue-v7240.js`、`x-clipper-v7248.py`、`douyin-clip-v7239.js`、`clipper-action-v7240.py`、`clipper-flow-v7239.py`、`web-clipper-v7233.py`。
- 相关回归通过。运行了 `web-quick-v7239.py`、`web-article-v7231.js`、`web-extract-v7233.js`、`web-snapshot-v7231.py`、`web-versions-v7233.py`、`web-library-v7233.py`、`web-reader-v7231.py`、`web-links-v7233.py`、`request-body-v7164.js`、`write-origin-and-instance-lock-v7152.py`。
- `node dist/douyin.js --doctor` 报告只读且未触碰媒体目录。`py -3.12 -B tests/release-gate-v703.py --self-test` 通过 5/5。隔离服务返回的扩展包与上一版 2.2.2 逐字节一致，10 个文件逐一核对通过，ZIP 的 SHA-256 为 `a98ac23ebda3b208b5eb789f2405fd9e26c6dbabc103dc2a13a56982ce32cba3`。

## 验证边界

真实地址仅探测响应头，未下载原视频正文、写入用户媒体库或中断正在运行的服务。未在用户常用 Chrome 或 Edge 中验证该视频完整入库和播放。未运行历史全量门禁。不支持 PAC、SOCKS、远程代理或代理认证。
