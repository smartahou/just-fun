# Just Fun v7.220 · 恢复扫描页的浅字与细线

## 根因

在 v7.219 的合成旧书预览中，正文变深，但右上角的「第 128 页」出现断笔。前置去透字先抬高了一部分浅墨像素的亮度，后面的局部模型又把残留的弱信号当成背景。只看整段对比度或正文识别结果，容易漏掉局部损失。关闭去透字可以救回部分笔画，也会加深反面的字。

## 调整

- [训练脚本](scripts/train-pdf-scan.py)使用 Noto Sans SC、Noto Serif SC 可变字体和已知字形生成中英文、数字、标点、平行线等图案，模拟不同字号字重、浅墨、透印、模糊、纸张粗颗粒、采样和 JPEG 压缩。此次训练使用 496 张合成样本，另留 16 张作验证，训练 15000 步。模型对亮度修正和笔画边缘同时计算损失。未读取个人书库。
- [五层卷积模型](src/client/scripts/98e-pdf-scan-model.js)有 4804 个参数，权重 19216 字节，随程序分发。[推理内核](scripts/pdf-scan-kernel.c)编译为 5509 字节的 WebAssembly SIMD，复用同一个 Worker 中的权重和临时内存。每块处理 256 × 256 像素，每侧多取 10 像素，保留采样相位并舍弃重叠边缘。
- [扫描增强](src/client/scripts/99b-pdf-scan.js)先校正光照和纸色。卷积和笔画检查都看这一份亮度图，最后才抑制透字。根据邻近笔画、纸面亮斑和采样倍率控制幅度，分别保护长细线、孤立小点和笔画之间的亮缝。保留荧光笔下深色文字及彩色批注的保护逻辑。
- 入口仍为夜览旁的纸张星光按钮，关闭即还原。仅更换显示层。没有 OCR 替换、云端请求或新增运行依赖。内核无法编译时沿用普通锐化。未改 PDF.js、选区、摘录和源文件保存逻辑。

## 实际验证

Windows、Node 24、Python 3.12、PYTHONUTF8=1、Chromium，使用隔离目录与合成素材。[可读性专项](tests/pdf-legibility-v7220.py)已接入主 CI。用先前本机 v7.219 运行版复现了浅数字检查失败，下表使用同一份带有清晰字形参考的合成扫描图。

| 指标 | 原扫描 | v7.219 | v7.220 |
| --- | ---: | ---: | ---: |
| 浅数字笔画核心比纸面暗至少 12 级的比例 | 95.06% | 67.74% | 99.93% |
| 单像素横线达到可见阈值的比例 | 99.72% | 74.06% | 99.91% |
| 横线最长连续缺口 | 1 px | 12 px | 1 px |
| 达到阈值的小点 | 6/6 | 4/6 | 6/6 |

- 新专项还检查了常规正文、字内空白、平行线、纸面噪点、奇数尺寸和分块接缝。重复图案跨越水平、垂直及交叉接缝时，与同相位块内结果逐字节相同。独立的宋体「第 128 页」测试中，笔画核心与纸面的亮度差中位数从 25 到 170，背面字迹平均亮度差从 10.14 到 3.92。没有宋体的机器仍运行便携字体的测试。
- [扫描专项](tests/pdf-scan-v7217.py)和[纸面专项](tests/pdf-paper-v7219.py)通过。覆盖单像素字缝、粗纸纹、书脊、红章、浅色标注、白纸、黄色荧光笔、彩页跳过、夜览、截图摘录、离线请求、原文件哈希、关闭还原，以及模拟内核编译失败和位图创建失败。
- 用相同参数渲染旧书样张，检查桌面 1440 × 900、窄屏 390 × 810、夜览、隐藏文字层和纯矢量页。Windows 本地简体中文 OCR 仅作辅助核对。相同区域内正文 126 个字符，原扫描、v7.219、v7.220 的编辑距离分别为 18、3、3。计入右上角浅页码后，131 个字符的编辑距离依次为 23、8、3。新版完整读出页码，仍有形近字、数字与标点误识。该样张参与调优，这些数字不代表一般扫描件的识别率。
- 合成多页文档增强中跳至第 17 页、忙时关闭增强、忙时退出阅读均通过，未出现旧页覆盖。PDF 回归通过 pdf-v662-experience、pdf-interactions-v663、pdf-pinch-v664、pdf-scroll-v661、pdf-selection-handles-v668、pdf-spread-latency-v678、pdf-mark-actions-v667、pdf-mark-merge-v701，以及 pdf-geometry-facade-v706 和 pdf-projection-v707 的 Python、JavaScript 用例。
- 通过 npm run test:reader-toolbar、test:reading-controls、test:reading-progress。tests/run-all.py --check-plan 只验证执行计划。
- [内核校验](scripts/build-pdf-kernel.py)使用相同的随机权重和输入，在 Node 与 PyTorch 比较 12 组不同尺寸的输出，最大绝对误差约 0.00000382。实际训练权重的 SHA-256 为 `96d748a7b5af4034385b8646169f3695c02bbf3002227022b735c4a0a76b6b89`。
- node scripts/build.js、node --check dist/douyin.js、git diff --check 通过。sourceSha256 与本机构建文件 SHA-256 均为 `4b85e3de283cba0a49f176c79ab8c029ccac7c563703cc8f8f722b4c4ea8300f`。

## 可选的离线模型重建

常规构建无需 Python 训练环境。开发时可在装有 torch 2.7.1 CPU、numpy 2.2.6、Pillow 11.3.0、ziglang 0.13.0 的 Python 3.12 环境下运行以下命令。字体版本与硬件差异可能改变训练结果。

```powershell
$env:PYTHONUTF8='1'
py -3.12 scripts/train-pdf-scan.py C:/Windows/Fonts/NotoSansSC-VF.ttf C:/Windows/Fonts/NotoSerifSC-VF.ttf --out "$env:TEMP/justfun-scan.bin"
py -3.12 scripts/build-pdf-kernel.py --weights "$env:TEMP/justfun-scan.bin" --check
```

## 影响与未验证项

仅在开启增强并检测到扫描页时运行。大图会增加本地计算时间。极浅墨迹、强透印和低分辨率丢失的信息仍可能无法分辨，个别纸斑可能加深。已检查 PENDING-ACCEPTANCE.md，保留现有条目。未在真实私人藏书、实体触屏、Safari、Firefox 和长时间连续阅读下验证，未运行历史全量门禁。
