# v7.248 · X（Twitter）公开视频收藏试用

## 原因与范围

原扩展仅把抖音页面交给视频采集器，其他页面默认提取网页正文。旧 ZIP 在隔离 Chromium 中点击带受保护视频的模拟推文，显示「文章已收藏」。原有队列按页面 URL 判重，同一帖子下的多个视频会占用同一键。服务端也只识别数字抖音作品号和对应的媒体域名。

- 扩展 2.2.0 在点击时按当前网址、推文时间链接、可见播放器和右键目标定位推文。支持 x.com 及 twitter.com。多个可见候选无法确定目标时提示打开原帖。选择文本仍可走选段流程。没有新增权限、常驻脚本或对 X 的后台查询，不读取 Cookie。
- 只提取所选推文和播放器提供的作者、文本、媒体编号和播放档位。在扩展后台重新校验，按短边、像素数、码率选取同一附件的最高可识别独立 MP4。跳过明确受限的帖子，不把 blob、分片列表或引用推文当作当前帖的视频。
- 按帖子号与媒体号分别排队、去重和升级，每帖最多四个视频。弹窗汇总进度、文件尺寸和部分失败。无痕请求逐条直存，普通待导入在批量入队前核对剩余空间。抖音继续使用原有数字编号。
- 本机对 X 仅接受与媒体号匹配的 HTTPS video.twimg.com 视频路径，每次跳转重新校验。复用现有传输上限、MP4 尺寸检查、原名和 Hash 写入、另存更高清版本的处理。媒体库保存作者、文本摘要及去掉查询参数的原帖链接。卡片菜单增加「打开原帖」，另开标签页，不携带来源或窗口引用。没有批量修改旧库。
- 扩展 ZIP 构建清单和主 CI 新增 X 模块及回归，更新书房说明与 README。

## 已执行验证

使用 Windows、Node 24、Python 3.12 UTF-8、全新 Chromium 配置、隔离书房与 FFmpeg 合成文件。构建 `node scripts/build.js` 通过，`sourceSha256` 为 `dfb7fa4a40d13d0d17ebe5eaccd4f8713f3f8d7cdb0a649fd83ddd6667dd11f4`。从本机接口取得的 2.2.0 ZIP 共 10 个文件，与扩展源码逐一核对通过，SHA-256 为 `472668fa25f44453e6b7aaf4640e69875f39a1a6bcd554b3c08f5f74123b900c`。

- `tests/x-capture-v7248.py` 在真实浏览器中使用合成页面验证 GraphQL 字段、包装后的推文、播放器属性、直接 MP4、时间线歧义、引用内容隔离、清晰度排序、错配和受限来源。补测中复现并修复了包装组件漏识别及多条直链只识别第一条的问题。
- `tests/x-clipper-v7248.py` 通过原始 ZIP 安装的 Chromium 扩展快捷键触发，验证受限内容拒绝、相邻推文隔离、多视频、跨域名去重、离线恢复、部分失败与原帖菜单。独立 MP4 在合成传输中选中 720×1280，跳过更高码率的 576×1024。核对磁盘哈希、ffprobe、作者与标题、原帖链接，媒体库实际播放解码 720×1280。双视频中一条返回 403 时，另一条仍入库，显示「已收录 1/2 个视频」。另外用临时测试脚本检查了 Chromium 明暗弹窗截图和媒体库菜单。
- `tests/video-import-v7239.js`、`tests/clipper-queue-v7240.js` 通过。覆盖媒体和域名绑定、重定向、无痕直存、容量不足、重命名与重载、原名和 Hash、升级及回滚。先复现只剩一个队列位置时部分入队，修复后整批拒绝并提示。
- 抖音与文章采集回归 `tests/douyin-clip-v7239.js`、`tests/clipper-action-v7240.py`、`tests/clipper-flow-v7239.py`、`tests/web-clipper-v7233.py` 通过。
- 相关回归通过。运行了 tests 下的 `web-quick-v7239.py`、`web-fetch-v7231.js`、`web-article-v7231.js`、`web-extract-v7233.js`、`web-snapshot-v7231.py`、`web-versions-v7233.py`、`web-library-v7233.py`、`web-reader-v7231.py`、`web-links-v7233.py`、`request-body-v7164.js`、`write-origin-and-instance-lock-v7152.py`。只读诊断 `node dist/douyin.js --doctor` 显示未触碰媒体目录，`py -3.12 -B tests/release-gate-v703.py --self-test` 通过 5/5。

## 验证边界

隔离 Chromium 访问 X 官方文档中的示例原帖，主文档返回 HTTP 403，未取得真实页面结构。媒体字段参考 [X 数据字典](https://docs.x.com/x-api/fundamentals/data-dictionary)。自动化使用本机模拟推文、媒体响应和合成视频，未下载真实第三方视频，未验证实际账号、真实站点的当前页面结构、用户网络到视频 CDN 的可达性或 Edge 实机。仅支持当前页面可识别的公开独立 MP4，不处理登录拦截、受保护内容、分片合流、直播或 GIF。未运行历史全量门禁。
