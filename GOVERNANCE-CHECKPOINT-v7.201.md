# v7.201 · 画中画连续播放：倍速进度条

- 画中画小窗（页内 dock 与 documentPictureInPicture 独立窗共用同一 `jfPipBuild`）在控件行下方新增「倍速」滑块：左端「帧」= 0.0625×（浏览器允许的最低 playbackRate），右端 2.00×。
- 映射为指数：`rate = 0.0625 * (2/0.0625)^(v/1000)`，1× 在 80% 处（v=800），慢速区保留足够分辨率；显示值实时更新为「帧」或 `x.xx×`。
- 滑块写入 `video.playbackRate` 与 `defaultPlaybackRate`；队列切换复用同一个 video 元素，倍速随切换保留。上次选择存 localStorage（`jfPipRate`）。
- 沉浸模式（`jfPipImmersive`）沿用既有规则隐藏整行控件；`44-pip.css` 补上页面内 dock 的样式（`jfPipCSS` 只在独立窗注入）。
- 新增 `tests/pip-rate-v765.py`：7/7 通过（存在 slider、两端值、1× 位置、切换保留、沉浸隐藏、无异常）。
- 回归：`paged-no-skip-v737` 6/6 通过。`epub-render-v732` 的 `Scrolling to the bottom mounts the next chapter: (5, 5)` 在 **v7.200 基线（无本次改动）同样失败**，为既存问题，未归因本次改动。
