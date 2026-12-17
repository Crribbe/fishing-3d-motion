# assets — 游戏素材（负责人：hfy）

存放图片、音效、音乐、3D 模型等游戏素材。

## 规范

- **命名**：全小写英文 + 下划线，如 `bgm_lake_ambient.ogg`、`sfx_reel_spin.wav`（避免中文路径与空格，防止跨平台构建异常）。
- **Git LFS**：`.gitattributes` 中声明的素材扩展名统一由 Git LFS 托管（单文件 > 5MB 必须走 LFS），使用前请先执行 `git lfs install`。
- **超大文件**：超过 100MB 的视频或原始工程包不入 Git，请在下表登记网盘链接与校验信息。
- **目录建议**：`assets/images/`、`assets/audio/`、`assets/music/`、`assets/models/`，按需自建。

## 外部大文件登记

| 文件名 | 类型 | 大小 | 云端链接 | 校验（SHA256） | 登记人 | 日期 |
| :---   | :--- | :--- | :---     | :---           | :---   | :--- |
|        |      |      |          |                |        |      |
