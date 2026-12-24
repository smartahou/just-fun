# 《碎片重组》演示素材

在项目根目录运行以下命令。首次使用先安装项目依赖，机器上需有 Node.js、FFmpeg 和 FFprobe。

```sh
npm ci
npm run demo
```

浏览器会打开一个只有宣传片的临时媒体库。可以试播、拖动时间轴、调整倍速、评分或编辑标签。按 Ctrl+C 停止后会清理整个演示库，请先将需要保留的导出结果另存到其他目录。改动源码后先运行 `npm run build` 更新本地程序。

| 文件 | 格式 | 用途 |
| --- | --- | --- |
| [just-fun-trailer.mp4](just-fun-trailer.mp4) | 1920 × 1080，30 fps，H.264 / AAC | 58 秒原片，Git LFS 保存 |
| [just-fun-preview.mp4](just-fun-preview.mp4) | 1280 × 720，30 fps，H.264 / AAC | README 预览与无 LFS 环境下的演示 |

演示命令优先复制原片。若本地只有 LFS 指针，会自动使用轻量版。安装 Git LFS 后，在仓库根目录运行 `git lfs pull --include="assets/demo/just-fun-trailer.mp4"` 可获取原片。

`npm run test:demo` 离线核对素材、README 链接、演示副本和清理逻辑。自行编写测试时请先复制素材，避免媒体库整理、重命名或删除操作改变仓库文件。
