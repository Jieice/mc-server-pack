# 1.20.1 Arclight 整合包自动同步仓库（Packwiz）

本仓库用于自动同步客户端 `mods/` 与服务器列表 `servers.dat`，配合开源的 [packwiz-installer](https://github.com/packwiz/packwiz-installer) 实现：
- 你新增 Mod 推送 Git 后 → 朋友点启动游戏自动下载新 Mod
- 你删除 Mod 推送 Git 后 → 朋友点启动游戏自动删除旧 Mod
- 无更新时 1 秒跳过直接进入游戏

## 一、如何发布更新（服主操作）

1. 在本地客户端 `D:\Game\MC\.minecraft\versions\服务器\mods\` 里增删/替换 `.jar`（同时同步到云端服务器 `mods/`）
2. 运行：
   ```bash
   node sync-pack.mjs
   git add -A && git commit -m "update mods" && git push
   ```

## 二、朋友端启动器配置（HMCL / PCL2 通用，配一次永久自动更新）

把 `packwiz-installer-bootstrap.jar` 和 `packwiz-installer.jar` 放进游戏版本目录（如 `.minecraft/versions/服务器/`），然后在启动器的「版本设置 → 启动前执行命令」填入：

- **国内加速（jsDelivr CDN，推荐）**：
  ```
  java -jar packwiz-installer-bootstrap.jar --bootstrap-no-update -s client https://cdn.jsdelivr.net/gh/Jieice/mc-server-pack@main/pack.toml
  ```
- **GitHub 直连（备选）**：
  ```
  java -jar packwiz-installer-bootstrap.jar --bootstrap-no-update -s client https://raw.githubusercontent.com/Jieice/mc-server-pack/main/pack.toml
  ```
  （注：去掉 `-g` 会弹出中文进度窗口，加 `-g` 为无界面静默同步）
