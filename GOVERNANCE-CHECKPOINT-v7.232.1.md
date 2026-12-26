# v7.232.1 · 全屏遥控、静音与书桌续读

## 复现与修复

- 电脑进入原生全屏后，遥控原先切换了后台列表，手机标题会变，屏幕上却仍在播上一条。现在上一条和下一条走原生全屏切换逻辑。遥控读写、书桌记录和暂停恢复都使用实际播放的元素。
- 静音后切换到预加载视频会再次出声，取消静音再切回时也可能沿用旧的静音状态。现在在目标视频首次播放前传递静音值，退出全屏时交还给对应播放器。只在同一次播放中传递。遥控触控板等待双击期间点下一条，原先还会向新视频补发一次播放切换。现在切换前取消等待中的单击和长按加速。
- 书桌已保存 PDF 夜览和增强，恢复逻辑却只在平板接力入口执行。现在两个入口在 PDF.js 首次渲染前统一恢复缩放、夜览、增强和按钮状态。测试刷新后核对第 4 页、145% 缩放、两个按钮和实际页面样式。
- 仿纸书能把相邻章节排到同一页。仅按当前章节重新排版，测试文章从视频切回后左右页的起点从 2891、3416 退到 1992、2517，关闭又保存了偏早的位置。现在书桌另记排版起始章，在既有章节窗口内补齐前文再分页，跳过标记为封面的章节，切书或跳章后放弃过期恢复。相同窗口和字号下，测试两页起点恢复为 2891、3416，关闭后保存的偏移也为 2891。

## 实际执行

在隔离临时目录中使用合成媒体和本地测试文章。Python 使用 `PYTHONUTF8=1`。

- `node scripts/build.js` 和 `node --check dist/douyin.js` 通过。主工作区 `sourceSha256` 为 `648274efbdb9a3212fcc95bef999deaf0c46aed09e96e92b9df39595314f8057`，与文件哈希一致。`git diff --check` 通过。
- 主工作区逐一运行 `py -3.12 -B tests/<名称>.py` 通过，共 11 项。`surface-spread-v72321`、`surface-v7230`、`remote-v7230`、`surface-items-v7230`、`remote-scope-v7230`、`fullscreen-progress-v731`、`web-reader-v7231`、`epub-render-v732`、`relay-v7228`、`relay-repeat-v7229`、`relay-anchor-v7229`。
- 主工作区逐一运行 `node tests/<名称>.js` 通过，共 21 项。`reader-backtracking-v7120`、`paged-forward-boundary-v7103`、`reader-exact-folios-v7111`、`reader-incremental-pagination-v7119`、`reader-rapid-turn-v7121`、`hls-teardown-v7149`、`catalog-integrity-v7202`、`reading-save-budget-v709`、`reading-durable-save-v714`、`deploy-deps-v7145`、`lan-ipad-v7128`、`request-body-v7164`、`reader-interactions-v766`、`reading-position-v765`、`reading-progress-annotations-v7107`、`aged-paper-default-v768`、`reading-toolbar-v7109`、`media-speed-v7151`、`pdf-geometry-facade-v706`、`pdf-projection-v707`、`reader-continuous-chapters-v7117`。
- 额外使用 WebKit 模拟移动端，桌面端使用 Chromium，在内存中替换遥控测试的手机浏览器与扫码步骤。ZXing 解码桌面实际渲染的视频、PDF、TXT 三张二维码，链接均与配对地址一致。遥控测试通过，包括原生全屏切换、首次播放前的静音值、快速切换、长按中断、翻页和断开连接。
- 隔离工作树中另跑过 `py -3.12 -B tests/reader-glass-v7223.py` 和 `py -3.12 -B tests/pdf-pinch-v664.py`，均通过。

## 影响与未验证

仅修改客户端播放、遥控、书桌和阅读恢复路径。书桌本地引用新增可选的 `spreadStart`，旧引用、超出章节窗口或有更新进度时沿用原有定位方式。改变字号、屏幕尺寸后仍会重新分页。未改媒体文件、服务端权限或依赖版本。

未运行全量发布门禁。未用真实 iPad、安卓平板或手机在家庭 Wi-Fi 下验证切换时的声音、锁屏重连和多指手势，保留在 `PENDING-ACCEPTANCE.md`。
