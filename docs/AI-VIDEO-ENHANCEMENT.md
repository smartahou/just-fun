# 本地 AI 视频增强（v7.194）

## 安装

Windows 服务器本机打开 AI 画质增强，点“一键安装 AI 引擎”并确认。下载约197 MB、解压约314 MB，校验固定 SHA-256 后安装到 `%LOCALAPPDATA%\\JustFun\\ai-engines\\video2x\\6.4.0`。支持取消、临时目录清理；不覆盖已有目录。局域网客户端不能触发可执行文件安装。若网络或 Visual C++ 运行库有问题，可手动安装。

从 https://github.com/k4yt3x/video2x/releases/download/6.4.0/video2x-windows-amd64.zip 下载官方 Windows CLI 压缩包（约197 MB），解压完整目录（包括 DLL 和 models）到 `%LOCALAPPDATA%\\Programs\\video2x`，或 Just Fun 程序同级 `tools/video2x`。不需要 Qt GUI，也不需要 Python。可通过服务器启动环境变量 `JF_VIDEO2X_PATH` 指定可信本地可执行文件绝对路径。Linux 可从官方 release 获取 AppImage，将其放在 PATH 中并命名为 video2x，授予执行权限。仅检测 6.4.x，FFmpeg/FFprobe 也需已安装，Intel/AMD/NVIDIA Vulkan 驱动需正常。不会未经确认自动下载程序；安装只允许固定官方包及已核实的 SHA-256，用户也可手动安装后重新检测。

## 处理方式

Real-ESRGAN `realesrgan-plus` 4× 真实图像复原模型，经 Video2X 的 ncnn/Vulkan 推理。最高内部输入长边1440，输出最长边4096，较高清素材混合原片防止牺牲原始细节。自然 65%/强力 90% AI 混合，智能模式最长边≤1280时默认2×，否则保持原尺寸。两次无损 FFV1 中间处理；最终 H.264 CRF16 medium（无 B 帧以准确恢复时间戳及最后一帧时长），保留所有帧并重建源时间戳，AAC 原轨直接复制，其他音轨转AAC。只保存第一条音轨，与现有竖屏导出一致。原文件不改、输出另存，支持进度取消和结果对比。模型逐帧处理，不是多帧网络，仍可能有时序闪烁；不能保证还原真实五官或消除严重运动模糊。暂限SDR、方形像素、1–120 FPS、最多3分钟及14400帧；超出明确报错。没有以普通滤镜冒充AI。真正的时序去模糊（RVRT/VRT等）仍待可部署硬件验证。

## 参考

- Real-ESRGAN, ICCVW 2021: https://arxiv.org/abs/2107.10833
- https://github.com/xinntao/Real-ESRGAN
- https://github.com/k4yt3x/video2x/tree/6.4.0
- https://docs.video2x.org/running/command-line.html

Video2X AGPL-3.0 作为独立进程由用户自行安装；Just Fun 不复制或分发其二进制、模型或源码。

独立 CI `AI video upstream engine verification` 用于核验固定官方发布包与尝试真实 Vulkan 神经网络运算，结果以实际 CI 日志为准，不代表 Intel 核显实机验收。

### Windows 无法启动

先查看增强面板的退出码和错误信息。微软官方 VC++ x64 运行库：https://aka.ms/vc14/vc_redist.x64.exe 。已通过哈希校验且结构完整的引擎安装目录会保留，修复后点击重新检测即可；不要从不明网站下载 DLL。官方 Video2X 6.4.0 的 Windows 运行库兼容问题见 https://github.com/k4yt3x/video2x/issues/1510 。

## 核显推理档位（v7.197）

快速/均衡/高画质分别限制 Real-ESRGAN 输入长边 720/960/1440，不上采样输入、输出尺寸及原始帧数不变。均衡为新界面默认，旧 API 未指定时保持高画质。通用模型依旧为 reaisrgan-plus（CLI 实际名 `realesrgan-plus`）4×，不把动漫模型用于真人提速。以1440以上原片为例，快速/均衡像素数约为旧版的25%/44%，不是实测耗时倍数；原片≤720时三档相同。进度展示为模型运行阶段平均帧率、已完成帧数及预计剩余推理时间，不含后续合成。OpenVINO/NPU 尚未接入，必须先验证固定形状模型编译、设备真实执行与视觉质量；参见 docs/INTEL-AI-BENCHMARK.md。

## 画质优先（v7.198）

高画质恢复为默认；极致画质采用原尺寸输入（长边超过2048明确拒绝，不静默降采样，因为当前4×整帧中间文件长边限制8192），保留逐帧时间轴和原文件，输出仍为最长边4096的浏览器兼容 H.264 8bit 4:2:0，CRF 10 / slow（非无损，不保证主观画质一定更好）。自然/强力混合独立于档位。临时磁盘估算更保守，处理阶段每秒检查2GiB剩余阈值，取消时清理。估算不保证实际占用；目前未支持断点续作及超大分块模型。详见 docs/INTEL-AI-BENCHMARK.md。

## 实时推理仪表盘与等画质优化（v7.199）

Video2X CLI 的总帧数为估计值（6.4.0 `src/libvideo2x.cpp`），本地 ffprobe 确认的精确帧数才是进度分母；仅接收合法且不超过精确总数的已处理帧计数。最近30次约1秒实测采样、平均FPS、每帧耗时、预计剩余推理时间、距上次帧计数增长时间、模型输出像素数量（不是 FLOPS）及实际无损文件大小。没有使用虚构 GPU 利用率。

自生成 FFV1 中间流使用 ffprobe -count_packets 代替重复逐帧解码，两端验证编码、尺寸和包数；最终合成加 -xerror，继续执行输出逐帧时间戳、音轨、时长验证。推理模型、尺寸、混合、编码参数不变；本改动减少校验阶段开销，不宣称 GPU 推理本身加速。真实 Arc 的 tile 大小由 Video2X 按 Vulkan heap budget 自动确定（上游 `src/filter_realesrgan.cpp`），不盲改。OpenVINO 仍需同权重及画质对照。

## 独立进度与断点续作（v7.200）

引擎报告计数和独立 FFprobe FFV1 输出包计数均显示；后者只读正在增长的文件，每15–120秒按文件大小自适应检查，最多一个探测，不占用任务取消子进程槽。写入缓冲可能滞后；无效计数不作为完成证据。

新界面默认可续作，每16帧独立执行相同 Real-ESRGAN 模型。完整片段通过 FFV1 尺寸/包数/文件 SHA256 后才记为断点；同一视频、源内容、模型及引擎指纹、设置和时间轴匹配才复用；不同设置须先手动清理断点。成功导出删除本次断点；取消/异常保留完整片段，当前未完成片段可能重算。普通模式保留整段推理，避免每段模型初始化开销。分段可能更慢，不降低推理尺寸或编码质量；仅适用于可读取独立模型文件的 Video2X 安装布局。临时磁盘需更充足，断点可在增强面板手动清理。旧版本正在运行的任务不能无缝迁移。输出仍经过全帧/时间戳/音轨校验。真实核显性能及分段实机视觉尚未验证。
