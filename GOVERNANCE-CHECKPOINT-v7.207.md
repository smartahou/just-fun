# Just Fun v7.207 · 画中画按视频比例缩放

## 复现与根因

v7.206 的悬浮工具栏已经不再挤占视频，但独立小窗仍固定请求 420 × 340，页内小窗宽高也分别指定。用 640 × 360 的合成片在旧版打开独立小窗，实测内容区 420 × 340，新回归的等比断言失败。`object-fit:contain` 只能保证画面完整，无法约束外层窗口。

[Chrome 的 Document PiP 文档](https://developer.chrome.com/docs/web-platform/document-picture-in-picture)和[接口规范](https://wicg.github.io/document-picture-in-picture/)规定每次脚本改窗都要消耗一次用户激活。本机 Chromium 连续调用两次 `resizeBy`，第二次因缺少用户激活被拒绝。系统边框、浏览器标题栏和自动换片均不能保证提供这种激活。

## 修复与影响

- [尺寸计算与拖动](src/client/scripts/99e-pip-sizing.js)优先使用视频解码后的宽高。首帧未就绪时先用条目分辨率，缺失时暂用 16∶9。监听元数据及画面尺寸变化，换片时尽量保留长边。按同一比例约束宽高，并为浏览器窗框和尺寸限制留出空间。
- [独立小窗](src/client/scripts/99f-picture-in-picture.js)按视频比例请求初始尺寸，并通过 `preferInitialWindowPlacement` 避免沿用旧长宽。支持该选项的浏览器也会重置开窗位置。拖动画面内沿或右下角斜纹只预览目标尺寸，松手时调整一次。手动切片时可借本次手势调整。拖系统外框后在权限允许时校正，受限时斜纹变金色，点击即可贴合。自动换片遇到同一限制时，仍完整播放新片。
- 主播放器右键点击原画中画图标可直接进入原生视频小窗。Windows Chromium [用视频尺寸设置窗口比例](https://github.com/chromium/chromium/blob/main/chrome/browser/ui/views/overlay/video_overlay_window_views.cc#L1723-L1731)，[由系统拖边处理缩放](https://github.com/chromium/chromium/blob/main/ui/views/win/hwnd_message_handler.cc#L3184-L3197)。该模式使用浏览器控件。进入时隐藏页内播放器，退出后恢复。常规左键入口保留原有自定义控件。
- [页内小窗](src/client/styles/44-pip.css)固定右下角，拖左上角或上、左边缘实时等比缩放。初次回归发现浏览器缩窄后，依赖异步 resize 事件有一次未及时匹配鼠标坐标，改用 CSS 同时限制可用宽高并保持比例。拖角采用长边位移，避免经过对角线时切换坐标轴引起跳变。
- 不改变队列规则、媒体文件、索引、收藏、评分、清空和音频处理逻辑。已检查并合并更新 `PENDING-ACCEPTANCE.md` 中原有的系统级画中画体验项。

## 实际验证

Windows、Node 24.19.0、Python 3.12、无头 Chromium。测试均用隔离临时目录及合成媒体，设置 `PYTHONUTF8=1`。

| 检查 | 结果 |
| --- | --- |
| `npm run test:pip-queue` | 8 个队列用例、实际视频比例优先和元数据回退、[252 组尺寸计算](tests/pip-aspect-v7207.js)通过。 |
| [真实浏览器专项](tests/pip-aspect-v7207.py) | 使用 Document PiP API 创建窗口，未模拟其视口尺寸。420 × 236 → 拖角 560 × 315 → 拖边 480 × 270 → 竖片 270 × 480。验证播放继续、拒绝调窗不循环、外框变化后点击恢复、自动换片缺少激活时的贴合、原生入口及退出、页内拖动和键盘、对角线连续性、320 × 430 视口限制。已纳入主 CI。 |
| 视觉与交互 | 检查横竖合成网格、悬停、拖动预览、沉浸画面及窄窗。验证进度条末段点击位置不被手柄覆盖。`pip-immersion-v7175` 最终连续两轮通过，悬停前后页内视频均为 420 × 236.25。 |
| 相关回归 | `pip-rate-v765`、`audio-enhancement-browser-v7183`、`media-identity-v7202` 与 `feed-session-isolation-v721` 通过，覆盖调速、切片、音频增强、不可用 HLS 切回正常视频与 25 项播放隔离检查。 |
| 构建 | 主 CI 对应的 65 个 Node 测试文件通过。`node scripts/build.js`、产物散列比对、`node --check dist/douyin.js`、只读 `--doctor`、`npm run test:deploy-deps` 与 `git diff --check` 通过。 |

构建报告的 `sourceSha256` 如下。

- 本机缓存依赖构建为 `42d090d4270452d65a19157ae8c27beaa34b3edf46b142f995f51bf0c24ac20c`。
- 临时目录按锁文件执行 `npm ci` 后构建为 `ab6b59955ee8282edf98fb8fd61c0baa85e30d26de9fa01390e4ec06fef258e3`。统一 HLS 依赖路径注释后两份产物逐字节一致。

## 未验证范围

无头测试覆盖原生小窗进入和退出，未在 Windows 桌面实拖系统边框、确认置顶或跨显示器移动。受浏览器最小宽度、最大面积和像素取整影响，极窄画幅可能留边。未使用私人媒体，未在实体触屏和其他浏览器内核上验证。`tests/run-all.py --check-plan` 只检查了 37 套用例的分批计划，未执行历史门禁 `--full`。
