# Intel Core Ultra 7 155H · 推理验证计划

当前 Video2X 6.4.0 上游的真人通用模型只有 realesrgan-plus-x4；不同档位仅调整输入预算。Intel Arc GPU 共享系统内存，Windows 显示专用 128 MB 不代表实际可用显存。保持插电与性能模式，用相同片段、尺寸、复原强度对比三档，不要并行任务。记录推理 FPS、总耗时、临时空间与原片对比。90 GB 剩余空间下尤其注意 FFV1 中间文件。

OpenVINO 实验：
- 先用已知来源的 Real-ESRGAN ONNX（同权重、同预处理）与较轻量的通用 realesr-general-x4v3，不能把 ESRGAN 或动漫模型的结果称为同模型加速。
- 测试固定输入块 128/256/512，分别编译 GPU/NPU/CPU，显式设备，不用 AUTO 隐式回退；比较首帧编译、预热后的真实吞吐、端到端开销、峰值内存与接缝。
- NPU 仅在固定形状成功编译并实际运行后列为可用。若失败保留明确诊断。模型权重、许可、RGB 通道及归一化、拼块重叠都需验证。
- 尚无 155H 实机数据，不宣称 OpenVINO/NPU 提速。当前产品不安装 Python、不自动下载新模型、不切换生产后端。
参考：https://docs.openvino.ai/2026/openvino-workflow/running-inference/inference-devices-and-modes/npu-device.html

## v7.198 · 画质优先实验

现阶段不因耗时降低默认质量，极致档原尺寸输入。RealBasicVSR 是真实退化视频的时序超分候选（https://github.com/ckkelvinchan/RealBasicVSR）；RVRT 可研究去模糊，但多数代码 CC-BY-NC，不能直接作为商业可分发组件（https://github.com/JingyunLiang/RVRT）。OpenVINO 2026 NPU 文档指出动态形状预览从 Lunar Lake NPU40XX 起支持，155H Meteor Lake 优先固定块验证；不同模型须独立评估。先用下面的实验脚本跑同一个本地 ONNX 模型、同一输入、显式 CPU/GPU/NPU，记录编译耗时和真实同步吞吐。CPU 参考输出用于检查数值偏差，不代表画质真值。未运行的设备不得宣称通过。

`python scripts/benchmark-openvino-v7198.py model.onnx --shape 1,3,128,128 --runs 5`

该脚本不会下载模型，不会修改产品默认后端，不接触用户视频；需在独立 Python 环境手动安装官方 openvino 与 numpy，模型须为单输入单输出浮点超分图。仅模型微基准，不含视频编解码、拼块、色彩、端到端测试。
