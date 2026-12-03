# MapleStory · 骑士殿堂

GMS 73 的单人网页游戏场景。打开后直接进入 Knights Chamber，画面保留原版角色、梯子、NPC 气泡、小地图和底部状态栏。

![骑士殿堂一层荣誉平台的离线实机截图](docs/knights-chamber.png)

## 本地运行

需要 Python 3.9 或更高版本，以及支持 WebAssembly、WebGL 和键盘输入的桌面浏览器。

```sh
git clone https://github.com/chenjz08/maple-knights-chamber.git
cd maple-knights-chamber
python3 server.py --offline
```

打开 [骑士殿堂一层](http://127.0.0.1:8000/) 或 [二层](http://127.0.0.1:8000/?map=130000110)。两层的客户端和场景资源随仓库提供。首次运行会把使用到的文件解包到本地 `.cache/`。若 8000 端口已被占用，可用 `--port 8080` 切换端口。

| 操作 | 按键 |
| --- | --- |
| 移动 | ← / → |
| 跳跃 | Alt（Mac 上为 Option） |
| 抓梯、攀爬 | 跳向梯子时按住 ↑，在梯子上使用 ↑ / ↓ |
| 普通攻击 | Ctrl |

点击游戏画面即可恢复键盘焦点。

## 实现

原站 Play 页把 Emscripten 编译的游戏客户端挂在 800 × 600 的 Canvas 上。这个项目独立实现了启动页、版本配置、地图事件处理和本地资源服务。人物动作、碰撞、NPC 和 HUD 由归档站发布的编译版客户端执行。仓库中可直接修改网页和 Python 服务，游戏内核以 JS 和 WASM 构建产物提供。

- `public/game.js` 将地图 ID 和 GMS 73 传给客户端，在支持 JSPI 的浏览器选用 JSPI 构建，其余使用 Asyncify。传送时根据游戏事件更新地址栏的地图编号。
- `resources/client.zip` 保存客户端 JS、WASM 和共享数据包，构建号为 `043606d39b4f72de`。`resources/gms73.zip` 按归档站路径保存地图、地形、美术、NPC、角色和声音等资源。
- `server.py` 从资源包按需读取文件并校验客户端摘要。`--offline` 只使用本地文件。如需探索两个场景以外的内容，可以改用 `python3 server.py`，让本地服务从原站按需获取同一版本的其他资源。

截图中的地图编号是 `130000100`，原始链接指向相邻的 `130000110`。两个入口均锁定归档版本 `798b9729-694f-45fa-9867-b2ebd736c83d`。地图与游戏素材来自 MapleStory Archive。[一层原站入口](https://maplearchive.app/?map=130000100&release=798b9729-694f-45fa-9867-b2ebd736c83d#play) · [二层原站入口](https://maplearchive.app/?map=130000110&release=798b9729-694f-45fa-9867-b2ebd736c83d#play)
