# 冒险岛网页版

在电脑浏览器里重温经典冒险岛。从魔法密林出发，去射手村打怪，或用「快捷地图」直达神木村、时间神殿。内置 234 张地图，支持离线游玩。

![冒险岛网页版实机画面 · 国服 73 版魔法密林](docs/ellinia-gameplay.png)

## 开始游戏

安装 Python 3.9 或更高版本后，在终端运行以下命令。

```sh
git clone https://github.com/chenjz08/MapleStoryWeb.git
cd MapleStoryWeb
python3 server.py --offline
```

保持终端运行，在浏览器中打开 [http://127.0.0.1:8000/](http://127.0.0.1:8000/)。

用 **← →** 移动，按 **Alt**（Mac 上为 **Option**）跳跃，按 **Ctrl** 攻击。跳向梯子时按住 **↑** 抓住梯子，再用 **↑ ↓** 攀爬。

## 素材来源与致谢

本项目基于 [MapleStory Archive](https://maplearchive.app/) 提供的游戏客户端及历史版本资源进行开发与适配，感谢其对经典冒险岛的整理与保存。

游戏中的地图、角色、怪物、装备、音乐及音效等素材均来自《冒险岛》（MapleStory），相关知识产权归 Nexon 及各原权利人所有。

本项目为非官方爱好者项目，仅供学习、研究与怀旧体验。
