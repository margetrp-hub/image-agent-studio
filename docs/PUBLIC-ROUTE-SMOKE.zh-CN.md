# 线上页面路由验收

[English](./PUBLIC-ROUTE-SMOKE.md) | 简体中文

每次 VPS 从 GitHub 同步并部署完成后，除了确认页面能打开，还要确认线上页面实际加载了最新构建、静态资源 hash 正确，并且生成按钮没有绕过 `/studio-api/generation-jobs` 直接走 `/v1/responses`。配合部署流程详见 [VPS-GIT-SYNC.zh-CN.md](./VPS-GIT-SYNC.zh-CN.md)。

## 命令

在仓库目录执行（默认测试地址可通过位置参数或 `PUBLIC_STUDIO_URL` 传入）：

```bash
npm run smoke:public:route -- https://studio.example.com/studio/

# 可选：同时校验构建产物中的最新 JS/CSS 文件名是否已生效
PUBLIC_STUDIO_URL=https://studio.example.com/studio/ \
EXPECTED_STUDIO_JS=studio-xxxx.js \
EXPECTED_STUDIO_CSS=studio-yyyy.css \
  npm run smoke:public:route
```

这个脚本会打开公网真实页面，注入一个测试用手动网关地址，并拦截上游与本地任务接口返回 1px 测试图片，不会消耗真实生图额度。

## 通过标准

输出里应该看到：

```json
{
  "ok": true,
  "pageUrl": "https://studio.example.com/studio/",
  "jsAssets": ["studio-xxxx.js"],
  "cssAssets": ["studio-yyyy.css"],
  "resultImages": ["data:image/png;base64,..."],
  "requests": {
    "generations": [],
    "responses": [],
    "chat": [],
    "jobs": [
      {
        "method": "POST",
        "body": {
          "request": {
            "route": "generations"
          }
        }
      }
    ]
  }
}
```

含义：

- 浏览器只提交 `/studio-api/generation-jobs`。
- 服务端任务 route 是 `generations`。
- 生成按钮没有直接调用 `/v1/responses`。
- 生成按钮没有调用提示词助手 `/v1/chat/completions`。

## 常见失败

如果 `responses` 不为空，说明线上页面的生成按钮还在走旧路径。

如果 `jsAssets` / `cssAssets` 还是旧 hash，说明 VPS 没有真正部署最新构建，优先检查：

```bash
cd /opt/image-agent-studio-repo
git rev-parse --short HEAD
curl -s https://studio.example.com/studio/ | grep 'studio-assets'
```

如果公网页面仍然是旧 hash，再检查 Nginx 是否读取正确的 `STATIC_DIR`（默认 `/var/www/image-agent-studio`），以及 `deploy/sync-from-git.sh` 是否真的完成。
