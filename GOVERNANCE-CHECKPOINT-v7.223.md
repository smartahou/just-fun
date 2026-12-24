# Just Fun v7.223 · 阅读器液态玻璃

## 问题与原因

纸张阅读主题会保留到 PDF。原有 .paper 顶栏和底栏使用不透明米色，页码输入仍是浅色字。已有的 header 模糊滤镜作用在实色背后，阅读器和 PDF 容器又分别覆盖了工作台的背景。旧版 320 像素宽时，PDF 最右按钮到达 x=326，TXT 到达 x=372。

## 修改

- 复用工作台开关、背景、玻璃材质和折射脚本。新增[阅读器样式](src/client/styles/53-glass-reader.css)，阅读器自行绘制背景，避免透出底下的书架和其他内容。PDF 夜览同步压暗。连续文本保留可读底色，纸书保留原有纸张、书脊和封面。
- 书名、工具组、页码各自折射，鼠标高光随动。页码输入和箭头提高对比度。工具栏改用矢量图标，PDF 下隐藏本来会被 nativePdf 条件直接拦截的纸书翻页按钮，双页缩放不变。玻璃关闭时恢复经典控件。
- 宽度不超过 510 像素时，标题区收为返回键，给工具留足空间。字体面板展开时由面板负责模糊后方正文，避免父层截断取样。支持减少动态和强制颜色降级。保留原有阅读区高度和沉浸模式的收起方式。

## 实际验证

Windows，Node 24，Python 3.12，PYTHONUTF8=1。Chromium 和临时合成书架，未使用真实用户书籍。

- 新增 [reader-glass-v7223.py](tests/reader-glass-v7223.py) 并接入主 CI。旧版本复现纸张主题顶栏不透明。新版本通过渲染后侧边渐变、页码可见度、画布尺寸和底色、书名与工具和页脚折射、指针跟随、减少动态、强制颜色回退、夜览、沉浸、前进和跳页、窄屏 PDF/TXT、字体面板、关闭开关恢复及原文件哈希检查。
- 用另一份 125 页竖排合成 PDF 对照第 6 页，检查了 1380 × 818、744 × 1133、390 × 816 及 320 像素窄屏样例。桌面截图书页区域 1000 × 675，开关前后上方 665 行一致，最下方 10 行叠加阴影有最多 2 级 RGB 差异。另检查夜览、连续阅读和纸书翻页。临时预览第一次重开等待第 1 页超时，检查发现虚拟列表从已读位置装载，改为等待实际页后完成对照。
- 通过 liquid-glass-v7214、icon-motion-v7211、pdf-v662-experience、pdf-interactions-v663、pdf-mark-actions-v667、pdf-spread-latency-v678、pdf-scan-v7217、pdf-optimize-ui-v7222、reader-comic-pages-v7126 和 epub-selection-v7129。
- npm 的 test:reading-print、test:epub-paper、test:reader-toolbar、test:reading-controls、test:reading-progress、test:book-font、test:print-ink、test:deploy-deps 通过。`py -3.12 -B tests/run-all.py --check-plan` 仅核对批次计划。
- `node scripts/build.js`、`node --check dist/douyin.js`、`git diff --check` 通过。构建报告 sourceSha256 与本地 dist/douyin.js 的 SHA-256 均为 `dd554f208cae559896c9a9dc76e97edd6929766e756c551336a4c52e81c92134`。

## 首次 CI 后修正阅读器专项

首次 GitHub Linux 运行在最后一次重开 PDF 时报告期望第 1 页、实际第 2 页。本机记录发现翻页框显示第 2 页时，滚动位置仍为 0。原用例依据框内数字立即反向跳页和缩窗，平滑滚动仍在进行。修正后等待页顶到达阅读区上边距，画布已就绪，页面宽度也符合当前窗口，再继续操作。保留了重开页码和纸面一致性断言。仅调整测试，本机连续运行三次通过，重新构建哈希未变，工作台玻璃回归也通过。

## 范围与未验证项

未改动阅读进度、文档渲染、扫描增强、导出或书库写入逻辑。没有运行全量历史门禁。未在真实手机、iPad 或 Safari 上验收。浏览器不支持 SVG 背景折射时主要依靠渐变、高光和模糊呈现玻璃效果。
