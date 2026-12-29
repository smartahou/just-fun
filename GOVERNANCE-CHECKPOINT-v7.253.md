# v7.253 · 顶栏纯图标排序

## 原因与范围

v7.252 在按钮中常显排序文案，选中项需要扩宽并挤动相邻图标，偏离了顶栏以图标为主的设计。此次调整视频、音频的排序控件。排序比较、默认顺序、点击次数、媒体页状态和皇冠的偏好排序逻辑保持原样。

## 改动

- 移除常显文字、为文案预留的宽度和按钮伸缩。玻璃选中层在等宽按钮之间移动。音频仍有两个位置，图片和书架保留单个皇冠。
- 星星和时钟共用三条圆角拖尾。上长下短表示高分或最近修改在前，反向时线条交换长度，星形从实心变空心，时针从右侧转向左侧。悬停只轻拨分针，反转顺序时才转一圈。减少动态效果模式直接显示最终状态。
- 保留悬停说明、读屏名称和键盘焦点。原有 `tests/sort-caption-v7252.py` 保留在统一 CI，改为检查纯图标、线条实际长度、固定点击位置、玻璃选中层与真实卡片顺序。已查看 `PENDING-ACCEPTANCE.md`，未新增所有者验收事项。

## 实际验证

Windows、Node 24、Python 3.12 UTF-8、Chromium，使用隔离临时目录及合成素材。`node scripts/build.js` 通过，`sourceSha256` 为 `dff76a201dc8166561a2f0396066a403341b8b2824545f46f7913a2883795806`。

- 专项通过。`sort-caption-v7252.py`、`icon-motion-v7211.py`、`liquid-glass-v7214.py`、`library-preference-v7168.py`。
- 相关回归通过。`library-preference-top-v7186.py`、`library-preference-divider-v7209.py`、`media-tab-memory-v722.py`、`media-tab-shortcuts-v724.py`、`accessibility-shell.py`、`accessibility-cards.py`、`video-cover-v7225.py`。
- 实际查看经典、液态玻璃、强制颜色下的按钮以及键盘焦点，检查切换动画中间帧。用触摸模拟在 320、360、390、414、768、820、1024 像素宽连续点按星星和时钟，核对每次方向变化和顶栏按钮位置。
- `node dist/douyin.js --doctor` 报告只读且未触碰媒体目录。`py -3.12 -B tests/release-gate-v703.py --self-test` 通过 5/5。

## 验证边界

未运行历史全量门禁。未在实体平板、Safari 或真实读屏软件上验证。未中断在用服务。
