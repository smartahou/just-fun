# v7.161 · 运行逻辑清理候选

基于 v7.160 候选 e47d2d84611cbc0a6e43ceb65dfb502ee2d7efdc。批量媒体查找从每个键一次全库扫描改为每请求一次扫描，按输入顺序返回原有首个符合条件的条目，无跨请求缓存失效问题。阅读工作区保存仍使用原有 durable + 备份及读回复核；仅移除成功后的额外读取，保留 GET 行为及返回结构。删除空笔记尺寸函数。未改变视觉或磁盘格式。

新增 runtime-cleanup 专项验证首匹配、顺序、缺失、重复键、快照与 GET 一致、版本冲突及保存失败。统一 CI 增加 cleanup 分支触发用于本地网络受限时验证，并增加原有 durable/budget 专项。当前本地 Node 可用但 GitHub DNS 失败，未完整克隆、安装依赖、构建或启动；新增专项、真实磁盘回归、CI 结果均待实际执行，不声称通过。主分支未推进。

## 实际验证及交付补记
候选 CI 49179370656：新增 runtime-cleanup、原有 durable/budget、构建、真实 LAN HTTP 启动、大 EPUB、漫画、选区、分页性能通过。sourceSha256: 46105c9ebacac030a74de8ea575473e9d262db63c0c0373f42ebcd3df4cc6e59。反向翻页 Chromium 失败与基线 CI 49173185109 的八条 anchor mismatch 完全相同；随后四项跳过。2026-12-14 主分支已快进到 6ef35adb2e7f653c8e9512c1b2079dcf1dc5b7fa，远端 HEAD 已复核。本地克隆仍因 DNS 失败。
