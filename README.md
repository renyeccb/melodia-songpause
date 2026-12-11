# 听满 N 首暂停（Melodia 插件）

给 [Melodia](https://github.com/rinchao0721/Melodia) 用的沙盒插件：播放满设定数量的歌曲后自动暂停，适合睡前听固定首数。

- 作者：DSH（DeepSeek Harness）
- 插件 id：`com.dsh.songpause`
- 版本：1.1.0
- 支持：Android / 桌面端；Melodia 2.5.4（插件 format 2，apiVersion 1.0）
- 权限：`playback.read`、`playback.control`、`storage`、`ui.notify`；不联网、不读写文件

## 播放页里的开关

插件会在**全屏播放页**加一张卡片（`nowPlayingCard`），卡片上直接有：

- **启用** 开关：关掉后完全不计数、不暂停；
- **每轮 − N 首 ＋**：1–50 首，点一下即时保存；
- **本轮 2/5 首**：实时进度，达到上限时显示「这首播完就暂停」，暂停后显示「已暂停（上一轮 5 首）」。

开关和首数存在插件自己的存储里，重启应用后保留。如果卡片被折叠或隐藏，在播放页的「编辑卡片」里把它调出来即可。

## 安装

1. 把 `songpause-1.1.0.melodiaplugin` 放到手机能选到的位置（例如 `Download/DSH-Go/`）。
2. 打开 Melodia → **设置 → 系统与集成 → 插件（实验性）**（官方文档写作「设置 → 扩展 → 插件」；找不到就在设置页搜索「插件」）。
3. 点「导入插件」，选择这个文件，确认权限后安装并启用。
4. 打开任意歌曲的全屏播放页，底部卡片里就能看到开关。

## 行为

- 默认「听完才算」：一首歌播放到 80% 才计 1 首，切歌太快不计。
- 达到上限后不会立刻掐歌，而是等**当前这首播完**（剩约 1.5 秒）再暂停，避免下一首刚开头就停。
- 暂停后本轮计数归零；再次点播放，从当前这首继续，下一首开始新的一轮。
- 单曲循环时，每循环一遍算一首。
- 手动暂停、拖动进度不会重置计数；播放完全停止（队列结束）会清零。

## 设置

| 设置 | 说明 | 默认 |
|---|---|---|
| 计数方式 | `听完才算（80%）` 或 `切歌就算` | 听完才算 |
| 暂停时显示提示 | 应用内 toast | 开 |

首数不在设置里，直接在播放页卡片上调。

## 插件命令

「设置 → 扩展 → 插件 → 插件命令」里还有：

- **查看本轮进度**；
- **重置本轮计数**。

## 开发

```
melodia-songpause/
├── plugin.json      # 清单：权限、事件、页面、设置、命令
├── main.js          # 计数、暂停、播放页卡片状态
├── ui/panel.json    # 播放页卡片布局（开关与首数）
├── test.js          # 假宿主离线测试（node test.js）
├── build.py         # 打包成 .melodiaplugin
└── README.md
```

改完执行：

```bash
node test.js
python3 build.py
```

打包只包含白名单文件（`plugin.json`、`main.js`、`ui/panel.json`）。

## 实现要点

- 卡片用页面 `placement: "nowPlayingCard"`，不改宿主播放器布局，不会影响原有按钮和手势。
- 卡片数据用 `melodia.ui.setState('panel', …)` 推送；开关动作 `toggleEnabled`，首数动作 `decLimit` / `incLimit`。
- 开关与首数存 `melodia.storage`（设置 API 只读，脚本不能改设置项）。
- 逻辑只用宿主事件（`songChanged` / `playStateChanged` / `progress`）驱动，不依赖 `setTimeout`，熄屏后台不会被定时器节流。
- 进度事件每秒一次，达到 `duration - 1500ms` 时暂停；若切歌发生在暂停之前，`songChanged` 里补一次暂停。

---

> 本插件由 **DSH（DeepSeek Harness）** 编写：需求、插件代码、播放页卡片与测试均由 AI 完成。
