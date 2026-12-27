# v7.238 · 大库连续浏览、对决和外部文件变更

## 复查与修复

- 外部删除排在前面的图片后，查看器仍用旧下标取当前项，导致画面与操作对象错开。现在按资源标识找回当前图片并同步胶片和计数，原图消失则关闭查看器。原比例照片墙重建时恢复可见图片、偏移和键盘焦点，全选时剔除已经不存在的项目。
- 大图库初次入库时可能先保存索引再设置就绪状态，重启后仅因状态变化重复写索引和备份。纯照片库现在先恢复临时状态，复扫无变化时保留原 ETag。原名模式中至少一万项的稳定目录每 15 秒仍枚举所有文件名，已有照片的属性按标识分八轮检查。发现增删或变化时先完整复核再提交。启动、目录监听、未完成导入与 Hash 库保留完整检查。
- 分页书架开启对决时仍下发全部候选，投票又返回全量偏好。新增 `view=pair` 只返回筛选范围内的两本书和参与计数。新客户端按需请求简短的投票、撤销、排序响应，结束对决后刷新当前页。保留旧接口。超过 512 个候选时，书籍、照片和视频都采用两遍选择，第一遍随机选取对决次数最少的一项或任意一项，第二遍只保留最多五个备选，继续考虑分数距离、参与次数和近期配对。
- 只更改偏好分数时复用书架搜索文本、路径和标签索引。使用暖启动缓存时复核当前展示的书。另一窗口刷新同名替换后的文件后，旧窗口可能用相同编号删除新文件。书架删除时一起提交显示时的文件大小与修改时间，服务端发现不一致返回 409，继续保留文件路径和身份复核。
- PDF 首次打开成功后，绘制封面仍可能等待图片数据。此时取消操作可能一直占用唯一的绘制名额。取消现在覆盖载入、取页和绘制，专用 Worker 关闭超时一秒即释放。书架与对决各自清理监听和任务，排队中的对决封面先绘制。
- Windows 首次测试时，服务退出后临时目录仍被占用，清理报 WinError 32。隔离启动器现设置 `JUSTFUN_NO_OPEN=1`，避免额外启动系统浏览器，普通启动行为保留。重跑小库和大库均通过。

## 验证

使用 Windows 本机、隔离临时目录、合成素材、Node、Python 3.12 UTF-8 和 Chromium。数据为本轮开发中的单次观测，实际设备和文件结构会影响结果。

| 项目 | 实际结果 |
| --- | --- |
| `media-scan-v7237.js` | 无变化重启未重写索引。用一万条模拟文件记录验证每轮检查 1250 条，八轮覆盖全库，同数量换文件、漏报、Hash 导入和中断恢复通过 |
| 临时图库重启测试 | 写入 10005 个合成 JPEG 文件。重启后约第 3 秒和第 19 秒，目录请求均返回 304，主索引和备份的字节数、哈希与修改时间不变。增加一个新文件后，按 200 ms 间隔轮询，约 1.4 秒可见 |
| `photo-catalog-v7237.js`、`photo-window-v7237.py` | 十万条照片元数据往返一致。五万张合成照片的快速定位、混合比例、拖动排序、全选、外部删除后的大图与焦点、窄屏玻璃模式通过 |
| `library-preference-v7166.js` | 十万条书籍与媒体候选的近期排除、分数距离、原序保持，以及原有标签和排序用例通过 |
| `book-scale-v7237.py` 普通和 `--large` | 1037 本和 50021 本合成 TXT，后者三轮对决的 JSON 各 507 字节。全库筛选、末页、偏好、投票、撤销、跳过、缓存损坏、Hash 编号冲突、同名替换拒删及两张 PDF 封面通过 |
| 临时十万本测试 | 100000 个分别写入的 PDF 文件，内容相同，单个 6753 字节。第 834 页有 40 本，最后一本正确。五次配对请求耗时 61–85 ms，响应各 620 字节，均不含封面流量。重启后 Chromium 看到 100000 本，单页 120 项，连续翻到第 5 页，四轮对决封面均加载，三次投票后参与数从 0 到 6 |
| `pdf-budget-v7237.py` 普通和 `--large` | 108 页样本共 310166592 字节。冷书架接收 9880640 字节，首屏 15516736 字节，跳转第 96 页接收 14024704 字节。单并发中断图片读取、对决优先、双并发、200% 缩放、回翻、画布回收、密码库缓存隔离及原文件校验通过 |

另在 Chromium 查看 390 × 844、1280 × 800 的 PDF 对决截图。书架交互覆盖 1360 × 800 与窄屏。运行 `node scripts/build.js` 通过，首笔提交的工作区 `sourceSha256` 为 `2171486016aec33e1c2e5d0e365241adac0308ad8c3de08898b8ec3c50a289c2`。`tests/run-all.py --check-plan` 通过，仅检查计划。

本轮运行通过的 45 个相关回归脚本

