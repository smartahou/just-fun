# v7.235 · 无障碍操作与普通使用回归

基于 v7.234 的 `fa7ddab2`。仅修改前端源码、构建清单、测试、统一 CI、版本与说明。未修改服务端、媒体处理、笔记存储、清空逻辑或依赖版本。

## 实际问题与处理

- 入口已有图标名称，但卡片嵌套按钮、星级分成多个停靠点，方向键还可能触发外层切换。现在每张卡有独立的打开按钮和操作区，半星评分可用一个滑块调整。鼠标沿用原有点击、双击、拖动和选区命中范围。恢复图库悬停文件名居中，长文件名给两侧按钮让位。
- 导航把标注库按钮混在标签组里，弹窗后还可以访问背后的控件。分开标签和普通按钮，增加键盘跳过工具栏、方向键选中后确认、当前区域搜索、分层退出和焦点恢复。原生 dialog 交给浏览器处理；自定义浮层只观察边界，使用 inert 暂停背景交互。退出时避免回到用户已经离开的搜索框。
- 视频预加载页也会暴露控件。现在仅当前页可操作，工具栏、时间轴、音量、倍速、评分、标注、画中画和浮窗可用键盘，退出子面板时保留播放上下文。音频和遥控滑块提供时间、百分比或页码。看图支持键盘缩放、平移和裁剪，缩略条只保留一个 Tab 入口。
- 打开书后焦点可能落在返回键，按空格就会退出。现在进入正文，关闭后定位重绘的书卡。修正仿纸单章翻页、未展示书页重复暴露和笔记列表分隔线操作。PDF 使用现有文字层，纯图像页说明无可提取文字，页码输入支持取消。
- 去掉视口缩放上限，为仿纸页面保留双指放大，网页已放大时不抢缩小手势。保留 PDF 原有局部缩放。按系统偏好支持强制颜色、减少动态效果。键盘焦点环不占布局空间，搜索焦点只标在外框。

## 实际验证

使用隔离临时库和合成媒体，Python 设置 `PYTHONUTF8=1`，未操作用户媒体。以下为本次迭代中执行的专项与回归，包含修正后复跑。四个新增专项已接入主 CI。

- `node scripts/build.js` 和 `node --check dist/douyin.js` 通过，工作区 `sourceSha256` 为 `fc599762d634dd00d91716d0fbdaa805dff5eca0cf15291cd8d3ff105e504b64`。独立计算 dist/douyin.js 的 SHA-256 一致。`git diff --check` 通过。`py -3.12 -B tests/run-all.py --check-plan` 检查通过，仅验证分组。
- Chromium + axe-core 4.10.3 临时审计。修改前 14 个场景共 66 次节点命中，包含跨场景重复。最终普通桌面 1280×800 和液态玻璃 390×780 各 18 次检查，均未报告 violations。检查包括媒体库、展开导航、视频与工具、图库与看图、音频与播放条、书架、网页收藏、PDF、书桌页面和内部、笔记列表与编辑、标签、对决、标注库。窄屏视频用打开按钮进入，鼠标悬停时卡片中心可能正好是评分区。审计工具未加入产品依赖。
- 对比 v7.234 和最终构建截图，普通桌面首页、书架、看图、音频列表、PDF 的像素一致。另人工检查了图库文件名、窄屏液态玻璃焦点、播放器、强制颜色侧栏。动态画面、悬停和书桌未作为像素相同的依据。
- WebKit 820×1180 触屏模拟，检查跳过工具栏、侧栏键盘切换、书房搜索、TXT 正文与返回焦点、触屏看图和关闭。另在 Chromium 通过真实页面操作分别用键盘、鼠标调整选区保存 JPEG，结果 379×251、340×226 与各自选区一致，合成原图字节未变。

### 通过的脚本

逐个运行 `py -3.12 -B tests/<名称>.py`，下列 47 个不同脚本通过。

- 新增 `accessibility-shell`、`accessibility-cards`、`accessibility-player`、`accessibility-reading`。覆盖焦点、读屏语义、半星、虚拟行、子弹窗、键盘裁剪、播放器、阅读、强制颜色和减少动态效果。
- 媒体和外观 `media-tab-memory-v722`、`media-tab-shortcuts-v724`、`keyboard-seek-v630`、`fullscreen-progress-v731`、`feed-session-isolation-v721`、`pip-immersion-v7175`、`video-cover-v7225`、`library-preference-divider-v7209`、`icon-motion-v7211`、`liquid-glass-v7214`、`visual-contract-v703`、`video-feed-stress-v719`、`pip-rate-v765`。
- 书房和书桌 `reader-glass-v7223`、`pdf-scroll-v661`、`pdfjs-real-v660`、`surface-v7230`、`surface-items-v7230`、`surface-resume`、`surface-touch`、`web-reader-v7231`、`surface-spread-v72321`、`notes-one-surface-v682`。
- 接力和遥控 `remote-panel`、`remote-v7230`、`remote-reconnect`、`remote-scope-v7230`、`relay-v7228`、`relay-repeat-v7229`、`relay-anchor-v7229`。
- 图像和实况 `photo-zoom-balance-v695`、`live-photo-volume-v7208`、`live-photo-gestures-v645`。
- 其他相关回归 `library-scroll-v7172`、`library-preference-top-v7186`、`starry-night-v7210`、`pip-aspect-v7207`、`audio-enhancement-browser-v7183`、`web-links-v7233`、`web-library-v7233`、`web-versions-v7233`、`media-identity-v7202`、`reading-integrity-v7202`。

逐个运行 `node tests/<名称>.js`，下列 21 个脚本通过。

`reader-backtracking-v7120`、`paged-forward-boundary-v7103`、`reader-exact-folios-v7111`、`reader-incremental-pagination-v7119`、`reader-rapid-turn-v7121`、`hls-teardown-v7149`、`catalog-integrity-v7202`、`reading-save-budget-v709`、`reading-durable-save-v714`、`deploy-deps-v7145`、`lan-ipad-v7128`、`request-body-v7164`、`reader-interactions-v766`、`reading-position-v765`、`reading-progress-annotations-v7107`、`aged-paper-default-v768`、`reading-toolbar-v7109`、`media-speed-v7151`、`pdf-geometry-facade-v706`、`pdf-projection-v707`、`reader-continuous-chapters-v7117`。

## 失败、未测与边界

- `photo-crop-v646.py`、`photo-crop-zoom-v647.py` 仍断言跨站写请求返回 400，基线实测为 403 且拒绝写入。`photo-zoom-fine-v692.py` 要求滚轮一格放大约 9%，基线实际约 20.8%，与新版 `photo-zoom-balance-v695.py` 预期一致。以上三个失败都在 v7.234 构建中复现。未修改旧断言，另外验证了当前缩放和实际裁剪保存。
- `py -3.12 -B scripts/css-audit-v703.py` 统计样式优先级覆盖规则为 4428，基线 4415，历史预算 3307。新增 13 处用于键盘聚焦时显示播放器控件、强制颜色及减少动态效果。未提高预算。
- 未跑完整发布门禁。未实测 NVDA、VoiceOver、TalkBack、真实平板及操作系统放大镜，未进行人工 WCAG 符合性认证。自动检查不评价实际朗读顺序和所有媒体内容。未增加 OCR、语音合成或自动替代文本生成。
