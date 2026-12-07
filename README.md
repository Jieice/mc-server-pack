# 星穹方块 Fabric 1.21.1 资源发布

当前启动器 v1.7.0，正式资源版本 2026-12-07-fabric-stable-1。线上已迁至 Fabric 1.21.1 / Java21，地址仍为 play.simpfun.cn:18027。清单包含65个客户端Mod、9个光影和1个菜单资源包，另有大世界预设及首次安装默认配置。

朋友使用专属启动器即可同步。启动器托管本服 mods、resourcepacks、shaderpacks；更新会删除清单以外的旧资源。游戏运行中应先退出，再更新。

Fabric资源由项目的 `fabric-pack/assemble.cjs` 装配，`publish-mods.cjs` 生成体验清单；确认服务端版本就绪后，`promote-stable.cjs` 生成本仓库的正式 `launcher-manifest.json`，提交并推送后发布。`fabric-preview.json` 仍连接本机体验服，不能作为正式群文件来源。`sync-pack.mjs` 和 Packwiz 索引保留作旧Forge发布记录，不用于当前Fabric更新。仅修改本地文件不会自动推送，客户端专用Mod不得直接上传到服务端mods。

新电脑可复用 PCL/HMCL 常见目录中校验相同的资源，游戏数据独立存放。不要要求朋友把此整合包直接覆盖到他们原来的实例。

本仓库不分发服务器插件；插件在简幻欢实例更新。额外资源端口尚未开通，当前仍走GitHub。已有v1.7.0启动器会按新清单安装Java21、Fabric核心并移除旧Forge Mod，无需重发EXE。
