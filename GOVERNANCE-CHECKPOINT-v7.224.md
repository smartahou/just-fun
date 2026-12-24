# Just Fun v7.224 · PDF 夜览滚动条

## 根因与修复

从文字书带入的纸张主题有米白底色。PDF 的深色背景只画在内层 `.jfPdfPages` 上，外层 `.jfReadCenter` 才是滚动容器，透明轨道露出了纸张底色。夜览只反转书页，沉浸时亮条尤其明显。

将 PDF 页边底色移到滚动容器，轨道保持透明，经典模式滑块调整为灰蓝色。液态玻璃模式在同一容器上保留透明背景，渐变延续到轨道。改动限于 PDF 阅读区样式，未改动滚动事件、书页渲染、阅读进度或其他格式的纸张主题。

## 实际验证

Windows，Python 3.12，PYTHONUTF8=1。使用临时书架、合成素材和 Chromium。

- 扩展 [reader-glass-v7223.py](tests/reader-glass-v7223.py)，取消无头浏览器默认隐藏滚动条的参数，比较实际轨道和相邻页边像素。旧版复现 `#ece6d9` 对 `#151a1d`。修复后经典日间与沉浸夜览均为 `#151a1d` 对 `#151a1d`，玻璃夜览为 `#182438` 对 `#182437`。专项通过。
- 用 125 页合成 PDF 检查 1380 × 840 桌面和 390 × 780 窄屏，经典模式沉浸夜览拖动滑块，scrollTop 从 3465 变为 4125。首次预览脚本在重开时等第 1 页超时，改为等阅读进度所在页后完成玻璃日间和夜览检查。
- 通过 liquid-glass-v7214、pdf-v662-experience、pdf-interactions-v663、pdf-spread-latency-v678、pdf-scan-v7217、reader-comic-pages-v7126。
- npm 的 test:reading-print、test:epub-paper、test:reader-toolbar、test:reading-controls、test:reading-progress、test:book-font、test:print-ink、test:deploy-deps 通过。`py -3.12 -B tests/run-all.py --check-plan` 仅核对批次计划。
- `node scripts/build.js`、`node --check dist/douyin.js`、`git diff --check` 通过。构建报告 sourceSha256 与本地 dist/douyin.js 的 SHA-256 均为 `ed22521f052130977be3aaffe4012a114fa96d7951800892821f9d4ee0443ca6`。

## 未验证

未运行全量发布门禁，未测试其他操作系统的原生滚动条或真实用户书籍。
