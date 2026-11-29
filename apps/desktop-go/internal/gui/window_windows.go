//go:build windows

package gui

import (
	"encoding/json"
	"fmt"
	"net/url"
	"os/exec"
	"strings"
	"syscall"
	"unsafe"

	"github.com/jchv/go-webview2"
	"github.com/margetrp-hub/image-agent-studio/apps/desktop-go/internal/config"
)

var (
	user32                      = syscall.NewLazyDLL("user32.dll")
	procSetProcessDPIAwareness  = user32.NewProc("SetProcessDpiAwarenessContext")
	procMessageBoxW             = user32.NewProc("MessageBoxW")
)

func enableDPIAwareness() {
	// DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2 = -4
	const dpiContextPerMonitorV2 = ^uintptr(3)
	if err := procSetProcessDPIAwareness.Find(); err == nil {
		_, _, _ = procSetProcessDPIAwareness.Call(dpiContextPerMonitorV2)
	}
}

// ShowError displays a native Windows modal dialog for fatal startup/runtime errors.
func ShowError(title, body string) {
	tPtr, _ := syscall.UTF16PtrFromString(title)
	bPtr, _ := syscall.UTF16PtrFromString(body)
	const mbOKIconError = 0x00000010
	_, _, _ = procMessageBoxW.Call(0, uintptr(unsafe.Pointer(bPtr)), uintptr(unsafe.Pointer(tPtr)), mbOKIconError)
}

func validateRemoteURL(raw string) (string, error) {
	u, err := url.Parse(strings.TrimSpace(raw))
	if err != nil || (u.Scheme != "http" && u.Scheme != "https") || u.Host == "" {
		return "", fmt.Errorf("请输入有效的 http(s) 服务器地址")
	}
	return u.String(), nil
}

func Run(cfg config.DesktopConfig, localBaseURL, localToken, version string) error {
	enableDPIAwareness()

	w := webview2.NewWithOptions(webview2.WebViewOptions{
		Debug:     false,
		AutoFocus: true,
		DataPath:  config.WebViewUserDataDir(),
		WindowOptions: webview2.WindowOptions{
			Title:  "Image Agent Studio",
			Width:  uint(cfg.WindowWidth),
			Height: uint(cfg.WindowHeight),
			Center: true,
		},
	})
	if w == nil {
		ShowError(
			"Image Agent Studio - 缺少 WebView2 运行时",
			"未检测到系统 Microsoft Edge WebView2 运行时。\n请从 Microsoft 官网下载并安装 Evergreen WebView2 Runtime 后重新打开：\nhttps://developer.microsoft.com/microsoft-edge/webview2/",
		)
		return fmt.Errorf("Edge WebView2 runtime is not available")
	}
	defer w.Destroy()

	currentCfg := cfg

	_ = w.Bind("studioDesktopHost", func(action string, payloadJSON string) string {
		switch action {
		case "getInfo":
			b, _ := json.Marshal(map[string]any{
				"ok":           true,
				"version":      version,
				"mode":         currentCfg.Mode,
				"remoteUrl":    currentCfg.RemoteURL,
				"localBaseUrl": localBaseURL,
				"dataDir":      currentCfg.DataDir,
			})
			return string(b)
		case "getWorkspaceToken":
			if currentCfg.Mode != config.ModeLocal || localBaseURL == "" || localToken == "" {
				return `{"ok":false,"error":"WORKSPACE_TOKEN_UNAVAILABLE"}`
			}
			b, _ := json.Marshal(map[string]any{"ok": true, "token": localToken})
			return string(b)
		case "switchMode":
			var req struct {
				Mode      string `json:"mode"`
				RemoteURL string `json:"remoteUrl"`
			}
			_ = json.Unmarshal([]byte(payloadJSON), &req)
			nextMode := config.ModeLocal
			if localBaseURL == "" && req.Mode != config.ModeRemote {
				b, _ := json.Marshal(map[string]any{"ok": false, "error": "当前以纯远端模式启动，请先重启去掉 --remote 参数后切换回本机工作站"})
				return string(b)
			}
			target := localBaseURL + "/studio.html"
			if req.Mode == config.ModeRemote {
				validURL, err := validateRemoteURL(req.RemoteURL)
				if err != nil {
					b, _ := json.Marshal(map[string]any{"ok": false, "error": err.Error()})
					return string(b)
				}
				nextMode = config.ModeRemote
				currentCfg.RemoteURL = validURL
				target = validURL
			}
			currentCfg.Mode = nextMode
			_ = config.Save(currentCfg)
			w.Dispatch(func() {
				w.Navigate(target)
			})
			b, _ := json.Marshal(map[string]any{"ok": true, "mode": nextMode, "targetUrl": target})
			return string(b)
		case "openDataDir":
			if currentCfg.Mode != config.ModeLocal {
				return `{"ok":false,"error":"LOCAL_ONLY"}`
			}
			_ = exec.Command("explorer.exe", currentCfg.DataDir).Start()
			return `{"ok":true}`
		default:
			return `{"ok":false}`
		}
	})

	initScript := buildBridgeInitScript(currentCfg, localBaseURL, version)
	w.Init(initScript)

	targetURL := localBaseURL + "/studio.html"
	if currentCfg.Mode == config.ModeRemote && strings.TrimSpace(currentCfg.RemoteURL) != "" {
		targetURL = currentCfg.RemoteURL
	}
	w.Navigate(targetURL)
	w.Run()
	return nil
}

