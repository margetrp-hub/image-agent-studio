# VPS 直接同步 Git 仓库部署

[English](./VPS-GIT-SYNC.md) | 简体中文

这份说明用于把 VPS 更新方式从“本地打包 zip 后上传”改成“服务器直接同步 Git 仓库”。目标是让 GitHub 成为唯一代码来源，VPS 每次从仓库拉取、构建、部署和自检。

## 标准新部署路径

新服务器建议使用统一的 Image Agent Studio 路径：

```text
/opt/image-agent-studio-repo/     # Git 仓库 checkout
/var/www/image-agent-studio/      # Nginx 读取的静态目录
/opt/image-agent-studio/          # 服务端运行目录（Go studio-server 二进制或 Node 兼容服务）
/var/lib/image-agent-studio/      # 历史、会话、队列、生成图片和受保护素材库
```

这个标准路径不依赖 Sub2API 或 NewAPI。它只是一个独立工作站，可以通过 `AI_GATEWAY_BASE_URL`、`VITE_AI_*` 或浏览器里的 Provider 设置连接不同网关。

## 兼容旧目录路径

已有旧环境如需沿用自定义路径（如 `/var/www/legacy-studio/`、`/opt/image-sub2api-studio/`、`/var/lib/image-sub2api-studio/`），可在运行同步脚本时显式传入 `STATIC_DIR`、`SERVICE_DIR`、`DATA_DIR` 和 `SERVICE_NAME` 参数以保持历史数据与受保护素材库不断链。

## 第一次标准安装

```bash
sudo apt-get update
sudo apt-get install -y git nodejs npm

sudo git clone https://github.com/margetrp-hub/image-agent-studio.git \
  /opt/image-agent-studio-repo

sudo bash /opt/image-agent-studio-repo/deploy/install.sh
```

安装脚本会调用 `deploy/sync-from-git.sh`，并安装标准 systemd 服务：

```text
image-agent-studio-history
```

## 日常标准更新

```bash
cd /opt/image-agent-studio-repo
sudo bash deploy/upgrade.sh
```

`deploy/upgrade.sh` 默认会先备份 `/var/lib/image-agent-studio`，再同步代码、构建前端、更新服务、重启 systemd，并运行 `deploy/self-check.sh`。

## 管理员后台手动更新

标准安装会安装 `image-agent-studio-manual-upgrade.path`，但不会定时检查或自动覆盖线上版本。
管理员登录 `/admin/` 后点击“检查并更新”，后台写入固定的更新请求，VPS 才会检查最新 GitHub Release，
备份数据并部署对应版本。更新结果会回写到管理员页面，失败时会尝试回滚到更新前的提交。

```bash
sudo systemctl is-enabled image-agent-studio-manual-upgrade.path
sudo systemctl is-active image-agent-studio-manual-upgrade.path
sudo systemctl is-active image-agent-studio-manual-upgrade.service
```

没有管理员点击时，`path` 应为 `active`，一次性 `service` 应为 `inactive`。不要启用任何更新 `timer`。

如果服务器曾经手工添加过 `10-runtime.conf`、`20-staging.conf`、`90-public-runtime.conf`，或保留了旧 `image-sub2api-studio-history` 服务目录，先用一次显式清理模式收敛运行配置。脚本会把旧覆盖文件和旧服务 drop-in 移动到 `/var/backups/image-agent-studio/`，不会删除历史数据：

```bash
cd /opt/image-agent-studio-repo
sudo CLEAN_STALE_DROPINS=1 \
  INSTALL_SYSTEMD_UNIT=1 \
  STUDIO_HISTORY_PORT=8787 \
  PUBLIC_STUDIO_URL=https://studio.example.com/studio/ \
  bash deploy/sync-from-git.sh
```

同一台 VPS 上的多个域名可以只是同一套静态目录和 history service 的别名，不代表多套部署。应以 `systemctl`、Nginx 生效配置和 `/studio-api/health` 为准；旧静态目录或旧数据目录在确认无引用前只保留为回滚证据，不要直接删除。

如果你已经有外部快照，可以跳过脚本备份：

```bash
cd /opt/image-agent-studio-repo
sudo BACKUP_FIRST=0 bash deploy/upgrade.sh
```

## 旧目录兼容更新示例

如果当前部署使用自定义静态与服务目录，用下面命令保持兼容：

```bash
cd /opt/image-agent-studio-repo

sudo BRANCH=main \
  REPO_DIR=/opt/image-agent-studio-repo \
  STATIC_DIR=/var/www/legacy-studio \
  SERVICE_DIR=/opt/image-sub2api-studio \
  DATA_DIR=/var/lib/image-sub2api-studio \
  SERVICE_NAME=image-sub2api-studio-history \
  BASE_PATH=/studio/ \
  PUBLIC_STUDIO_URL=https://studio.example.com/studio/ \
  REQUIRE_LIBRARY=1 \
  bash deploy/sync-from-git.sh
```

