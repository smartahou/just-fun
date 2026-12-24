# Just Fun v7.215 · 视频库与播放器的液态玻璃

## 问题与原因

v7.214 的页面背景在下半部叠了近乎不透明的深色遮罩。视频卡片还沿用整幅黑色渐变，信息区没有背景模糊。播放器只给部分外框套用了统一深色背景，折射观察器没有覆盖播放控件。工具键各自再模糊一次，白底录屏上尤其像一排灰色方块。旧的悬停规则也会覆盖 A/B 键的材质。

## 变更及影响

- [页面背景](src/client/styles/51-liquid-glass.css)在下半部加入蓝紫和青色光带。[媒体样式](src/client/styles/52-glass-media.css)统一目录、时长、分辨率、偏好操作和卡片信息条，给窄竖屏卡片的星级与分数留出空间。横屏作者操作仍按原交互浮出。
- [折射与指针](src/client/scripts/82-liquid-glass.js)按控件实际圆角生成位移图，扩展到播放角标、工具面板、评分、相邻媒体栏、A/B 快捷操作和滤镜面板。每个工具键取消重复模糊，保留激活、删除和悬停反馈。时间轴、倍速弹层和卡片用轻量半透明材质，列表委托处理指针高光，无需给每张卡片建立观察器。
- 复用原有水滴开关。关闭还原原风格，减少动态效果时停用跟随，强制颜色和减少透明度时停用折射。没有改变视频元素的尺寸、画面滤镜、播放逻辑、媒体文件、评分偏好或清空逻辑。

## 实际验证

Windows，Node 24.19.0，Python 3.12，PYTHONUTF8=1。浏览器验证使用 Chromium、隔离临时库和合成媒体。

- 扩展现有 CI 中的[液态玻璃专项](tests/liquid-glass-v7214.py)。旧构建在卡片底栏的背景滤镜检查处失败，实际值为 `none`。修复后专项通过，覆盖下半屏取样、信息条位置、指针跟随、播放器折射、悬停前后视频尺寸及滤镜、1340 和 390 像素下的工具按钮命中、评分与倍速弹层、强制颜色回退和开关还原。
- 查看了浅底录屏、彩色场景、窄屏黑边、横竖混排封面、显示及隐藏文件名时的浏览器截图。在工具面板后放置斜纹，保持背景模糊不变，比较原始位移与位移量归零的截图，确认边缘折射可见。
- 开启玻璃并检查页面状态后通过 `icon-motion-v7211`、`library-preference-v7168`、`library-preference-divider-v7209`、`library-scroll-v7172`、`pip-rate-v765`、`starry-night-v7210`、`audio-enhancement-browser-v7183`。
- 默认风格下通过 `feed-session-isolation-v721` 的 25 项、`annotations-v635` 的 20 项与 `media-tab-shortcuts-v724` 的 44 项。通过 `npm run test:library-preference`、`npm run test:pip-queue`、`npm run test:deploy-deps`。
- `node scripts/build.js`、`node --check dist/douyin.js`、`git diff --check` 通过。构建报告的 sourceSha256 与本地文件 SHA-256 一致，为 `9df303ee5a2d8cb9659e010c2f6519a5cd0ced38453d69fdea10bb9ef827c07c`。

## 未验证

已检查 PENDING-ACCEPTANCE.md，保留原有条目。未使用私人媒体，未测试实体触屏、Safari、Firefox 或长时间 GPU 开销。实际折射效果取决于浏览器的 SVG 背景滤镜支持。未运行历史全量门禁。
