# Just Fun v7.213 · 画中画换片保留窗口，手动缩放跟随当前视频

## 复现与修复

旧版在收到视频元数据或解码尺寸变化后会直接调整窗口。用横竖两条合成视频在 v7.212 复现，手动换片后独立窗口由 480 × 270 变成 270 × 480。拖角还会分别将两个方向的位移换算成长边变化再取极值，斜拖容易过量。高分屏检查时在右下角点到了进度条，播放跳到末尾。

- [缩放逻辑](src/client/scripts/99e-pip-sizing.js)将当前视频比例与现有窗形分离。解码尺寸更新只提供下一次拖动所需的比例。换片清除上次拖动、外框校正计时器和待贴合尺寸。独立小窗取消未提交的预览，页内小窗保留拖动已达到的实际尺寸。
- 拖边跟随该轴位移，拖角沿视频对角线计算缩放量。页面内实时调整，独立小窗用虚线和金色轮廓预览原尺寸与目标，松手后调窗一次。仍可单击斜纹贴合。[画中画控件](src/client/scripts/99f-picture-in-picture.js)扩大斜纹的有效区域，保留进度条末段可点击的位置。
- 未改变播放队列、视频文件、清空、音频及数据存储。已更新 PENDING-ACCEPTANCE.md 中原有画中画实机项。

## 实际验证

Windows、Node 24、Python 3.12、PYTHONUTF8=1，隔离临时库和合成素材。

- `npm run test:pip-queue` 通过，含队列、252 组尺寸、拖动方向和投影断言。`node tests/hls-teardown-v7149.js` 通过。
- [Chromium 画中画专项](tests/pip-aspect-v7207.py)在修复前复现换片调窗，修复后通过。独立窗口从横片切到竖片保持 480 × 270，拖角后为 288 × 512。验证了手动前后切换、自动连播、无尺寸变化的窗口事件、拖动期间换片、拒绝调窗、外框变化后点击贴合、原生窗口进出、页内键盘与窄屏限制。
- 150% 缩放检查在修正触控区前复现斜纹附近未命中。修正后拖动从 421 × 237 到 485 × 274，未误触进度。查看了横窗播放竖片、拖动预览和释放后截图。另在报告屏幕为 1280 × 720 的 150% 环境中测得竖窗 296 × 528。
- `pip-immersion-v7175`、`pip-rate-v765`、`audio-enhancement-browser-v7183`、`media-identity-v7202`、`feed-session-isolation-v721` 通过。
- `node scripts/build.js`、`node --check dist/douyin.js`、本地构建散列比对和 `git diff --check` 通过。sourceSha256 为 `b1cf535f03dc80dab79781d0220b90c0234a93631cbb4042bbabf079580cf466`。

## 限制与未验证

[Chrome 独立画中画调窗接口](https://developer.chrome.com/docs/web-platform/document-picture-in-picture#resize_the_pip_window)需要用户手势。网页不能持续接管系统外框，外框校正被拒时可点击画面内斜纹。浏览器最小宽度和最大高度冲突时可能留边，例如模拟屏幕报告 853 × 480 时测得竖窗限制为 230 × 336。右键原生画中画尺寸由浏览器控制。未用实体鼠标在 Windows 桌面实拖外框，未测试跨显示器、私人媒体、Safari 或历史全量门禁。