func buildBridgeInitScript(cfg config.DesktopConfig, localBaseURL, version string) string {
	cfgJSON, _ := json.Marshal(map[string]any{
		"version":      version,
		"mode":         cfg.Mode,
		"remoteUrl":    cfg.RemoteURL,
		"localBaseUrl": localBaseURL,
		"dataDir":      cfg.DataDir,
	})
	return fmt.Sprintf(`(function() {
  if (window.studioDesktop) return;
  var initial = %s;
  function isLocalOrigin() {
    if (!initial.localBaseUrl) return false;
    try {
      return window.location.origin === new URL(initial.localBaseUrl).origin;
    } catch (_) {
      return false;
    }
  }
  window.studioDesktop = {
    getVersion: function() { return initial.version; },
    getConfig: function() { return window.studioDesktopHost("getInfo", "").then(JSON.parse); },
    getMode: function() { return initial.mode; },
    getWorkspaceToken: function() {
      if (!isLocalOrigin()) return Promise.resolve({ ok: false, error: "FORBIDDEN_ORIGIN" });
      return window.studioDesktopHost("getWorkspaceToken", "").then(JSON.parse);
    },
    switchMode: function(mode, remoteUrl) {
      return window.studioDesktopHost("switchMode", JSON.stringify({ mode: mode, remoteUrl: remoteUrl || "" })).then(JSON.parse);
    },
    openDataDir: function() {
      if (!isLocalOrigin()) return Promise.resolve({ ok: false, error: "FORBIDDEN_ORIGIN" });
      return window.studioDesktopHost("openDataDir", "").then(JSON.parse);
    }
  };
  function el(tag, style, text) {
    var node = document.createElement(tag);
    if (style) node.style.cssText = style;
    if (typeof text === "string") node.textContent = text;
    return node;
  }
  function openSwitcher() {
    if (document.getElementById("__studioDesktopSwitcher")) return;
    window.studioDesktop.getConfig().then(function(info) {
      var wrap = el("div", "position:fixed;inset:0;z-index:2147483647;background:rgba(15,23,42,0.52);backdrop-filter:blur(6px);display:flex;align-items:center;justify-content:center;font-family:'Segoe UI Variable Text','Microsoft YaHei UI',sans-serif;");
      wrap.id = "__studioDesktopSwitcher";
      var card = el("div", "width:min(440px,92vw);background:#fff;color:#161614;border-radius:14px;padding:20px;box-shadow:0 24px 60px rgba(0,0,0,0.28);border:1px solid rgba(22,22,20,0.1);");

      var header = el("div", "display:flex;justify-content:space-between;align-items:center;margin-bottom:12px");
      var title = el("strong", "font-size:15px", "Image Agent Studio 桌面运行模式");
      var closeBtn = el("button", "border:0;background:transparent;font-size:18px;cursor:pointer;color:#666", "\u00d7");
      header.appendChild(title);
      header.appendChild(closeBtn);
      card.appendChild(header);

      var desc = el("p", "margin:0 0 12px;font-size:12.5px;color:#666;line-height:1.5");
      desc.appendChild(document.createTextNode("快捷键 "));
      var kbd = el("code", "", "Ctrl+Shift+D");
      desc.appendChild(kbd);
      desc.appendChild(document.createTextNode(" 可随时呼出此面板，在「本机独立工作站」与「直连远端服务器」之间无缝切换。"));
      card.appendChild(desc);

      var body = el("div", "display:grid;gap:8px;margin-bottom:14px");
      var localBtn = el("button", "text-align:left;padding:10px 12px;border-radius:9px;border:1px solid " + (info.mode === "local" ? "#146c63" : "#ddd") + ";background:" + (info.mode === "local" ? "rgba(20,108,99,0.08)" : "#fafafa") + ";cursor:pointer");
      localBtn.appendChild(el("strong", "display:block;font-size:13px", "本机独立工作站（Go 内嵌引擎）"));
      localBtn.appendChild(el("div", "font-size:11.5px;color:#666;margin-top:2px;word-break:break-all", "数据本地保存在：" + (info.dataDir || "")));
      body.appendChild(localBtn);

      var remoteBox = el("div", "padding:10px 12px;border-radius:9px;border:1px solid " + (info.mode === "remote" ? "#146c63" : "#ddd") + ";background:" + (info.mode === "remote" ? "rgba(20,108,99,0.08)" : "#fafafa"));
      remoteBox.appendChild(el("strong", "display:block;font-size:13px", "连接远端 Studio 服务器"));
      var remoteRow = el("div", "display:flex;gap:6px;margin-top:8px");
      var urlInput = el("input", "flex:1;min-width:0;height:32px;padding:0 8px;border:1px solid #ccc;border-radius:7px;font-size:12.5px");
      urlInput.type = "url";
      urlInput.placeholder = "https://your-studio-domain.example/studio/";
      urlInput.value = info.remoteUrl || "";
      var goBtn = el("button", "height:32px;padding:0 12px;border:0;border-radius:7px;background:#146c63;color:#fff;font-size:12.5px;font-weight:600;cursor:pointer", "连接");
      remoteRow.appendChild(urlInput);
      remoteRow.appendChild(goBtn);
      remoteBox.appendChild(remoteRow);
      body.appendChild(remoteBox);
      card.appendChild(body);

      var footer = el("div", "display:flex;justify-content:space-between;align-items:center;font-size:11.5px;color:#888");
      footer.appendChild(el("span", "", "Desktop Go v" + (info.version || "")));
      if (isLocalOrigin()) {
        var openDirBtn = el("button", "border:1px solid #ddd;background:#fff;border-radius:7px;padding:4px 10px;font-size:11.5px;cursor:pointer;color:#333", "打开本地数据目录");
        openDirBtn.onclick = function() { window.studioDesktop.openDataDir(); };
        footer.appendChild(openDirBtn);
      }
      card.appendChild(footer);

      wrap.appendChild(card);
      document.body.appendChild(wrap);
      var close = function() { wrap.remove(); };
      closeBtn.onclick = close;
      wrap.onclick = function(ev) { if (ev.target === wrap) close(); };
      localBtn.onclick = function() { window.studioDesktop.switchMode("local", ""); close(); };
      goBtn.onclick = function() {
        window.studioDesktop.switchMode("remote", urlInput.value).then(function(r) {
          if (!r.ok) alert(r.error || "切换失败");
          else close();
        });
      };
    });
  }
  window.addEventListener("keydown", function(e) {
    if ((e.ctrlKey || e.metaKey) && e.shiftKey && (e.key === "D" || e.key === "d")) {
      e.preventDefault();
      openSwitcher();
    }
  });
})();`, cfgJSON)
}