- `scan-lifecycle-v717.js`、`hls-local-v7144.js`、`hls-move-v7150.js`、`hls-sniff-v7148.js`、`catalog-integrity-v7202.js`
- `reading-durable-save-v714.js`、`reading-recovery-v715.js`、`reading-v2-sandbox-txn-v716.js`、`reading-preferences-v7108.js`、`media-identity-v7202.py`
- `reading-integrity-v7202.py`、`hash-recursive-policy-v728.py`、`hash-mixed-import-v727.py`、`hash-password-mixed-v698.py`、`library-scroll-v7172.py`
- `delete-feedback-v726.py`、`accessibility-shell.py`、`live-photo-gestures-v645.py`、`library-preference-v7168.py`、`books-poll-coalesce-v717.py`
- `books-hash-epub-v697.py`、`books-manage-v697.py`、`bookshelf-ux-v653.py`、`bookshelf-repair-v654.py`、`pdf-scroll-v661.py`
- `pdf-pinch-v664.py`、`pdf-scan-flow-v7227.py`、`remote-v7230.py`、`reader-glass-v7223.py`、`probe-retry-v7159.js`
- `reading-migration-preflight-v712.js`、`reading-v2-dual-read-v713.js`、`reading-save-budget-v709.js`、`web-library-v7233.py`、`web-versions-v7233.py`
- `surface-items-v7230.py`、`pdf-spread-latency-v678.py`、`pdf-scan-v7217.py`、`library-preference-top-v7186.py`、`library-preference-divider-v7209.py`
- `live-photo-volume-v7208.py`、`surface-resume.py`、`bookshelf-p0p1.py`、`relay-anchor-v7229.py`、`relay-repeat-v7229.py`

## 同版本接力回归修复

- 首次 [GitHub 主 CI](https://github.com/smartahou/just-fun/actions/runs/52107629121) 已通过大库专项，但在平板重复扫码时授权保持断言失败。本地延迟打开正文 1.3 秒后重现。客户端在连接尚未结束时收到新的 URL 片段会直接刷新页面，过期二维码虽被正常拒绝，正在打开的书也随页面丢失。
- 连接期间立即从地址栏取走票据，最多暂存最后一次扫码。等本次连接处理结束再校验，过期票据保持当前会话不变。再次接入有效的新会话仍会重建阅读器。服务端验证规则不变。
- `tests/relay-repeat-v7229.py` 增加对工作区读取的可控暂停，加载中重扫旧码在旧构建触发 `scan reloaded the opening reader`，修复后连续两次通过，另保留完全打开后重扫、断网重连、第二标签页接管和原文件校验。临时延迟正文场景也已复测通过。
- 修复后重新运行上表中五个 v7237 脚本的普通规模，以及 `relay-v7228.py`、`relay-anchor-v7229.py`、`remote-scope-v7230.py`、`remote-v7230.py`、`remote-reconnect.py`、`remote-panel.py`，均通过。
- 重新执行 `node scripts/build.js`，本次接力修复的工作区 `sourceSha256` 为 `da13857f9dca1427c4c96327650440fe02afd06d83071003d002d69ee3804b1d`。

## 同版本封面请求取消修复

- [接力回归](https://github.com/smartahou/just-fun/actions/runs/52109736475) 的交接、进度与权限断言通过，随后收集到未处理的 `AbortError`，同一提交重跑仍有异常。Chromium 三倍 CPU 降速重现，记录到桌面端 PDF.js 的 `PDFFetchStreamRangeReader.cancel`。封面还在申请数据时立即打开书籍，取消可能早于库内准备好接收拒绝的读取操作。
- 书架与对决封面改用 PDF.js 公开的 `PDFDataRangeTransport`，每次分段请求立即处理失败，校验 206、范围、文件大小和实际响应字节数。取消时中止同一封面的所有请求。未过滤浏览器异常，保留阅读器、书桌预览和 PDF.js 版本。
- `pdf-budget-v7237.py` 和 `--large` 通过，补测首个请求中途取消、409 后不显示错误封面、下一任务成功绘制。临时压测 96 次封面抢先取消，共发起 387 个请求，均带 Range，队列清空，未捕获到未处理的拒绝。三倍 CPU 降速的接力测试复跑两次通过。
- 封面修复后复跑通过的脚本包括 `book-scale-v7237.py`、`relay-v7228.py`、`relay-repeat-v7229.py`、`relay-anchor-v7229.py`、`pdf-scan-flow-v7227.py`、`surface-items-v7230.py`、`bookshelf-repair-v654.py`、`pdf-scroll-v661.py`、`pdf-pinch-v664.py`、`bookshelf-ux-v653.py`、`remote-v7230.py`、`pdf-spread-latency-v678.py`。
- `node scripts/build.js` 通过，最终工作区 `sourceSha256` 为 `4cc5fcc82bf9079d76eeb4fd99113df827de92c14cb2dcf077970157ce7929c2`。

## 影响面及未测范围

- 未在多 TB 不同内容、机械硬盘、网络盘、真实私人图库、iPad 或安卓实机上测试。十万本目录与单本大 PDF 分开验证。未运行本机全量发布门禁。
- 未改动用户库的存储格式。首次加载照片仍需取全库紧凑元数据，首次建库或大批量变更仍需枚举、写入。文件系统若漏报原地编辑，稳定大图库可能要等八轮兜底检查才能发现。旧客户端只传编号时无法核对旧窗口看到的版本，大小和修改时间均相同的替换也无法靠这两项判断。
- 服务端每轮仍扫描筛选候选。PDF 分段请求量依赖文件结构。当前数据只说明样本能正常工作，不能作为所有设备的延迟和内存上限。
