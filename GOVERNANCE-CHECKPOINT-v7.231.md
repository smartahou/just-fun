# v7.231 · 网页阅读实验

## 需求与原因

- 书房只扫描本地书籍。网页有独立样式、脚本、导航和评论区，直接加载远端页面也无法把它的选区稳定地定位到现有书籍、章节和文字偏移。原有 TXT 和 Markdown 分段路径不提供完整的图文纸书和 EPUB 摘录体验。
- 同一个网址的内容可能更新。如果重开时重新提取，原来的阅读位置和笔记可能指向另一段文字。实测另一个问题是只有文字摘录的笔记在列表里显示「尚无内容」，读者无法从预览识别刚保存的内容。

## 改动与影响

- 本机书房刷新按钮旁新增「导入网页」。从公开网址读取静态正文，用标题生成目录，保留段落、强调、代码、列表、可用插图和网页链接。插图失败时保留可用的替代文字，并提示缺图数量。阅读器提供「查看原文」，外部链接在新标签页打开。原有本地 EPUB 的外链处理不变。
- 文章以普通 EPUB 保存到当前媒体目录的 `网页收藏`，沿用书架扫描、Hash 文件名映射、阅读进度、纸书分页、高亮和笔记。来源、标题与目录随文件保存。同一网址忽略片段，保留查询参数，再次导入直接打开副本。没有自动刷新或后台订阅。写入失败清理临时文件，拒绝符号链接目录和覆盖同名文件。
- 笔记中显示网页标题和节号，点「回到文章」跳至摘录。所有只有文本摘录的笔记在列表预览首段摘录。未改变笔记存储结构。
- 复用同源写入检查，限制本机发起。正文、重定向、插图共用公网地址校验，连接使用已校验的 DNS 结果，不带浏览器凭证。最多 4 次重定向，正文 2 MiB，插图 48 个地址、单张 4 MiB、最多保存 24 MiB。一次只导入一篇，允许取消。周刊路径精确匹配时，原站未返回可用正文可按期号尝试作者公开的 Markdown，不向仓库转发原始查询参数。
- Node Worker 使用锁定的 parse5、fflate 和已有 markdown-it，按允许的标签重建文章，不执行源网页脚本。构建时嵌入单文件，无需在运行时安装依赖。没有改动 PDF.js 版本。新增四项专项并接入统一 CI。

## 实际验证

- 在 Windows 临时书库中用 Chromium 从界面导入 [科技爱好者周刊第 425 期](https://www.ruanyifeng.com/blog/2026/12/weekly-issue-425.html)。三次实际导入均得到 12 个目录项及 34 张插图。核对 EPUB ZIP 完整性和 XML 解析，检查明暗主题、楷体与字号、仿纸书翻页、封面、液态玻璃和 390 像素宽的导入弹窗。选取第 3 节文字建立笔记，从笔记回到文章后验证原文高亮，带片段的重复网址命中同一本书。在合入 v7.230 的构建上，验证书桌能同时列出周刊、笔记和摘录。未把网页、插图或测试笔记提交到仓库。
- 专项 `node tests/web-fetch-v7231.js`、`node tests/web-article-v7231.js`、`py -3.12 -B tests/web-snapshot-v7231.py` 和 `py -3.12 -B tests/web-reader-v7231.py` 通过。使用离线模拟和合成文章，覆盖地址、重定向和大小限制，脚本及广告过滤，插图与外链，写入中断、重复文件、目录联接，备用来源、Hash 模式、取消并发、排版与选择、笔记正文及摘录、离线重启去重与笔记回跳。
- 初次运行 `epub-paper-slips-v780.js` 发现新脚本插入了纸书标签和阅读器之间。调整拼接顺序后该测试和 `npm run test:epub-paper` 全部通过。另通过 `npm run test:reading-controls` 和 `npm run test:reading-progress`。
- Node 回归通过 `deploy-deps-v7145`、`reading-toolbar-v7109`、`reader-interactions-v766`、`epub-selection-v7129`、`epub-glyph-bridge-v773`、`reading-position-v765`、`reader-continuous-chapters-v7117`、`reading-durable-save-v714`、`request-body-v7164`、`lan-ipad-v7128`。
- Python 回归通过 `books-hash-epub-v697`、`bookshelf-p0p1`、`epub-render-v732`、`epub-selection-v7129`、`reader-glass-v7223`、`liquid-glass-v7214`、`surface-items-v7230`、`write-origin-and-instance-lock-v7152`、`pdf-optimize-ui-v7222`、`relay-v7228`、`notes-one-surface-v682`、`notes-picker-consistency-v666`、`notes-commonmark-v732`。运行 `py -3.12 -B tests/run-all.py --check-plan` 核对 37 个套件的分批计划。
- 同步远端 v7.229.1、v7.230 后，首次书桌回归误用隔离目录里的旧构建，报 `jfDeskItems is not defined`。核实测试路径并切换到主工作区最新构建，四项专项和上述相关回归复跑通过。
- `node scripts/build.js` 与 `node --check dist/douyin.js` 通过。构建报告 sourceSha256 和文件实测 SHA-256 一致，为 `6a8abee3beaed64d47529ee324e147f772ffd298422333ac71d7b074b7f3aed1`。

## 限制及未验证项

- 静态提取依赖网站结构，复杂布局和表格可能简化，受保护的邮箱可能显示占位文字。登录、验证、动态渲染、音视频和强制压缩响应不在此次范围。来源网址含查询参数且 EPUB 内容未加密，请勿导入含私密凭证的链接。
- 未在真实用户媒体库、实体平板或手机上测试，未覆盖其他站点的所有模板和网络环境。未运行全量门禁。
