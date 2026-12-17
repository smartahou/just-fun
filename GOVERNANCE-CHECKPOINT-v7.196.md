# v7.196 · 齐伋体接入候选

- 原字库 SHA-256：46acdf7646e19ced2317f90fc2941bf628323917b4e261fa55798fd351788b7b；保留原字库和阅读默认值。
- GitHub 连接器直接读取原 main 模块并检查替换锚点。此候选提交尚未执行全仓构建；字体材料化及回归由专项工作流完成。
- 实机视觉验收未执行，主线不应合入未通过构建的候选。

- GitHub Actions 实际通过：test:qiji-font、test:book-font、test:reading-controls、test:reader-paginator-measure、test:reading-boundary、test:reading-progress、完整构建与 Node 语法检查。sourceSha256：db1468935253faa35e23c4681135f155382e18c22197c3867dae87a0a3ea8a13
