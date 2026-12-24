# Just Fun v7.217 · 扫描 PDF 本地增强

## 阅读问题与改动

扫描页的字已经印在位图里。提高 PDF.js 的渲染倍率后，部分低分辨率位图会留下重复像素，原先的整页锐化会把网格和浅色笔画一起放大。页面首次定位还计入了加载提示的高度，窄屏下画布则受最大宽度限制，宽度缩小时高度没有同步缩小。

- 复用原锐化按钮，改为纸张星光图标。默认关闭。开启后先显示 PDF.js 页面，再按图片绘制面积识别扫描页，带隐藏 OCR 文本的扫描件也能增强。普通文字页沿用原锐化。
- [本地处理](src/client/scripts/99b-pdf-scan.js)对放大过的整页位图按原始采样密度重采样，再由轻量神经网络根据邻域亮度预测笔画附近的明暗修正。限制暗化幅度，跳过大片平坦背景、明显彩色像素和深色或重彩页面。结果直接显示，避免重复锐化。
- 仅一个后台 Worker 串行计算，最多保留两个可见页的增强结果。缩放、退出或关闭时清理任务，浏览器能力不足或处理失败时保留普通锐化。增强层与原画布分离，文字层、选区、截图摘录和 PDF 文件不写入增强结果。
- [阅读器](src/client/scripts/99a-pdfjs.js)先隐藏加载占位再定位首屏。宽度变化后重新适配，放大时保持比例并支持横向滚动。

## 模型与数据

[训练脚本](scripts/train-pdf-scan.py)使用开源 [scikit-learn MLPRegressor](https://scikit-learn.org/stable/modules/generated/sklearn.neural_network.MLPRegressor.html)。本机用 Python 3.12 和脚本注明的依赖版本，传入 NotoSansSC-VF.ttf 与 NotoSerifSC-VF.ttf，运行 111 轮，输出[内置权重](src/client/scripts/98e-pdf-scan-model.js)。10 个输入特征、16 个隐藏单元、1 个亮度修正输出。运行版无需 Python、模型下载或外部服务，未更改 pdfjs-dist。

合成中英文、数字及标点样本，模拟褪色、模糊、缩小、JPEG 压缩和噪声。100 张样本各抽取 3200 个像素，前 90 张训练，后 10 张验证。验证集亮度残差均方根从 48.51 降至 39.90。该值衡量训练脚本中模型的像素预测，未计入浏览器端保护阈值，不能换算成识字率。

## 实际验证

Windows、Node 24、Python 3.12、PYTHONUTF8=1，Chromium 和隔离临时库。仅使用合成素材。

- [扫描专项](tests/pdf-scan-v7217.py)通过并加入主 CI。低对比样本同一区域的屏幕亮度标准差由 24.95 增至 44.12。检查了首屏定位、增强前后页面边界、原画布截图、夜览、换页、彩页跳过、390 像素窄屏、等比放大、关闭还原、模拟位图失败降级、无外部请求及原文件哈希不变。
- 另用 8 页合成 PDF 在 1440 × 900、1.5 倍设备像素比及 390 × 810 下查看截图。对比未开启、普通锐化、本地增强，检查中文近似字、数字、小数点和夜览。带隐藏 OCR 的页保留原文字层，纯文字页跳过模型。
- `pdf-scroll-v661.py`、`pdf-pinch-v664.py`、`pdf-selection-handles-v668.py`、`pdf-spread-latency-v678.py`、`pdf-mark-merge-v701.py` 通过。`pdf-breathing-room-v674.py` 直接运行缺 Linux 字体，在内存中将其字体路径替换为本机 NotoSerifSC-VF.ttf 后通过 11 项，未修改该脚本。
- `pdf-v662-experience.py` 原断言要求旧的 370 像素限高，`pdf-interactions-v663.py` 对同一区域截图两次并期望两个标记。两处在 v7.216 及本次构建均复现。前者改测解码后的实际宽高比及笔记栏边界，后者改选两个独立区域并核对服务端返回的坐标。`pdf-mark-actions-v667.py` 偶发早于原图裁剪完成就检查弹窗，增加可见性等待。修订后本次构建分别通过 19、20、21 项，未修改标记去重和笔记存储逻辑。
- `pdf-projection-v707` 与 `pdf-geometry-facade-v706` 的 Python、JavaScript 用例均通过。运行 `npm run test:reader-toolbar`、`npm run test:reading-controls`、`npm run test:reading-progress` 通过。`tests/run-all.py --check-plan` 仅校验 37 套用例的执行计划。
- `node scripts/build.js`、`node --check dist/douyin.js`、`git diff --check` 通过。sourceSha256 与本机构建文件 SHA-256 均为 `fb2de6663255d0a070b43e4971027c5371c510143b04e292526fb6895b93e728`。

## 影响与边界

增强只改变 PDF 阅读显示，适合浅底、褪色、轻度失焦的扫描字迹。不会识别或补写文字，也无法可靠还原已经缺失的笔画。污点和纸纹可能随笔画一起加深，可随时切回原页。已检查 PENDING-ACCEPTANCE.md，保留已有条目。未读取个人书库，未验证实体触屏、Safari、Firefox 或长时间高分辨率阅读的内存峰值，未运行历史全量门禁。
