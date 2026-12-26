# v7.235.2 · 翻页后核对读屏暴露的书页

## 根因和范围

[主 CI 复跑](https://github.com/smartahou/just-fun/actions/runs/51937680682/job/160584142222) 中，键盘翻到第二个跨页后，无障碍快照偶尔仍显示第一页。翻页时索引同步前进，实际书页在下一帧绘制。原测试以索引前进作为绘制完成信号，可能提前读取旧页。

本次只改阅读专项、版本和文档。EPUB 在翻页前、前进和返回时等待两张可访问页的页码与可见性，检查只有两个可访问的书页组，保留快照中旧正文消失的断言。TXT 在尚无物理页码时可用左页和右页标识，结合翻页按钮状态、焦点和可访问页组数量验收。不改变阅读器、接力逻辑或普通场景的渲染时序。

## 实际验证

- 隔离 Chromium 合成书库，Python 设置 `PYTHONUTF8=1`。运行 `py -3.12 -B tests/accessibility-reading.py` 两轮均通过。另在浏览器内存中把翻页绘制延后 250 毫秒，修改前测试抓到旧页而失败，修改后测试通过。未提交延迟或修改产品代码。
- 分别运行 `py -3.12 -B tests/reader-glass-v7223.py`、`py -3.12 -B tests/accessibility-shell.py`、`node tests/reader-rapid-turn-v7121.js`、`node tests/reader-exact-folios-v7111.js`、`node tests/reader-prepared-faces-v7122.js`，均通过。
- `node scripts/build.js`、`node --check dist/douyin.js`、`git diff --check` 通过。工作区 sourceSha256 为 `fc599762d634dd00d91716d0fbdaa805dff5eca0cf15291cd8d3ff105e504b64`，与 v7.235 相同。

## 验证边界

- v7.235.1 的[首轮 CI](https://github.com/smartahou/just-fun/actions/runs/51937680682/job/160580872750) 曾在平板切书后扫描旧码的会话断言处失败。未改接力源码和断言。远端复跑通过该项，本机 `relay-repeat-v7229.py` 连续三次通过，另对旧码场景在 1 至 4 倍 CPU 降速条件下共跑五次，同一页面均保留当前会话。首次失败原因尚未确定。
- 没有运行完整发布门禁、真实平板或系统读屏器。已核对 PENDING-ACCEPTANCE.md，沿用 v7.235 的实机条目。
