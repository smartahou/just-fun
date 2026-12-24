# Just Fun v7.214 · 液态玻璃

## 背景与实现

原有界面用统一的深色背景和整条顶栏模糊，没有独立的材质开关。测试时发现，旧规则还会覆盖搜索框及导航的背景滤镜，导致轮廓内几乎没有细节可供折射。顶栏动作组在笔记模式隐藏，窄屏又按九个按键分配宽度，新增入口需要独立于这两组操作。

- [顶栏](src/client/index.html)最右侧增加水滴按钮，窄屏放在搜索行。默认保留原风格，同一浏览器来源下用 localStorage 记住选择。切换时只改变界面状态，保留当前工作区、筛选、排序与滚动位置。
- [折射](src/client/scripts/82-liquid-glass.js)只用于搜索框、工具组、排序组、开关和两处导航。按圆角边缘的法线计算 SVG 位移贴图，尺寸变化时才重建。滤镜作用于背景，图标和文字保持清晰。关闭时移除滤镜、监听及观察器。不依赖远程资源或额外框架。
- [样式](src/client/styles/51-liquid-glass.css)加入蓝紫色光带、边缘高光、指针跟随和排序按压反馈。媒体操作、浮层和播放控件使用较轻的半透明材质。减少动态效果时停用新增动效，强制颜色或减少透明度时停用折射。不改变阅读正文、视频尺寸、媒体文件、偏好数据及清空逻辑。

## 实际验证

Windows、Node 24.19.0、Python 3.12、PYTHONUTF8=1，Chromium 使用临时目录与合成媒体。

- [液态玻璃专项](tests/liquid-glass-v7214.py)通过并接入主 CI。1440、768、390、320 像素下验证顶栏命中及几何稳定、搜索结果与排序保留、开关还原、键盘、刷新持久化、减少动态效果和强制颜色回退。用斜纹背景对照相同模糊条件下开关位移的截图像素，验证折射实际生效。
- 检查桌面、平板和窄屏下各工作区的顶栏布局、滚动时的可读性、媒体导航、封面与文字视图、悬停及弹层。修正了中等宽度水滴与排序组间距为零，以及滚动时图标从标志下透出的问题。另用合成封面在 Chromium 采集了切换、悬停、排序和滚动预览。
- 开启玻璃并确认页面状态后，`library-scroll-v7172`、`icon-motion-v7211`、`library-preference-v7168`、`pip-rate-v765`、`starry-night-v7210`、`audio-enhancement-browser-v7183` 均通过。一次偏好专项启动分配到 Chromium 拒绝的 6566 端口，换临时端口重跑通过。默认风格下还通过 `media-tab-shortcuts-v724` 的 44 项检查。
- `npm run test:library-preference`、`npm run test:pip-queue`、`npm run test:deploy-deps`、`node scripts/build.js`、`node --check dist/douyin.js`、本地构建散列比对和 `git diff --check` 通过。sourceSha256 为 `3d0b49caee75cc6a5162ff22f7ae1d08238561d94a536785ffb9e96bdeea848f`。

## 范围与限制

检查了 PENDING-ACCEPTANCE.md，保留原有条目。未使用真实私人媒体，未在实体触屏、Safari 或 Firefox 验证。浏览器对 SVG 背景滤镜的支持会影响折射表现。`tests/run-all.py --check-plan` 只验证 37 套用例的分批计划，未执行历史全量门禁。
