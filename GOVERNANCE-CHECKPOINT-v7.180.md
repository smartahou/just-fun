# v7.180 · 运动节奏自适应运镜候选

基线 9ad76a607cfff529d422f6759a8956b195bd8617。用户反馈镜头与非匀速人物动作节奏不一致。本轮调优单轴自动取景，不修改 MediaPipe 模型、固定及手动模式。参考 AutoFlip（https://research.google/blog/autoflip-an-open-source-framework-for-intelligent-video-reframing/）、Grundmann 等 CVPR 2011（https://research.google/pubs/auto-directed-video-stabilization-with-robust-l1-optimal-camera-paths/）的静止/平移/跟踪区分与导数约束思想；借鉴 Savitzky–Golay 局部多项式拟合（https://doi.org/10.1016/j.sigpro.2005.02.002），自行实现不规则时间点加权二次最小二乘、残差重加权及自适应窗口。不是 AutoFlip 或 L1 论文原算法的完整复现。快速/加减速区间提高检测密度（典型 70–145ms，静止220ms；长片受轨迹预算限制），依据拟合速度及加速度改变未来取景提前量，刹车减少前置；滤除孤立跳点，静止小幅抖动保持构图，脸部可容纳时约束取景边界。仍保留单调三次插值和前端/FFmpeg 共用轨迹。提高预览前视缓冲以确保局部拟合未来点已知。不新增依赖，因为只需3x3线性系统，不引入完整优化框架。

实际验证：直接执行同一新增函数12项数值断言通过（不规则时间拟合、加速度、静止去抖、加速、急停、反向、孤立点、采样密度、预算、缓冲、已知前视轨迹稳定、构图边界等）；新增 Node 回归接入既有命令。未运行整仓构建、浏览器 MediaPipe 真视频或 FFmpeg 导出，不宣称实际运动更自然或性能达标。低采样长视频、多人遮挡、快速镜头切换仍有限制。
