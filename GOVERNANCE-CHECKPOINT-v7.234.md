# v7.234 · 隔空操控和液态书桌连续操作

## 复现和修复

- **遥控布局**　竖屏网格原先会被长标题撑宽。在 390 像素窗口显示《八字批论选集》完整文件名时横向溢出 31 像素，更长的标题会把播放键和断开键挤出屏幕。现在限制网格列和标题行的最小宽度，保留单行省略和固定按钮。
- **切换视频**　拖动进度时电脑换片，手机松手会按新片 125 秒的时长发出约 115.6 秒的跳转。现在桌面对视频切换计数。进度、收藏、播放切换、长按都带当前序号，执行前再检查。手机收到换片状态会取消旧拖动，同名视频也能区分。双击在第二次按下时停止单击计时，避免稍慢松手触发两次播放切换。PDF 进度条以实际页码为步长。
- **掉网和唤醒**　长按中途掉网，重复发送的加速请求原先会在重连后再次生效。电脑停止更新时，手机的网络连接也可能仍然打开。现在掉网结束当前手势，连续 3.5 秒无状态则暂停操作，保留断开和重试。连接标记原位换成重试按钮，只有收到桌面新状态才恢复操作。系统取消拖动时的滑块重绘不能恢复遥控。服务端核对指令附带的状态时间，沿用原有队列过期和写入授权。新标签接管时更换事件流标识，使休眠期间错过断开通知的旧标签也能在唤醒后退出。
- **触屏书桌**　卡片层级曾高于添加列表。现在卡片在独立层内叠放，选择时暂时禁用后方卡片和底栏，点外侧只收起列表。触屏可以直接移出卡片，键盘聚焦会把被压住的卡片提到前面，返回按层级关闭。
- **续读**　弹出书桌前能命中文本，关闭旧书时再测一次却命中遮罩，导致字符位置丢失。窗口从 1400 像素改到 640 像素后，测试 TXT 原阅读行偏离约 537 像素。现在仅对同一次加载、同一章节节点、同一滚动位置复用遮挡前的字符位置。实测 TXT、EPUB 的同一字符恢复误差均在 2 像素以内。

## 实际执行

在 v7.233 上合入，测试使用隔离临时目录、合成文档和媒体。Python 设置 `PYTHONUTF8=1`。新增四个专项和跨视频延迟收藏用例，已列入统一 CI。

- `node scripts/build.js`、`node --check dist/douyin.js`、`git diff --check` 通过。主工作区 `sourceSha256` 为 `6974a8f0cc5504163f9cb276031121c4cabb609bcf20d86e405f2af2afe25175`，已与文件核对。
- 最终构建逐一运行 `py -3.12 -B tests/<名称>.py`，以下 24 个脚本通过。
  - 遥控和接力包括 `remote-panel`、`remote-reconnect`、`remote-v7230`、`remote-scope-v7230`、`relay-v7228`、`relay-repeat-v7229`、`relay-anchor-v7229`。
  - 书桌、播放和界面包括 `surface-touch`、`surface-resume`、`surface-spread-v72321`、`surface-v7230`、`surface-items-v7230`、`fullscreen-progress-v731`、`feed-session-isolation-v721`、`visual-contract-v703`。
  - 网页、阅读器和快捷键包括 `web-reader-v7231`、`web-links-v7233`、`web-library-v7233`、`web-versions-v7233`、`epub-render-v732`、`reader-glass-v7223`、`pdf-pinch-v664`、`paged-correctness-v736`、`keyboard-seek-v630`。
- 逐一运行 `node tests/<名称>.js`，以下 21 个脚本通过。`reader-backtracking-v7120`、`paged-forward-boundary-v7103`、`reader-exact-folios-v7111`、`reader-incremental-pagination-v7119`、`reader-rapid-turn-v7121`、`hls-teardown-v7149`、`catalog-integrity-v7202`、`reading-save-budget-v709`、`reading-durable-save-v714`、`deploy-deps-v7145`、`lan-ipad-v7128`、`request-body-v7164`、`reader-interactions-v766`、`reading-position-v765`、`reading-progress-annotations-v7107`、`aged-paper-default-v768`、`reading-toolbar-v7109`、`media-speed-v7151`、`pdf-geometry-facade-v706`、`pdf-projection-v707`、`reader-continuous-chapters-v7117`。
- 最终构建额外在 WebKit 模拟移动端运行遥控面板测试，覆盖 3 类面板、6 种视口、同名视频拖动中切换、慢双击、离线手势和 PDF 键盘逐页操作。
- 开发期间另执行 `py -3.12 -B tests/remote-scope-v7230.py --idle`，桌面失联且手机继续操作时实测 90.02 秒回收。另在内存中切换测试浏览器，ZXing 解码电脑实际绘制的视频、PDF、TXT 二维码并通过 WebKit 遥控，验证了迟到的收藏指令被忽略。WebKit 还验证了 820、1080、390 像素宽度下的 12 卡书桌、添加列表、触摸移出和返回。双指捏合与拖放在 Chromium 触控模拟中执行。

## 失败、影响与未验证

- `py -3.12 -B tests/css-budget-v703.py` 未通过。单独导出基线 `cd73546` 的样式和审计脚本，复跑同一检查也失败。23 个样式文件逐一比较，`!important` 数量均未变，两版总计 4415，历史上限 3307。保留原检查，未批量清理无关样式。
- 影响范围为遥控、书桌交互和阅读定位。视频序号不含文件标识。媒体原件、删除与清空逻辑、依赖版本未改。手机仍需与电脑处于可信局域网。
- 未运行全量发布门禁。未用实体 iPad、安卓平板和手机在家庭 Wi-Fi 下实测系统锁屏、触感和扬声器输出。浏览器模拟仅覆盖相关交互和状态变化。
