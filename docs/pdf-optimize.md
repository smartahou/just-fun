# 扫描书优化与导出

在本机打开 Just Fun 书架，点 PDF 卡片下方、标签旁的星光下载图标。第一次建议选**均衡**。生成期间可以关掉面板，重新打开或刷新书架后再下载。结果只在当前服务进程的内存中保留 15 分钟。下载后可点垃圾桶图标提前释放，原书和已下载的文件都会保留。

| 档位 | 接口值 | 适合的书 | 导出策略 |
| --- | --- | --- | --- |
| 均衡 | `balanced`（默认） | 日常阅读的扫描书 | 长边最多 2400 像素，优先保留分辨率。仅接受体积缩小的副本 |
| 轻量 | `compact` | 手机阅读、空间有限 | 长边最多 1728 像素，压缩更强。细小标点、插图和淡笔画可能损失。仅接受体积缩小的副本 |
| 清晰 | `clear` | 细字、脚注和浅色印刷 | 保持扫描图原有像素尺寸，增强后以高质量 JPEG 保存，可能明显增大 |

## 一次选几本

启动 Just Fun 后，用页面地址栏里的实际端口替换下面的 `29057`。在要存放副本的目录里执行，脚本路径改为你的项目位置。第一条查询书架，第二条中的两个编号换成查询得到的 PDF 编号。

```powershell
$client = 'C:\projects\some nodejs\just-fun\scripts\export-pdfs.mjs'
$server = 'http://127.0.0.1:29057'
node $client $server
node $client $server balanced 0123456789abcdef fedcba9876543210
```

脚本逐本处理，重复编号只处理一次。成功写入后释放缓存。同名文件不会覆盖，单本失败会继续处理余下的书，最终退出码为 1。中断脚本后，仍可在书架查看未完成的任务。

## HTTP 接口

仅限本机。使用当前书架里的 PDF 编号，不接受磁盘路径、远程地址或文件上传。`POST` 和 `DELETE` 都要带 `Content-Type: application/json`。浏览器请求须同源。

| 方法 | 路径 | 结果 |
| --- | --- | --- |
| GET | `/api/books` | 从 `books` 选择 `ext === "PDF"` 的 `id` |
| POST | `/api/reading/pdf-optimize` | 请求体 `{"id":"0123456789abcdef","mode":"balanced"}`，返回 HTTP 202 和 `{ok, job}` |
| GET | `/api/reading/pdf-optimize` | 列出当前任务 `{ok, jobs}` |
| GET | `/api/reading/pdf-optimize?job=<任务ID>` | 返回 `{ok, job}`，建议每秒查询一次 |
| GET | `/api/reading/pdf-optimize/file?job=<任务ID>` | 仅 `ready` 时可下载 `application/pdf` |
| DELETE | `/api/reading/pdf-optimize?job=<任务ID>` | 取消或释放。返回 `cancelled`，后续查询为 404 |

`job.id` 是任务 ID，`job.bookId` 才是书籍编号。`running` 时看 `page/total`，解析前两者为 0。`ready` 时用 `sourceBytes`、`outputBytes` 比较字节数，`expiresAt` 是毫秒时间戳。`images` 是已替换的独立图像数，`enhanced` 是其中应用了增强的数量，同一幅图复用多次只计一次。`failed` 时读 `job.error`。若请求本身失败，读取响应的 `error`。409 表示当前有任务、文件已变化或副本未就绪，429 表示需要先释放缓存或稍后重试。

## 适用范围

- 每次处理一本，单次最多一小时，原书与导出文件均不超过 256 MiB。进程重启会清空任务。没有合适的整页扫描图，或轻量、均衡无法缩小时，不提供下载。
- 直接替换 PDF 中的扫描图片，沿用原页面位置、内嵌文字层、目录和 PDF 批注。不做 OCR，不把 Just Fun 单独保存的笔记写进文件。对重要资料请保留原书，抽查小字、插图、印章和批注。
- 主要处理直接绘制且覆盖裁剪框面积至少 60% 的 8 位灰度或 RGB 扫描图，支持常见 JPEG、Flate 和原始像素。每边至少 160 像素，每图最多 2400 万像素。跳过蒙版、嵌套表单、分块小图、JBIG2、JPEG 2000 等不支持的内容。拒绝加密文件和识别到数字签名的文件。
- 灰度文字页可减少灰阶，带有明显颜色的页面保留彩色。深色或彩色占比高的图片可能只压缩不增强。轻量和均衡按单张图片比较体积，再检查整本文件，部分页面可能沿用原图。清晰档只替换成功增强的图片。
