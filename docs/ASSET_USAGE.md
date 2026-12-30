# 素材登记与使用说明（V0.5）

> 本文件记录 `游戏素材/` 里被实际采用的文件：来源、处理方式、在游戏里的用途、压缩后体积。
> 原始素材目录不入库（165 MB），只有**压缩后的成品**提交到 `frontend/public/assets/`（PNG/JPG/MP3/OGG 均走 Git LFS）。

## 一、已采用

### 1. 音效（`frontend/public/assets/audio/`，共 2.6 MB）

| 成品文件 | 原始素材 | 用途 | 触发点 |
| --- | --- | --- | --- |
| `bgm.mp3` | 音效/BGM.mp3 | 登录/大厅背景音乐（循环，音量 32%） | 进入大厅 |
| `ocean.mp3` | 音效/beach_ocean_waves_mp3.mp3 | 钓点海浪环境音（循环，24%） | 进入钓点 |
| `cast-whoosh.mp3` | 音效/鱼竿抛投音效.mp3 | 抛投瞬间 | 松开左键完成抛投 |
| `bubbles.ogg` | 音效/水泡声.ogg | 咬钩提示（截取 0.2–1.3 s） | 收到 `BITE` |
| `success.mp3` | 音效/SUCESSS.mp3 | 上鱼结算 | 收到 `CAUGHT` |
| `click-1.ogg` / `click-2.ogg` | 音效/click1.ogg、click2.ogg | 按钮点击 / 收线开始 | UI 点击、`REEL_START` |
| `hover-1.ogg` / `hover-2.ogg` | 音效/rollover1.ogg、rollover2.ogg | 悬停提示音 | 鼠标移到按钮/钓点卡片 |
| `toggle-1.ogg` / `toggle-2.ogg` | 音效/开关1.ogg、开关2.ogg | 声音开关 / 脱钩提示 | 开声音、`ESCAPED` |

控制：顶栏喇叭按钮一键静音，状态存 `localStorage`（`tide-harbor-muted`）；首次点击/按键后才创建 `AudioContext`（浏览器自动播放策略）。

### 2. 场景照片（`frontend/public/assets/images/`，约 214 KB）

| 成品文件 | 原始素材 | 用途 |
| --- | --- | --- |
| `login-bg.webp` | 图片/splash_screen.png（2688×1536） | 登录页背景（1920 宽 WebP，141 KB） |
| `loading.webp` | 图片/loading_screen.png | 启动加载页背景（1600 宽，73 KB） |

### 3. 鱼类插画（`frontend/public/assets/images/fish/`，342 KB）

由 `鱼类资料/*_ref.png`（2688×1536 AI 生成侧面参考图）压缩为 900 宽 WebP（每张 30–60 KB），用于**渔获弹窗**。未匹配的鱼种自动回退到原有程序化 SVG。

| 游戏鱼种 | 使用插画 |
| --- | --- |
| `crucian` 银鳞小鲫 | crucian_carp_ref |
| `green_bass` 青尾鲈 | largemouth_bass_ref |
| `orange_carp` 橙鳍鲤 | carp_freshwater_ref |
| `amber_koi` 琥珀锦鲤 / `star_koi` 星辉锦鲤 | goldfish_ref（共用） |
| `silver_king` 银带皇鱼 | atlantic_salmon_ref |
| `bluefin_tuna` 蓝鳍金枪鱼 | yellowfin_tuna_ref |
| `ghost_cod` 幽灵鳕鱼 | catfish_ref（同科底栖，近似） |
| `moon_eel` 月光鳗 | barracuda_ref（细长体型，近似） |
| `emerald_parrot` 翡翠鹦嘴鱼 | spanish_mackerel_ref（海鱼，近似） |
| `blue_grouper` 蓝点石斑 | european_perch_ref（近似） |
| `coral_giant` 珊瑚龙趸 | grass_carp_ref（大体型，近似） |

其余 5 种（`clown_damsel`、`sunset_angel`、`glass_seahorse`、`lanternfish`、`star_whale`）暂无匹配插画，继续用 SVG。

## 二、已下载但**未采用**

| 素材 | 原因 |
| --- | --- |
| 图片/main_menu_ui.png | 卡通风格、**内置中文按钮文字**，与现有暗色玻璃 UI 冲突 |
| 图片/blue_*.png、green_box*.png、terrain_*.png、bubble_*.png 等 Kenney UI 小件 | 与现有 UI 风格不一致；保留原始文件备用 |
| 图片/fish_*.png（7 色 64px 小鱼）、rod_*.png | 分辨率过低（64px），图鉴用 900px 插画更合适 |
| 3D贴图/*（HDRI、Ground108、Leaking012A） | 试渲染后写实 PBR 与低多边形场景风格冲突，且 abyss_bay 的夜色会被白天 HDRI 破坏；**压缩样张未随包发布**，仅保留原始素材 |
| 图片/fishing_scene.png、音效/WAVES.ogg、wind_whoosh_loop.ogg、six_short_splashes.mp3、ui按键音效包.mp3 | 已转换验证可用，但本轮没有接入点，为避免增大包体未随包发布 |
| 3D模型/README_3D资产指引.md 中的 Quaternius 鱼包 | 只提供 Google Drive 链接（本机不可达），且 FBX/OBJ 转 GLB 需要 Blender；本轮未接入 3D 模型 |

## 三、授权与风险

- Kenney 素材（`图片/` 下的小件）：CC0。
- Poly Haven 贴图（`3D贴图/`）：CC0。
- 鱼类参考图：仓库文档标注为 AI 生成（ImageGen），仅作造型参考。
- 音乐/音效：`BGM.mp3`、`SUCESSS.mp3` 等来源未注明，**当前按“本地演示可用”处理**；若要公开发布，需要补充授权说明或替换为 CC0 音源。
- 随包成品资源合计约 **3.2 MB**（音频 2.6 MB + 背景图 0.21 MB + 鱼类插画 0.34 MB）。

## 四、体积与加载

- 构建产物 `frontend/dist` 新增约 3.2 MB；EXE 包体积从 ~79 MB 增至 ~82 MB。
- 音频在首次交互后后台预加载（11 个文件、2.6 MB），不阻塞首屏。
- 插画 `loading="lazy"`，只在弹窗出现时请求。
