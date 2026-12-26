# v7.235.1 · 阅读器强制颜色回归

## 根因和影响

[v7.235 主 CI 日志](https://github.com/smartahou/just-fun/actions/runs/51936195882/job/160576172223) 在 `tests/reader-glass-v7223.py` 的行内变量断言失败。强制颜色的 CSS 已让阅读器标题、工具和页码栏停用背景滤镜，`matchMedia` 的 change 回调随后才清理 SVG 和行内变量。原测试在两者之间取样会间歇失败。

在隔离库中打开合成 PDF 并启用液态玻璃，Chromium 连续切换 32 次。启用强制颜色后立刻取样，32 次都观察到三处实际滤镜全关、三个行内变量尚在。每次经过两次 requestAnimationFrame 后，实际滤镜和行内变量均为零。

## 修改

测试每轮切换三次。开启时逐个验证背景滤镜关闭，等待 SVG 滤镜节点全部移除，再验证每处行内变量已清空。恢复普通模式时逐个验证折射重新启用。保留原有清理断言，等待以实际 DOM 状态为准。仅修改测试、版本与文档，未改应用源码、依赖或媒体库。

## 实际验证

- Windows 设置 `PYTHONUTF8=1` 后执行 `py -3.12 -B tests/reader-glass-v7223.py` 三次均通过，共九轮开关，覆盖窄屏、PDF 夜览、页码和正文像素检查。
- 逐项执行 `py -3.12 -B tests/liquid-glass-v7214.py`、`py -3.12 -B tests/accessibility-shell.py`、`py -3.12 -B tests/accessibility-reading.py`，均通过。
- `node scripts/build.js`、`node --check dist/douyin.js`、`git diff --check` 通过。工作区 sourceSha256 为 `fc599762d634dd00d91716d0fbdaa805dff5eca0cf15291cd8d3ff105e504b64`，与 v7.235 相同。
- 本次未跑完整发布门禁、实体平板或系统读屏器。已查阅 PENDING-ACCEPTANCE.md，保留 v7.235 实机条目。
