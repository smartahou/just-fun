# v7.266 · YouTube 原始分片保存

## 现场与根因

在 Windows Chrome 测试一条可正常播放的公开长视频。本机匿名下载遇到验证，播放器只给出 1080p 播放流，360p 整文件在本机和原页均返回 HTTP 403。此前的整文件接收流程无法使用播放器分段加载的高画质音画。

实机还暴露出两处差异。指定从头播放时，站点仍可能恢复到上次观看位置。其次，播放器拿到了完整的 268 个 WebM Cluster，却省略了末尾 4,705 字节的 Cues 索引，原 Segment 仍计入该长度，FFprobe 因此报告文件提前结束。

## 实现与范围

- 服务 7.266.0、扩展 2.9.0。保留原下载流程。在桌面版普通视频页右键水滴，或在部分失败提示中主动选择「分段保存」。不增加扩展权限。当前标签临时静音并从头加载，发现续播跳转后只尝试一次从零重开。弹窗可重看进度、停止传输。
- 只处理指定主播放器收到的未加密音画。分段路径不读取登录凭证，不录屏、录音或转码，不向第三方解析站提交链接。按轨道和偏移分块交给本机服务，限制在途队列和总量（8 GiB），无输入超时、取消或失败则清理临时数据。
- 只在有限长度 WebM 的索引引用指向文件末尾、各个 Cluster 边界完整时修正临时文件外层长度。校验初始化段、轨道、时间连续性、首尾覆盖和音画长度，再用 FFmpeg 的 `-c copy` 封装 MP4。缺段、加密、混轨或未通过校验时不入库。
- 此入口用于有权保存的未加密公开点播。需要 FFmpeg 和 FFprobe。保持该视频页和一个本机媒体库打开。期间不要拖动或换片，可能影响站点观看进度。画质受网页实际加载档位限制。

## 执行证据

- 现场验证与合成回归分开。用用户指定的公开长视频，在独立本机库先验证接收与合并。再在 Chrome 加载项目扩展，从右键菜单发起，实看进度、完成提示和另一空库自动从 0 到 1。原视频标签保持暂停。未修改用户日常库。
- 两次结果均为 378,811,587 字节，整文件 SHA-256 相同。FFprobe 报告 AV1 1920×1080 30 fps、Opus，音画均从 0 开始，时长分别为 2679.033333 和 2679.074 秒。FFmpeg 带 `-xerror` 对成片完整解码通过。逐包比对 133,954 个 Opus 包一致，80,371 帧 AV1 在扣除封装移去的两字节 temporal delimiter 后载荷一致。媒体库数据和尾部 1,024 字节 Range 读取（206）通过。
- 新增 `tests/youtube-parts-v7266.py` 和 `tests/youtube-fragments-v7266.py`（普通及 `--hash`）通过，并加入统一 CI。覆盖 Chromium 扩展弹窗、续播、停止、无整文件、分轨上传、无转码合并、索引缺失及损坏、跨库和来源校验、限额、缺段、去重、回读与完整解码。
- YouTube 相关回归通过：`youtube-response-v7265.js`、`youtube-transport-v7264.py`、`youtube-player-v7263.py`、`youtube-clipper-v7260.py` 和 `youtube-authorization-v7262.py`（后两项各含普通及 `--tool`）。
- 其他回归通过：`bilibili-clipper-v7261.py`（普通及 `--extractor --hash`）、`clipper-queue-v7240.js`、`video-import-v7239.js`、`x-video-proxy-v7251.js`、`douyin-clip-v7239.js`、`x-clipper-v7248.py`、`web-clipper-v7233.py`、`clipper-action-v7240.py`、`web-quick-v7239.py`、`clipper-flow-v7239.py`、`npm run test:request-body`、`node dist/douyin.js --doctor`、`release-gate-v703.py --self-test`。
- `node scripts/build.js` 通过。sourceSha256 为 `c0bd04e1d1b1b7ec83c4bc4fbf1a857153dea9736cc58bd69ea6c4d14897993f`。

## 验证边界

实站验证为一条长视频的右键入口。失败后点击弹窗的路径用隔离素材验证。未实测其他浏览器、其他实站视频、低内存设备、接近容量上限的文件，未逐分钟人工观看或运行全量门禁。测试结束时 Chrome 对媒体库标签显示约 1.2 GB 的内存提示，未做归因或峰值分析。分段入口不支持 Shorts、直播、付费或加密内容。
