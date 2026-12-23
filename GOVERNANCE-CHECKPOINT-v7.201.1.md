# Just Fun v7.201.1 项目评估与修复建议

评估基线为 [v7.201 的主分支提交 64048d6](https://github.com/smartahou/just-fun/tree/64048d65573b43b5a316ce5531c6b3915a259ffe)。以下行号均对应这份源码。评估使用 Windows、隔离临时目录、合成素材和浏览器，不接触个人媒体。

**建议先暂停扩大使用范围，下一轮集中处理误删、索引丢失和笔记覆盖。** 锁定依赖的独立构建与主 CI 产物一致，普通文件操作、笔记单页保存和多项媒体处理专项能通过。风险集中在同一路径先后对应不同文件、同一份笔记同时被两个页面修改，以及读取失败后仍然更新索引等场景。仅验证单次操作成功会漏掉这些问题。

## 使用前先确认

- **同时启用 Hash 和密码的库**累计三次密码错误会尝试清空整个所选普通目录，包括子目录与非媒体文件。成功验证会清零计数，只有密码的库走拒绝登录分支。源码将部分旧库按两项均开启处理，不能只看本次启动参数。见 [库设置](src/server/10-security-and-settings.js#L133)、[清理范围](src/server/10-security-and-settings.js#L683)、[错误计数和清理分支](src/server/10-security-and-settings.js#L875) 及 [既有测试约定](tests/security.py#L26)。这是现有设计，**仅审阅，未触发清空流程**。建议默认锁定，若保留清空能力，单独征得明确同意并展示作用范围。已有库的策略变更需要所有者单独决定。
- 先保存一份**目标目录之外**的独立备份，包含原文件和隐藏的 `.douyin-nav-cache`。使用 Hash 的库尤其依赖原名映射。应用内的 `.bak` 会滚动更新，程序回退也不会恢复数据。密码不确定时先停止重试。
- 修复前避免改名后立即复用旧文件名。发现同名重导或标签落错对象时，暂停对相关条目删除、移动和批量编辑。编辑一份笔记只保留一个页面。磁盘读写报错时先停止写入并保留现场。

## 第一优先级 · 可能误删文件或覆盖用户数据

| 问题 | 实际观察及根因 | 建议与验收条件 |
| --- | --- | --- |
| P0-1　新旧图片共用标识 | 原名库把 `one.png` 改名为 `two.png`，随后写入新的 `one.png`。两条记录都得到 `81e0d8744ae83c43`。给新图打标签，旧图被标记。用新图的 key 删除，接口成功，磁盘只剩新图。[入库按路径计算 key](src/server/30-media-library.js#L650)，[改名保留旧 key](src/server/60-http-router.js#L698)，[删除取第一条](src/server/60-http-router.js#L1400)。 | 先在读写入口检测重复 key，对歧义条目拒绝变更。新条目分配稳定、全库唯一的 ID，改名移动保留 ID。旧库先只读列出冲突，保留备份，无法确定归属的标注和偏好交由用户确认。用不同内容的两张图覆盖改名、移动、原路径重用、重启、标记与删除，逐一核对磁盘内容。 |
| P0-2　Hash 子目录短暂不可读后丢失原名映射 | 对已入库的 `pics` 子目录注入一次扫描期间的读取错误 `EIO`。恢复读取后重新扫描，匿名文件仍在，主索引和备份均已失去原记录。[读取失败直接返回](src/server/30-media-library.js#L478)，[未被发现就移除记录](src/server/30-media-library.js#L551)，[保存时轮换备份](src/server/20-catalog-and-backup.js#L347)。无扩展名的匿名文件无法靠普通扫描找回原名。 | 记录扫描完整性，失败子树保留旧索引并提示重试。只在父目录成功枚举、确认条目消失后清理。模拟目录和单文件读取失败，恢复、再扫描、重启后校验原名、ID、标签和备份。 |
| P0-3　两个页面编辑同一笔记会静默丢字 | A 只改正文并保存，B 只改标题。B 首次提交得到 409，刷新后直接重发旧的整份笔记。服务端修订号从 2 增至 3，页面显示“已保存”，正文却恢复到 A 修改前。见 [重试逻辑](src/client/scripts/99-reading.js#L282)、[保存整条笔记](src/client/scripts/99-reading.js#L1586)、[版本检查](src/server/46-reading-and-notes.js#L221) 和 [整条替换](src/server/46-reading-and-notes.js#L330)。 | 笔记保存保留编辑起点和修改字段。互不重叠的修改可合并，同字段冲突保留两份并提示选择。增加两页改不同字段、同时改正文、一页删除另一页仍编辑三种回归，验证刷新后内容与保存提示一致。 |

## 第二优先级 · 写入、恢复与关键功能

| 问题 | 证据 | 建议与验收条件 |
| --- | --- | --- |
| 大库可写出自身读不回的索引 | 真实源码模块在临时目录保存 85,000 条带标签的模拟记录，首次大写入成功，文件为 79,271,907 字节。下一次保存失败，再加载回退到旧的空备份。这里 85,000 只是样本，实际阈值取决于记录大小。[读取上限 64 MiB](src/server/15-metadata-vault.js#L5)，[写入缺少同等检查](src/server/20-catalog-and-backup.js#L335)。[启动会尝试用备份覆盖主文件](src/server/70-watch-and-lifecycle.js#L327)，该覆盖步骤仅审阅。 | 写入前按最终落盘字节数校验，超限时保留主文件与备份，提供独立导出。将超限与损坏区分。测试边界前后、首次保存、增量保存与重启，随后评估分块索引。 |
| 磁盘满后报告失败的修改又被提交 | 对索引临时文件写入注入 `ENOSPC`。改标题返回 500，磁盘标题不变。解除故障后仅改标签，失败的标题随之落盘。[标题先改内存](src/server/60-http-router.js#L878)，[标签已有回滚](src/server/60-http-router.js#L751)。 | 统一用候选副本保存，成功后替换内存，或在失败时完整回滚。验证失败后立即读取、其他写入后读取、重启读取三者一致。 |
| Windows 笔记恢复中止 | 模拟主文件损坏、备份有效。状态接口报告可恢复，提交确认后收到 500 和 `EPERM: fsync`。损坏副本已生成，主文件与备份仍在。[留存文件只读打开后同步](src/server/46e-reading-recovery.js#L49)。同一临时文件用只读句柄同步失败，读写句柄成功。 | 对留存副本使用可写句柄，保留同步与字节校验。Windows 下覆盖主文件缺失、损坏、备份失效、恢复中断，确认损坏原件、有效备份都保留，重开笔记可读。 |
| 增强视频完成后无法正常播放 | 用 FFmpeg 缩放替代 Video2X 推理，实际运行分段、校验、入库与 HTTP 读取。原名和 Hash 两种模式下，开启封面时发布均返回 400“非法素材目录”，关闭封面时发布均返回 200，但请求成片字节范围均为 500。四组原片请求均为 206，哈希未变。[成片写入 `root`](src/media/25-video-enhancement.js#L394)，[路径函数要求根目录用空值](src/server/20-catalog-and-backup.js#L1030)，[封面读取路径](src/server/30-media-library.js#L1078)。 | 统一媒体目录表示并兼容已生成记录。四组组合均需验证成片可播放、重启后仍可读、原片未变。现有 [测试启动器](tests/isolated.py#L40) 默认关闭封面，需增加默认配置覆盖。 |
| 画中画切到缺片 HLS 仍播放旧视频 | 页内小窗从普通视频切到缺少分片的列表后，标题和目标 key 均已切换，播放地址仍指向上一个视频，时间从 0.51 秒增至 1.21 秒。[换源提前返回](src/client/scripts/50-video-playback.js#L59)，[小窗继续更新并播放](src/client/scripts/99f-picture-in-picture.js#L95)。 | 切换失败时清空旧来源，提示重试或跳过，防止评分、收藏落错对象。验证普通视频 → 缺片列表 → 正常视频，三次检查标题、来源和操作对象。 |

### 阅读和图库的连续操作

1. **EPUB 切换到 TXT 后串书。** 关闭 EPUB 后在同一页面打开 TXT，章内滚动到 3,593 / 5,989 像素。保存比例为 0，重开回到顶部，切纸书模式出现上一本 EPUB 的正文。刷新后直接打开 TXT 的对照组能恢复到 3,593 像素。旧章节的六个节点均已离开文档，[进度计算](src/client/scripts/99-reading.js#L1032) 与 [分页分支](src/client/scripts/99-reading.js#L2882) 仍按章节数组非空判断。建议 [换书时](src/client/scripts/99-reading.js#L454) 统一清空章节、分页和等待中的任务，异步结果核对书籍 ID 与本次打开序号。验证换书、重开和摘录只引用当前书。
2. **EPUB 快速滚动会停在假书末。** [历史用例](tests/epub-render-v732.py#L177) 本次失败，滚动前后均为 5 章。它在开书恢复期滚动，容易被锚点复位。另做真实滚轮对照，等待 1.5 秒后快速触底，六章只挂载五章，继续下滚仍为五章，向上回滚才补第六章。慢滚能继续。[150 毫秒节流](src/client/scripts/99-reading.js#L3976) 会跳过最后一次滚动，[加载完成](src/client/scripts/99-reading.js#L909) 也未复查边界。建议补一次延迟检查，分开测试恢复期、快速触底和加载中的继续滚动。
3. **PDF 切页后立即退出丢位置。** 三页合成 PDF 已显示 3 / 3，约 160 毫秒后关闭，1.2 秒后服务端仍记录第 1 页，重开也是第 1 页。[延迟 900 毫秒保存](src/client/scripts/99a-pdfjs.js#L170) 被 [关闭流程](src/client/scripts/99-reading.js#L1093) 取消，退出补写又排除了 PDF。建议关闭前提交最后页，确认成功后再标记为已保存。
4. **切到图片后偏好工具栏仍操作视频。** 点击图片页“偏好排序”，图片排序标志仍为关闭，两个图片卡片均无置顶按钮。[偏好栏绑定了创建时的类型](src/client/scripts/99e-library-preference.js#L33)，[媒体视图重绘](src/client/scripts/40-library-cards.js#L249) 未同步刷新工具栏。对照实验仅在浏览器里按当前类型重建该栏，两个按钮随即出现，视频、图片、书籍置顶及重载校验均通过。建议把偏好栏与当前类型、标签和排序状态一起刷新，覆盖视频 → 图片 → 音频 → 图片的往返和标签增删。

## 发布质量与测试可信度

**主 CI 多次出现相同阻塞。** 核对 [v7.199](https://github.com/smartahou/just-fun/actions/runs/49981348282)、[v7.200](https://github.com/smartahou/just-fun/actions/runs/49983951256)、[v7.201](https://github.com/smartahou/just-fun/actions/runs/50787358119) 三次主 CI 日志，均在 [置顶用例第 22 行](tests/library-preference-top-v7186.py#L22) 等待两条视频和两张图片，45 秒超时。后置步骤不能计为已通过。建议分开处理以下问题。

- **先修测试素材，再修交互。** 原样复跑同样超时。两段 2 秒的 MP4 与图片同名，[实况照片判定](src/server/30-media-library.js#L1274) 将其归入图片，实测为 0 条视频和 4 张图。临时改成不同名后得到 2 条视频和 2 张图，才暴露上一节的图片置顶问题。单纯延长超时无法解决。
- **门禁清单互不覆盖。** [发布门禁](tests/release-gate-v703.py#L31) 的 37 项 CASES 和 49 项 SMOKE 共 86 项。[主 CI](.github/workflows/reader-continuous-chapters-v7117.yml#L69) 对旧批次只核对计划，另有 17 项直接运行的 Python 专项，按入口文件名与 86 项无重叠，此外还有 Node 测试。建议维护一份包含平台、依赖和用途的清单，分为每次提交必跑、夜间长测、实机验收。优先加入三个 P0 场景和恢复回读。两个已废弃编辑器用例单独迁移或归档。
- **Windows 运行器会误报。** 直接跑 `paged-no-skip-v737.py` 通过 6 项，经 `run-all.py --suite paged-no-skip-v737` 报 [os.killpg 不存在](tests/run-all.py#L32)。另有 116 个顶层 Python 文件包含 `/usr/bin/chromium`。建议统一浏览器定位和跨平台子进程清理，在 Windows 和 Linux 各跑同一个最小套件，单独报告清理异常。
- **部分断言没有验证业务结果。** [倍速专项](tests/pip-rate-v765.py#L28) 写死端口 3899。仅将其改指隔离服务后 7 项通过，但用例未激活 `jfPipSession`，[换片函数](src/client/scripts/99f-picture-in-picture.js#L118) 会直接返回。建议使用随机端口、两段不同视频，明确断言切换前后的索引、播放地址、速度和重开后状态。
- **HLS 的三个测试环境错误需独立处理。** `test:hls` 在首项中断，逐个执行八个脚本，五个通过。[本地扫描](tests/hls-local-v7144.js#L27) 缺少 Buffer，[销毁用例](tests/hls-teardown-v7149.js) 未提供 jfAudioRelease，[移动用例](tests/hls-move-v7150.js#L116) 引用了作用域外的 root。建议修复模拟环境，再用真实播放验证。前文画中画问题有单独的 Chromium 证据。
- **入口与发布说明有漂移。** `--no-drive-awake` 由 [保活日志](src/server/70-watch-and-lifecycle.js#L113) 提示，却被 [参数白名单](src/server/00-bootstrap.js#L260) 拒绝，和 `--doctor` 联用也无法启动。[旧 ZIP 脚本](scripts/release.py#L6) 仍固定 v6.56 和 30 项，现有运行器为 37 项。建议清楚标记历史工具，把安装、备份、恢复和风险提示放到 README 最前面，历史版本说明迁入变更日志。

## 性能、界面和可维护性

| 实测或源码观察 | 下一步 |
| --- | --- |
| **首页重复传输约 25 MiB。** Chromium 1440×900 和 390×844 分别首开与刷新，四次均为 HTTP 200，HTML 正文均为 26,276,862 字节。三份字体合计原始 14,297,112 字节，[内联进 CSS](scripts/build.js#L143) 后仅字体 Base64 就约占页面 73%。[首页](src/server/60-http-router.js#L93) 未返回 ETag 或压缩编码。 | 保留离线单文件分发，参照现有 PDF 资源模式按需提供带内容版本的字体、纸张图片和阅读资源。分别测视频首屏传输量、首次打开书籍和再次打开耗时，校验断网可用、字体回退及分页稳定。 |
| **索引有条件请求，变化时仍返回全量。** [合成图片基准](scripts/benchmark-library-v709.py) 在本次 Windows 运行中，1,000 / 5,000 个文件从启动到接口可见分别为 2.766 / 5.891 秒，响应为 631,814 / 3,158,692 字节，未变化时均为 304。脚本内的 Linux 环境标签是固定文案。这是单次小文件实验。 | 保留 [ETag](src/server/60-http-router.js#L426) 与视频虚拟列表。先量化一次标签修改触发的序列化、传输与重绘，再按需要增加增量同步。将读写耗时、响应字节和内存峰值分开记录。 |
| **窄屏笔记可用空间有限。** 两档宽度均通过基础几何测试，首页无横向溢出。390 像素宽时仍同时显示笔记列表和编辑器，标题可用宽度约 208 像素，导出操作换行。 | 窄屏默认一次展示列表或正文，用返回操作恢复列表位置。保留桌面并排视图。验收长标题、软键盘、输入法、缩放和返回后的未保存提示。 |
| **共享状态与样式覆盖集中。** [阅读脚本](src/client/scripts/99-reading.js) 4,075 行，[阅读样式](src/client/styles/41-reading.css) 4,551 行。12 份项目 CSS 共 4,420 处 `!important`，超过 3,307 预算 1,113 处。检查工具在阅读样式中标出 283 处被覆盖声明。[级联测试](tests/css-cascade-v704.py#L16) 还固定断言只有 6 个文件。 | 优先让每本书拥有独立的章节、进度和异步任务状态。保留现有拼接架构，按功能拆小。样式按页面建立预算，文件数量从清单读取。每批清理都比较截图、几何和键盘焦点，不直接执行批量删除。 |

## 推荐交付顺序

1. **先保护存量数据。** 交付只读重复 ID 检查、歧义写入拦截、不完整扫描保护和笔记冲突处理。同步安排一次隔离备份恢复演练，针对组合模式清空策略做独立产品决策。三个 P0 的回归需检查磁盘和重启后的数据。
2. **恢复可用的发布检查。** 并行修复实况照片测试素材、工具栏绑定、Windows 运行器和 HLS 测试。单独报告数据、阅读、媒体三组结果，避免一项失败掩盖后续项目。每个重要功能都验证保存后的实际读取。
3. **按用户路径修复。** 先做索引容量、磁盘写满和 Windows 恢复，再修跨书状态、PDF 退出、快速触底及视频发布和换源。把 [待实机验收](PENDING-ACCEPTANCE.md) 中的 16 条记录按场景去重，优先验证长任务取消与重启、成片播放、真实音画和系统小窗。
4. **最后优化体积与维护成本。** 用首次和二次访问字节数、读写耗时、界面截图判定效果。在有数据支持时再决定是否迁移索引存储。

## 本次变更和验证记录

**实际变更**　新增本评估并更新 README 顶部的风险提示和版本记录。基线 `package.json` 为 7.201.0，锁文件与 README 仍为 7.200 系列。包版本与锁文件不一致导致 `test:deploy-deps` 失败。本次统一为 7.201.1 后该专项通过。依赖版本、应用源码、测试、CI 配置与用户数据均未修改。自动更新器按提交号比较版本，新提交仍可能引发重新构建和[上一运行版的轮换](scripts/local-deploy-v723.js#L120)。文中的功能修复均为建议。

**构建**　Windows x64，Node 24.19.0、Python 3.12.10、FFmpeg / FFprobe 8.1.1。Python 测试启用 UTF-8，Pillow 和 tinycss2 装在隔离临时目录，浏览器使用本机 Chromium 路径兼容配置。`node scripts/build.js`、`node --check dist/douyin.js`、`node dist/douyin.js --doctor` 通过，PDF.js 6.4.299，203 项资源。

| 环境 | sourceSha256 |
| --- | --- |
| 工作目录，版本记录更新前后相同 | `61db1d64df83516d3fb5c79d546be3a57323f9393a7037851be6e818d7b49b3f` |
| 独立目录执行 npm ci 后构建，与 v7.201 主 CI 构建一致 | `daff15ee9b9973b15c46c42b31068c4e429db91160db42a30f3e3a26b3a0f162` |

两次构建的原始哈希比较失败。本机 `npm ls --depth=0` 报主依赖目录缺少 hls.js，构建使用 [备用依赖路径](scripts/build.js#L35)。在内存中只移除 HLS 模块路径注释里唯一的 `.jf-build-deps/` 前缀，哈希即与干净构建相同。建议以锁文件安装的隔离构建为发布依据，并分别记录备用构建结果。

**实际通过的抽样**

- Node 专项包括 `test:runtime-cleanup`、`test:video-enhancement`、`test:audio-enhancement`、`test:pip-queue`、`test:portrait-motion`、`test:library-preference`、`test:request-body`、`test:reading-controls`、`test:reader-rapid-turn` 和版本同步后的 `test:deploy-deps`。
- Python 直接运行通过 `visual-contract-v703`、`notes-one-surface-v682`、`notes-commonmark-v732`、`reading-save-budget-v709`、`reading-durable-save-v714`、`paged-no-skip-v737`、`video-export-quality-v7187`、`file-operations-v726`、`move-collision-v726`、`library-scroll-v7172`、`live-photo-v644`、`pip-immersion-v7175`、`open-source-contract-v7241`、`legacy-notice-retirement-v7242`。门禁自检 5/5，批次计划 37 项检查通过。
- HLS 独立执行通过 `hls-large-v7146`、`hls-over64-v7147`、`hls-sniff-v7148`、`hls-ts-http-v7148`、`hls-ffmpeg-v7146`。带修改的浏览器对照实验单独记录在上文，不计作原测试通过。

**实际失败或受限**　除上文的 HLS、Windows 运行器和构建差异外，`reading-recovery-v715`、`epub-render-v732`、`library-preference-top-v7186`、`library-preference-v7168`（图片标签按钮等待超时）、`css-budget-v703` 和 `css-cascade-v704` 均失败。级联检查首次缺少依赖，补齐后仍因 283 处覆盖失败。

**未运行**　未运行 `--full`、`--smoke` 或门禁报告复核 `--verify`，未执行密码错误清空测试、真实用户库迁移、实际断电与坏盘测试、真实 Video2X 推理、系统置顶画中画和 iPad 实机验收。这里的 I/O 错误由临时进程模拟。未测内容不能据此判断通过。
