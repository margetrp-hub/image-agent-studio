# Deployment Presets & Ops Assets (`deploy/`)

本目录按部署形态收录 Image Agent Studio 的生产部署与运维脚本，按从简到繁推荐选择：

| 方案 | 目录 / 文件 | 适用场景 | 特点 |
| --- | --- | --- | --- |
| **极简单容器 Go 版（推荐入门）** | [`quickstart/docker-compose.go.yml`](quickstart/docker-compose.go.yml) | 个人/小团队 1 分钟体验 | 单容器内置 Go 服务端 + SQLite WAL + 前端静态资源，无 Nginx / Node 依赖 |
| **轻量网关容器版 (Lite)** | [`lite/`](lite/) | 已有 Sub2API / NewAPI 网关的团队站点 | `nginx-unprivileged:8080` + 持久化历史服务，无管理后台与本地注册 |
| **标准 Docker Compose** | 仓库根目录 [`../docker-compose.yml`](../docker-compose.yml) | 标准自托管生产部署 | 前后端分离、含可选 `gradual-go` Profile |
| **Linux VPS Git 同步 + Systemd** | [`install.sh`](install.sh) / [`sync-from-git.sh`](sync-from-git.sh) | 裸机/云主机 Nginx 托管 | 自动化构建、Systemd 加固 drop-in、备份与恢复脚本 |

## 常用运维脚本

- [`backup.sh`](backup.sh) / [`restore.sh`](restore.sh)：备份与恢复持久化数据卷。
- [`self-check.sh`](self-check.sh)：生产路由与健康状态检查。
- [`upgrade.sh`](upgrade.sh)：备份后执行平滑升级。
- [`docker-nginx.conf.template`](docker-nginx.conf.template)：非特权 Nginx 容器配置模板（监听 `8080`）。
