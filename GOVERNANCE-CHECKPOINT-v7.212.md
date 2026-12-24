# Just Fun v7.212 · 视频 AI 降噪按需开启

## 原因与修改

旧版将适中、强力 AI 降噪和其他增强选项一起写入视频配置。手动选择降噪或使用人声清晰预设后，播放下一条、刷新页面及进入画中画都会读取这个配置，自动启动 RNNoise。

- 读取和保存视频配置时剔除 AI 档位，旧配置直接生效，无需清理浏览器数据。独立音频、轻度噪声门、增益、智能音量和人声 EQ 沿用原来的偏好。
- 手动开启的 AI 档位只随当前播放器生效，调整音量、暂停续播及同一视频转入画中画时保留。切换视频和关闭时清除，复用全屏或小窗播放器前释放降噪节点并使未完成的加载失效。
- 仅修改客户端音频配置和播放生命周期。未改变音频算法、后端、媒体文件或清空逻辑。检查了 PENDING-ACCEPTANCE.md，保留原有条目。

## 实际验证

Windows，Node 24.19.0，Python 3.12，PYTHONUTF8=1，隔离目录与合成素材。

- 扩展主 CI 已包含的 `tests/audio-enhancement-browser-v7183.py`。旧版载入强力 AI 配置后，首次打开面板时关闭断言失败。修改后 Chromium 专项通过，验证旧设置不加载 RNNoise、独立音频保留、手动启用两档 AI、续播、普通切换及返回、转入小窗并切换、使用人声清晰预设后关闭重开。原有信号测量、静音及增强释放检查通过。
- `node tests/audio-enhancement-v7182.js`、`npm run test:pip-queue`、`node tests/hls-teardown-v7149.js` 通过。
- Chromium 回归通过，包括 `feed-session-isolation-v721`（25 项）、`fullscreen-progress-v731`（26 项）、`pip-rate-v765`、`pip-aspect-v7207`、`pip-immersion-v7175`。
- `node scripts/build.js`、`node --check dist/douyin.js` 和 `git diff --check` 通过。构建报告 sourceSha256 与本地文件一致，为 `2bdf841e29ce4bf8b34134577e42e0f9392bc11dcd5406ed7b8d5e956066427c`。

## 未验证

未使用私人媒体进行试听，未验证系统级画中画窗口内的主观听感或 Safari。未运行历史全量门禁。
