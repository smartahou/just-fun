# v7.162 · 样式及离线测试计划清理候选

基线：6ef35adb2e7f653c8e9512c1b2079dcf1dc5b7fa（v7.161，已在 main）。仅清理顶层普通 CSS 规则中相同选择器、属性、值和优先级且后续再次出现的声明，不碰 @media / @supports 等条件规则、不同值、CSS 自定义属性或注释。删除全部声明已被重复覆盖且无内部注释的空规则。src/client/styles/41-reading.css: 232 条声明、12 条空规则、6990 字符。 src/client/styles/30-overrides.css: 10 条声明、0 条空规则、127 字符。
验证：在实际远端源码上运行独立词法扫描，确认剩余声明键集合、最后出现顺序、嵌套规则内容一致；未进行视觉验证。修复 tests/run-all.py CASES 与 BATCHES 漏项，新增 --check-plan 并接入 CI。未运行完整构建或真实 Chromium；等待实际 CI，本地 GitHub DNS 仍失败。未改变功能及数据格式。

## CI 结果
49179876588：阅读语义及存储专项通过，但 paper-stack-images-v788.js:89 对历史段落中的 clip-path / box-shadow 字符串断言失败，完整构建未执行。未合并 main。v7.163 恢复两份 CSS 至 v7.161 原样，保留分批清单修复。