## 脚本会做什么

1. 从 GitHub 拉取指定分支。
2. 在 VPS 本地执行 `npm ci` 和 `/studio/` 子路径构建。
3. 覆盖静态目录里的 `studio.html` 和 `studio-assets/`。
4. 更新服务端脚本或 Go 二进制（兼容 Node 服务或纯 Go `studio-server`）。
5. 写入 systemd runtime overrides，保留 `DATA_DIR`。
6. 重启历史/会话服务。
7. 校验静态文件、JS/CSS hash、服务健康检查、素材库数量和 Nginx 配置。

## 素材库检查

如果灵感广场或模板库为空，先检查受保护素材库：

```bash
DATA_DIR=/var/lib/image-agent-studio

for f in "$DATA_DIR/library/cases.json" \
  "$DATA_DIR/library/inspirations.json" \
  "$DATA_DIR/library/style-library.json"; do
  [ -f "$f" ] || continue
  echo "== $f =="
  sudo node -e "const fs=require('fs'); const j=JSON.parse(fs.readFileSync(process.argv[1],'utf8')); for (const [k,v] of Object.entries(j)) if (Array.isArray(v)) console.log(k, v.length);" "$f"
done

sudo find "$DATA_DIR/library/image-library" \
  -type f \( -iname '*.png' -o -iname '*.jpg' -o -iname '*.jpeg' -o -iname '*.webp' \) | wc -l
```

旧服务器请把 `DATA_DIR` 改为：

```bash
DATA_DIR=/var/lib/image-sub2api-studio
```

## 素材库恢复示例

```bash
OLD_PUBLIC=/path/to/backup/public
DATA_DIR=/var/lib/image-agent-studio
NEW_LIBRARY="$DATA_DIR/library"

sudo install -d -o www-data -g www-data -m 750 "$NEW_LIBRARY"

sudo install -o www-data -g www-data -m 640 "$OLD_PUBLIC/cases.json" "$NEW_LIBRARY/cases.json"
sudo install -o www-data -g www-data -m 640 "$OLD_PUBLIC/inspirations.json" "$NEW_LIBRARY/inspirations.json"
sudo install -o www-data -g www-data -m 640 "$OLD_PUBLIC/style-library.json" "$NEW_LIBRARY/style-library.json"
sudo cp -a "$OLD_PUBLIC/images" "$NEW_LIBRARY/image-library"

sudo chown -R www-data:www-data "$DATA_DIR"
sudo find "$DATA_DIR" -type d -exec chmod 750 {} \;
sudo find "$DATA_DIR" -type f -exec chmod 640 {} \;
sudo systemctl restart image-agent-studio-history
```

## 验证

标准服务：

```bash
systemctl is-active image-agent-studio-history
curl -s http://127.0.0.1:8787/studio-api/health
```

旧兼容服务：

```bash
systemctl is-active image-sub2api-studio-history
curl -s http://127.0.0.1:8787/studio-api/health
```

公网入口：

```bash
curl -I https://studio.example.com/studio/
curl -s https://studio.example.com/studio/ | grep 'studio-assets'
curl -I https://studio.example.com/studio-api/health
```

如果 JS/CSS 返回 `text/html`，说明 Nginx fallback 或静态路径错了，会导致白屏。先修静态目录和 `/studio/studio-assets/` alias。

## 纯 Go 二进制（`studio-server`）systemd 示例

若希望脱离 Node 运行时，直接使用预编译的纯 Go 服务端（`image-agent-studio-server-go-v<version>-linux-amd64.tar.gz` / `linux-arm64.tar.gz` 解压至 `/opt/image-agent-studio/studio-server`）：

```ini
[Unit]
Description=Image Agent Studio Pure-Go Server
After=network-online.target
Wants=network-online.target

[Service]
Type=simple
User=www-data
Group=www-data
WorkingDirectory=/opt/image-agent-studio
ExecStart=/opt/image-agent-studio/studio-server
Restart=on-failure
RestartSec=3
NoNewPrivileges=yes
ProtectSystem=strict
ReadWritePaths=/var/lib/image-agent-studio

[Install]
WantedBy=multi-user.target
```

## 原则

- GitHub 仓库是唯一代码来源。
- 构建产物在 VPS 本地生成。
- 静态目录可以覆盖，持久化目录不能覆盖。
- 新部署优先用 `/var/lib/image-agent-studio`。
- 旧部署可以继续用 `/var/lib/image-sub2api-studio`，但必须显式传入路径。
- 每次更新必须看脚本最后的校验结果，不能只看页面能不能打开。
