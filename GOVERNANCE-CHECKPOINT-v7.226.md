# Just Fun v7.226 · 《碎片重组》

## 目标和约束

项目此前没有随仓库提供的宣传片或演示入口。原片为 117,832,822 字节，超过 GitHub 普通 Git 单文件限制。GitHub Markdown 渲染实测会移除手写的 video 元素，直接粘贴仓库 MP4 地址只生成链接。应用启动后会整理媒体目录，不能直接指定仓库素材目录。

## 交付与影响

- [原片](assets/demo/just-fun-trailer.mp4) 使用单文件 Git LFS 规则，原始 SHA-256 为 `5e84d5cd4c2ead4e797069e8fe77d4e54af093792aa69bf90e987354fe72b34c`。保留原文件及其音视频流。
- 使用 FFmpeg 双遍编码生成 1280 × 720、30 fps 的 [轻量副本](assets/demo/just-fun-preview.mp4)，H.264 / AAC，保留完整 1740 帧，启用 faststart。文件 9,584,760 字节，随普通 Git 检出。同一副本通过该仓库的 GitHub 附件上传入口供 README 内嵌播放。
- [演示命令](scripts/demo.js) 在临时目录中隔离媒体副本、工作目录和 HOME。优先使用原片，检出 LFS 指针时回退到轻量版。子进程关闭后清理临时库。未改变日常启动、媒体处理和应用打包逻辑。
- [素材和隔离测试](tests/demo-v7226.js) 已接入主 CI。对正式素材只读校验，改写副本测试使用临时替身。

## 实际验证

Windows，Node 24，Python 3.12，PYTHONUTF8=1。

- 核对下载目录原件与仓库原片 SHA-256 相同。原片 LFS 对象上传成功。FFprobe 核对两版流信息，FFmpeg 完整解码轻量版通过。
- GitHub Markdown API 对整份 README 返回带 controls 的 video 元素，实际视频分段请求返回 206、video/mp4，总长度与轻量版相符。
- `npm run test:demo` 在完整仓库和只含 LFS 指针的模拟检出目录均通过。用 Chromium 分别启动两个隔离演示库，确认各只有一张视频卡片，播放 1080p 和 720p，跳至第 51 秒后均继续播放。首次验收脚本未关闭控制管道，等待退出超时。关闭测试管道后两次模拟 SIGINT 均退出 0 并核对临时库已清理。
- 通过 `npm run test:deploy-deps`、browser-preview、video-cover-v7225、`node --check scripts/demo.js`、`node scripts/build.js`、`node --check dist/douyin.js` 和 `git diff --check`。`tests/run-all.py --check-plan` 仅校验批次。
- 构建报告 sourceSha256 和 dist/douyin.js 的 SHA-256 均为 `2f87e9e51b51989799e9e1b9d88628d2f91295a489e3c8d9ec9394c5611e93f3`。与 v7.225 相同，宣传片未嵌入应用程序。

## 未验证

未运行全量发布门禁，未测其他浏览器内核或实体移动设备。未使用日常媒体库。
