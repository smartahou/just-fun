# Just Fun v7.216 · 顶栏搜索框焦点

## 根因与修复

全局 `:focus-visible` 规则用 `!important` 给输入框画了 2 像素蓝色轮廓，覆盖媒体搜索输入区原有的轮廓重置。放大镜在输入区外，聚焦后两圈边线错位。玻璃主题还把搜索框和水滴按钮的 ID 放在同一个 `:is()` 中，导致普通阴影优先于聚焦阴影。

- [搜索组件](src/client/styles/10-components.css)只取消媒体搜索输入区的内部轮廓，焦点由包含放大镜的整条搜索框显示。强制颜色模式使用系统高亮色描边。
- [液态玻璃](src/client/styles/51-liquid-glass.css)分开搜索框与工具组的选择器，让聚焦高亮贴合已有圆角并向外柔和过渡。原深色主题保留暖色反馈。

## 实际验证

Windows、Node 24.19.0、Python 3.12、PYTHONUTF8=1。浏览器使用 Chromium 和隔离临时库。

- [液态玻璃专项](tests/liquid-glass-v7214.py)新增焦点检查。旧构建复现输入区 `outline-style: solid`，新构建通过。1440 和 390 像素下覆盖两种主题的点击、Tab 离开、Shift+Tab 返回、高亮恢复、边界稳定，以及强制颜色下的焦点提示。
- 以 2.25 倍设备像素比查看桌面和窄屏截图。另在 1390 和 390 像素下分别验证书架和笔记的共享搜索框，两种主题下聚焦与失焦均正常，书名筛选和清空恢复均通过。
- `media-tab-shortcuts-v724.py` 的 44 项检查及 `icon-motion-v7211.py` 通过。
- `bookshelf-ux-v653.py` 未通过。脚本在浏览器启动前要求 PDF 封面返回 PNG。用 v7.215 的本机运行版与本次构建分别复测，合成 PDF 的封面接口均返回 HTTP 204，未调整该断言或 PDF 行为。
- `node scripts/build.js`、`node --check dist/douyin.js`、`git diff --check` 通过。sourceSha256 与构建文件 SHA-256 均为 `d72bd03d2d1a46c6094e25d5571842f51a664e49be5d3f8d7c7c13d47e38e813`。

## 影响与未验证项

仅影响顶栏搜索框的焦点外观，搜索逻辑、键盘操作、其他控件样式与媒体数据不变。已检查 PENDING-ACCEPTANCE.md，保留现有条目。未运行历史全量门禁，未在实体触屏、Safari 或 Firefox 上验证。
