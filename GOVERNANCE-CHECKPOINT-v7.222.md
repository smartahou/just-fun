# Just Fun v7.222 · 按书优化扫描 PDF

## 为什么要改

阅读器的增强只作用于显示图层。把画布保存成新书会把已有可搜索文字、目录、批注和矢量内容压到像素里。直接对扫描图增强再转 JPEG 也有代价。字边变深之后，三份原本就压过的灰度合成书在初版均衡档均未缩小。

另一个问题出现在导出后重开文件时。用 PDF 的 Decode 数组调节低位深灰阶，外部渲染器的纸色正常，内置 PDF.js 中 2 位灰度样张的底色却从 232 降到了 170。增加了真实读回测试，先复现这个失败，再改为用索引色表明确存储每级的 8 位亮度。

## 交付与影响

- [书架入口](src/client/scripts/98f-book-export.js)放在 PDF 标签按钮旁，默认均衡。支持关闭面板、刷新找回、进度、取消、下载及释放。阅读器仍按原方式切换显示增强。
- [本机接口](docs/pdf-optimize.md)仅按当前书架编号读取，复用阅读来源与文件检查。只读文件句柄移交独立线程，下载前再核对原书。每次一本，结果在内存保留 15 分钟。[批量脚本](scripts/export-pdfs.mjs)逐本下载，不覆盖已有文件。
- [导出线程](src/workers/pdf-export.js)跟踪页面绘图变换，找出直接覆盖至少 60% 页面面积的扫描图，复用[阅读增强内核](src/shared/pdf-scan-worker.js)。同一 PDF 间接对象只处理一次。保留原页面指令与图层，通过替换图像对象生成独立副本。中性纸面可压低灰阶，均衡先尝试保住分辨率。轻量与均衡仅接受单图和整书都变小的结果，清晰允许变大。
- 构建锁定 pdf-lib 1.17.1 和 jpeg-js 0.4.4，导出代码与许可文本嵌入单文件服务，不向浏览器下发写入库。PDF.js 仍为 6.4.299。新增的两项回归接入统一 CI，PyMuPDF 仅用于测试。

## 实际执行

Windows，Node 24，Python 3.12，PYTHONUTF8=1，Chromium。仅使用隔离临时书架和合成数据。

- [API 专项](tests/pdf-optimize-v7222.py)通过。单文件脱离项目运行，三页样书 1,811,864 字节，均衡 466,123、轻量 369,244、清晰 737,945。第一页取样笔画与纸面的亮度差由 44 增至 141（均衡）。验证目录、搜索层、PDF 批注、旋转、页面尺寸、矢量附页和红印。原书哈希无变化。
- 同一专项覆盖取消、并发、跨站、无效编号、原书移走、加密、签名标记、纯文本、小插图、无法缩小、719 像素宽灰度行对齐、批量选书及同名保护。
- [书架专项](tests/pdf-optimize-ui-v7222.py)通过。桌面和 360 像素窄屏玻璃界面，关闭与焦点恢复、刷新找回、下载、释放、取消。轻量副本重开后取样纸色 232、深色笔画 11。
- 另用 1800 × 2520 的宋体模糊 JPEG 合成单页，实调接口并用 pdftoppm 与内置阅读器检查。原书 251,133 字节，均衡 206,488，轻量 96,540，清晰 809,136。内置阅读器同位置纸底四者均为 230。样本数字不代表任意书籍的压缩率或识字率。
- pdf-scan-v7217、pdf-paper-v7219、pdf-legibility-v7220、pdf-v662-experience、pdf-interactions-v663、pdf-spread-latency-v678、pdf-mark-actions-v667、pdf-geometry-facade-v706 和 pdf-projection-v707（后两项含 JS 和 Python）、library-preference-v7168、bookshelf-repair-v654 和 liquid-glass-v7214 通过。
- npm 脚本 test:reader-toolbar、test:reading-controls、test:reading-progress、test:deploy-deps、test:library-preference、test:request-body 通过。`py -3.12 -B tests/run-all.py --check-plan` 仅核对了计划。
- `node scripts/build.js`、`node --check dist/douyin.js`、`node --check scripts/export-pdfs.mjs`、`git diff --check` 通过。构建报告 sourceSha256 与本地 dist/douyin.js 的 SHA-256 一致，均为 `2b52b6672c6e559dd7b4285776c4904e60c91be3251e3e8e6f44a4742d054dd3`。

## 未通过与未验证

- 旧版 bookshelf-ux-v653 在首个原生封面断言失败。用同一个合成 PDF 和隔离启动方式复测，已安装 v7.221 与本次构建的 /api/books/cover 都返回 204，旧测试检测到 pdftoppm 后要求 PNG。Windows 此路径优先使用系统渲染器，现有书架使用 PDF.js 显示 PDF。未修改旧封面接口或放宽断言。
- 未跑全量门禁、真实藏书、接近 256 MiB 或一小时的极限测试、15 分钟自然过期及其他操作系统。纯矢量、嵌套表单、分块小图、JBIG2 等可能没有可处理的图片。不会创建 OCR 文字层。极细字、淡标点和彩色图像仍可能损失细节，建议保留原书。
