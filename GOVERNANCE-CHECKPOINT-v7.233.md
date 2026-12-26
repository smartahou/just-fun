# v7.233 · 网页收藏、连续阅读和带来源的摘录

## 实际问题

- 原来的导入只接收网址，正文判定依赖少数站点结构。服务端无法看到浏览器运行脚本后才显示的文章。压缩响应、复杂表格、懒加载图片和站点推荐区也会影响结果。
- 点击外链会离开阅读器，已有副本无法单独补图。重新提取后的段落顺序、分页和图片数量可能变化，沿用旧书的偏移会让笔记指错段落。书架按路径生成 ID，删除后用相同文件名重建也会重用原 ID。
- 原摘录依赖当前书架补充来源信息。正文图片晚到，或临时高亮改变段落结构，都可能让流式回跳再次滚到章节开头。玻璃主题下的长标题也会挤压窄屏工具栏。

## 修复与影响

- 改进正文选择、标题、署名及日期提取，支持结构化数据、图片候选、图注、列表、代码和表格。过宽表格按记录展开。gzip、br、deflate 在解压前后都限制体积。继续使用公网地址和重定向检查，下载不携带浏览器身份，原网页脚本不进入 EPUB。
- 本机书房可粘贴链接或正文。预览只缓存已读取的文档，最多 4 份，3 分钟失效，确认后基于同一正文排版。进度查询只回传当前任务的阶段和图片计数，支持取消和失败后重试。周刊原站不可用时按限定的期号回退到作者存档，显示来源，无发布日期时不推测。
- 可选的 Chrome / Edge Manifest V3 扩展通过用户点击采集已显示的文章或选段，仅向同一浏览器中唯一匹配的本机 Just Fun 标签页交付。经过预览确认后保存。排除表单、隐藏内容和常见敏感参数，不读取浏览器 Cookie。扩展随构建嵌入，可从导入框下载，不自动安装。
- 本机文中外链可选阅读器、稍后阅读和浏览器。保留返回路径、阅读模式、当前页及位置，原笔记或进度保存失败时停止切换。稍后阅读复用书籍标签。书房可按来源、状态筛选，也可搜索作者和日期。
- 书架按网址复用最近保存的副本。更新与补图产生独立文件，保留旧版、旧进度和旧笔记。补图从旧版包内记录读取失败地址，不重新抓取正文。新摘录及标记保留文章、章节、地址、作者和可用日期。只用原书 ID 回跳，删除后仍可查看来源。未批量修改历史笔记、书籍或标签。
- 同步主线 v7.232 与 v7.232.1，沿用最新的仿纸书跨章起点。新专项加入统一 CI。未变更 PDF.js 和 npm 依赖版本。

## 实际执行

- Windows 隔离书库中用 Chromium 从界面导入[周刊 425](https://www.ruanyifeng.com/blog/2026/12/weekly-issue-425.html)，原网页识别阮一峰、2026-12-25、12 节和 34 张图。核查 EPUB ZIP 和 XML，观察明暗主题、玻璃模式、390 像素导入框、楷体、字号及仿纸书翻页。在第 3 节选字写笔记，检查书桌的文章、笔记和摘录，验证原文链接、回跳高亮和含片段网址去重。
- 真实网络多轮测试有一次原站和备用请求都超时，重试后读到作者 Markdown 存档。存档无日期，早期临时检查把原站日期用于存档导致断言失败。补充来源标识并分开核对。原站和存档均有取得 34 张图的记录，最终一次完整交互取得 33 张并显示 1 张可补。缺图重试、原版字节不变及新版本分离在合成书库验证。截图过程中 Chromium 曾退出，改用 Playwright 随附完整 Chromium 单独复测通过。
- 网页专项均通过。Node 运行 `web-fetch-v7231`、`web-article-v7231`、`web-extract-v7233`。设置 `PYTHONUTF8=1` 后用 `py -3.12 -B` 运行 `web-snapshot-v7231`、`web-reader-v7231`、`web-versions-v7233`、`web-library-v7233`、`web-links-v7233`、`web-clipper-v7233`。覆盖解压、限额、离线重启、Hash 模式、令牌淘汰、错误来源、进度与取消、补图、偏好排序、版本、宽窄屏、纸书和流式连续阅读、摘录来源和删除后的回跳保护。扩展使用内置下载包和真实本地阅读器，临时清单只增加合成文章域以模拟工具栏授权。
- 相关回归通过 `npm.cmd run` 的 `test:reading-print`、`test:epub-paper`、`test:reading-controls`、`test:reading-progress`、`test:reader-toolbar`、`test:caption`。Node 还运行 `reading-durable-save-v714`、`reader-interactions-v766`、`epub-selection-v7129`、`deploy-deps-v7145`、`request-body-v7164`、`reading-position-v765`、`reader-continuous-chapters-v7117`。
- Python 回归通过 `epub-selection-v7129`、`epub-render-v732`、`reader-glass-v7223`、`books-hash-epub-v697`、`notes-one-surface-v682`、`notes-picker-consistency-v666`、`surface-items-v7230`、`surface-spread-v72321`、`relay-v7228`、`write-origin-and-instance-lock-v7152`、`library-preference-v7168`、`reading-durable-save-v714`、`bookshelf-p0p1`、`notes-commonmark-v732`、`pdf-optimize-ui-v7222`、`liquid-glass-v7214`。另运行 `tests/run-all.py --check-plan`，核对 37 个套件、4 批计划。
- Windows 临时目录被占用曾导致快照和实例锁用例报错，单独复跑通过。书架新测试曾假定旧版必在首位，与偏好排序冲突。改为按版本查找后验证旧版缺图和第二版修复，复跑通过。
- `node scripts/build.js`、`node --check dist/douyin.js`、`git diff --cached --check` 通过。构建报告 sourceSha256 与文件 SHA-256 相符，为 `905d8b441784ad583a23e97cae457825942769a3a8e4f7830cd2524768fdb806`。

## 边界与未运行

- 未运行全量门禁、历史两个失效笔记用例、Edge 实机、真实工具栏手动授权、登录及付费网站、平板实机。未实等 180 秒，已验证缓存淘汰、令牌消费和服务重启的失效路径。
- 仅处理可提取的文章。图片单张 4 MiB、总计 24 MiB，最多尝试前 48 个地址，超限地址不参与补图。图片访问受限、断网和站点结构变化仍可能造成缺失。早期版本没有补图记录时可另存新版。
