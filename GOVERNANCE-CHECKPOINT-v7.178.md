# v7.178 · MediaPipe 自动取景候选

基线 901ea36c8a2ec8a5c033b0e7cf1b749f908e4c9b。替换像素模板匹配为 MediaPipe Tasks Vision 1.2.3 FaceDetector + PoseLandmarker lite，独立 classic Worker + OffscreenCanvas CPU，最多每0.1s提交且单帧背压，不在主线程进行同步模型推理。首次使用下载固定 CDN 运行库和官方版本1模型到库内缓存；通过同源服务端路由加载，不上传用户视频，不增加构建 npm 依赖。已知 WASM、face 模型 SHA256 校验，其他文件限制尺寸与格式；尚未获得完整厂商发布哈希清单。按用户框选与相邻帧位置关联，短遮挡保持，持续丢失暂停，不提供身份重识别。手动与固定取景原路径不变。

直接执行同一关联函数7项断言通过。容器 npm DNS EAI_AGAIN，无法下载模型或完成实际 Worker 初始化、推理、全量构建、真实视频验收。新增 Node 专项接入原 CI；须用户实机联网一次验证，不能宣称模型已随仓库分发或已运行成功。参考 Google MediaPipe Tasks Web 官方文档及 2026-06 Worker 支持说明。
