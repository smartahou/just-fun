# v7.192 · Windows AI 引擎一键安装

基线 394f8169d3dfd982472ace42f1300d791b110557。v7.190 CI 49964438178 Node/整仓构建（sourceSha256=a71aceb71c97b07aac186e1eb104ad13f0b1a63e17c6eb057f2c9c00667a6efc）及真实 HTTP + FFmpeg CFR/VFR 集成（测试替代引擎）、竖屏/A-B专项、音频及PiP专项通过；后续因新提交取消。v7.191 上游核验 CI 49964719039 实际从官方 GitHub 获取 Windows ZIP（196989277字节，SHA256 0337b6dcae2bad2fd13e43fbdb73ef728d2f6289f37cc3617e87ac3a1a5cf793，解压313787003字节，实际模型及CLI文件存在），Linux AppImage SHA256 8238fc38325107f0a08a140d069baee3db80c5ac7470b0a516cc683183f5f92d，版本正常，但文档--list-gpus在6.4.0不识别，依上游源码改为--list-devices后重跑。真实模型尚未成功执行。

新增Windows仅回环客户端显式确认的一键安装，固定官方URL/size/SHA-256、下载大小限制、可取消、阶段进度、隔离目录、ZIP路径检查和原子发布，不执行未校验包或任意命令，不覆盖既有目录。复用本地PowerShell/ZipFile，无新增依赖。新断言和语法检查直接执行；Windows下载/解压/模型尚待实机，CI待确认。