package gui

import (
	"crypto/rand"
	"crypto/subtle"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"net"
	"net/url"
	"os"
	"strings"
	"sync"

	"github.com/margetrp-hub/image-agent-studio/apps/desktop-go/internal/config"
)

func isLoopbackHostname(host string) bool {
	h := strings.ToLower(strings.Trim(strings.TrimSpace(host), "[]"))
	if h == "localhost" || strings.HasSuffix(h, ".localhost") {
		return true
	}
	if ip := net.ParseIP(h); ip != nil {
		return ip.IsLoopback()
	}
	return false
}

// ValidateRemoteURL enforces http(s) scheme, rejects embedded credentials,
// and blocks non-loopback plaintext http:// unless STUDIO_ALLOW_INSECURE_REMOTE_HTTP=true.
func ValidateRemoteURL(raw string) (string, error) {
	u, err := url.Parse(strings.TrimSpace(raw))
	if err != nil || (u.Scheme != "http" && u.Scheme != "https") || u.Host == "" || u.User != nil {
		return "", fmt.Errorf("请输入有效的 http(s) 服务器地址（不允许携带用户名或密码）")
	}
	if u.Scheme == "http" && !isLoopbackHostname(u.Hostname()) && strings.ToLower(strings.TrimSpace(os.Getenv("STUDIO_ALLOW_INSECURE_REMOTE_HTTP"))) != "true" {
		return "", fmt.Errorf("非本机回环的远程工作台地址请使用 https://（调试明文 HTTP 需显式设置 STUDIO_ALLOW_INSECURE_REMOTE_HTTP=true）")
	}
	return u.String(), nil
}

func validateRemoteURL(raw string) (string, error) {
	return ValidateRemoteURL(raw)
}

func generateHostNonce() (string, error) {
	buf := make([]byte, 32)
	if _, err := rand.Read(buf); err != nil {
		return "", err
	}
	return hex.EncodeToString(buf), nil
}

type hostBridge struct {
	mu            sync.Mutex
	cfg           config.DesktopConfig
	localBaseURL  string
	localToken    string
	version       string
	hostNonce     string
	ensureLocal   func() (string, string, error)
	stopLocal     func()
	saveConfig    func(config.DesktopConfig) error
	confirmSwitch func(targetMode, remoteURL string) bool
	navigate      func(targetURL string)
	openDir       func(dir string)
}

func newHostBridge(
	cfg config.DesktopConfig,
	localBaseURL string,
	localToken string,
	version string,
	hostNonce string,
	ensureLocal func() (string, string, error),
	stopLocal func(),
	navigate func(targetURL string),
	openDir func(dir string),
) *hostBridge {
	return &hostBridge{
		cfg:          cfg,
		localBaseURL: strings.TrimSpace(localBaseURL),
		localToken:   strings.TrimSpace(localToken),
		version:      version,
		hostNonce:    hostNonce,
		ensureLocal:  ensureLocal,
		stopLocal:    stopLocal,
		saveConfig:   config.Save,
		navigate:     navigate,
		openDir:      openDir,
	}
}

func jsonMarshalString(payload map[string]any) string {
	b, _ := json.Marshal(payload)
	return string(b)
}

func (b *hostBridge) HandleHostCall(nonce, action, payloadJSON string) string {
	if b.hostNonce == "" || subtle.ConstantTimeCompare([]byte(nonce), []byte(b.hostNonce)) != 1 {
		return `{"ok":false,"error":"UNAUTHORIZED_HOST_CALL"}`
	}

	switch action {
	case "getInfo":
		b.mu.Lock()
		mode := b.cfg.Mode
		remoteURL := b.cfg.RemoteURL
		localBase := ""
		dataDir := ""
		if mode == config.ModeLocal {
			localBase = b.localBaseURL
			dataDir = b.cfg.DataDir
		}
		b.mu.Unlock()
		return jsonMarshalString(map[string]any{
			"ok":           true,
			"version":      b.version,
			"mode":         mode,
			"remoteUrl":    remoteURL,
			"localBaseUrl": localBase,
			"dataDir":      dataDir,
		})

	case "checkRemoteOrigin":
		var req struct {
			Origin string `json:"origin"`
		}
		_ = json.Unmarshal([]byte(payloadJSON), &req)
		origin := normalizeOrigin(req.Origin)
		b.mu.Lock()
		mode := b.cfg.Mode
		remoteURL := b.cfg.RemoteURL
		b.mu.Unlock()
		trusted := false
		if mode == config.ModeRemote && origin != "" && strings.TrimSpace(remoteURL) != "" {
			if expectedOrigin := normalizeOrigin(remoteURL); expectedOrigin != "" {
				trusted = subtle.ConstantTimeCompare([]byte(origin), []byte(expectedOrigin)) == 1
			}
		}
		return jsonMarshalString(map[string]any{"ok": true, "trusted": trusted})

	case "getWorkspaceToken":
		var req struct {
			Origin string `json:"origin"`
		}
		_ = json.Unmarshal([]byte(payloadJSON), &req)
		origin := strings.TrimSpace(req.Origin)
		b.mu.Lock()
		allowed := b.cfg.Mode == config.ModeLocal &&
			b.localBaseURL != "" &&
			b.localToken != "" &&
			subtle.ConstantTimeCompare([]byte(origin), []byte(b.localBaseURL)) == 1
		token := b.localToken
		b.mu.Unlock()
		if !allowed {
			return `{"ok":false,"error":"WORKSPACE_TOKEN_UNAVAILABLE"}`
		}
		return jsonMarshalString(map[string]any{"ok": true, "token": token})

	case "openDataDir":
		var req struct {
			Origin string `json:"origin"`
		}
		_ = json.Unmarshal([]byte(payloadJSON), &req)
		origin := strings.TrimSpace(req.Origin)
		b.mu.Lock()
		allowed := b.cfg.Mode == config.ModeLocal &&
			b.localBaseURL != "" &&
			subtle.ConstantTimeCompare([]byte(origin), []byte(b.localBaseURL)) == 1
		dataDir := b.cfg.DataDir
		openFn := b.openDir
		b.mu.Unlock()
		if !allowed {
			return `{"ok":false,"error":"LOCAL_ONLY"}`
		}
		if openFn != nil {
			openFn(dataDir)
		}
		return `{"ok":true}`

	case "switchMode":
		var req struct {
			Mode      string `json:"mode"`
			RemoteURL string `json:"remoteUrl"`
		}
		if err := json.Unmarshal([]byte(payloadJSON), &req); err != nil && strings.TrimSpace(payloadJSON) != "" {
			return jsonMarshalString(map[string]any{"ok": false, "error": "INVALID_PAYLOAD"})
		}
		b.mu.Lock()
		curMode := b.cfg.Mode
		curRemote := b.cfg.RemoteURL
		confirmFn := b.confirmSwitch
		b.mu.Unlock()
		if curMode == config.ModeRemote && confirmFn != nil {
			targetMode := config.ModeLocal
			targetRemote := ""
			if req.Mode == config.ModeRemote {
				targetMode = config.ModeRemote
				targetRemote = req.RemoteURL
			}
			if targetMode != curMode || strings.TrimSpace(targetRemote) != strings.TrimSpace(curRemote) {
				if !confirmFn(targetMode, targetRemote) {
					return jsonMarshalString(map[string]any{"ok": false, "error": "SWITCH_CANCELED_BY_USER"})
				}
			}
		}
		if req.Mode == config.ModeRemote {
			validURL, err := validateRemoteURL(req.RemoteURL)
			if err != nil {
				return jsonMarshalString(map[string]any{"ok": false, "error": err.Error()})
			}
			b.mu.Lock()
			b.cfg.Mode = config.ModeRemote
			b.cfg.RemoteURL = validURL
			b.localBaseURL = ""
			b.localToken = ""
			saveFn := b.saveConfig
			cfgCopy := b.cfg
			navFn := b.navigate
			stopFn := b.stopLocal
			b.mu.Unlock()
			if saveFn != nil {
				_ = saveFn(cfgCopy)
			}
			if stopFn != nil {
				stopFn()
			}
			if navFn != nil {
				navFn(validURL)
			}
			return jsonMarshalString(map[string]any{"ok": true, "mode": config.ModeRemote, "targetUrl": validURL})
		}

		// Switching to local mode: lazily start local engine if not yet running.
		b.mu.Lock()
		localBase := b.localBaseURL
		localToken := b.localToken
		ensureFn := b.ensureLocal
		b.mu.Unlock()

		if localBase == "" || localToken == "" {
			if ensureFn == nil {
				return jsonMarshalString(map[string]any{"ok": false, "error": "本机工作站引擎不可用"})
			}
			startedBase, startedToken, err := ensureFn()
			if err != nil || strings.TrimSpace(startedBase) == "" || strings.TrimSpace(startedToken) == "" {
				errMsg := "本机工作站引擎启动失败"
				if err != nil {
					errMsg = fmt.Sprintf("本机工作站引擎启动失败：%v", err)
				}
				return jsonMarshalString(map[string]any{"ok": false, "error": errMsg})
			}
			localBase = strings.TrimSpace(startedBase)
			localToken = strings.TrimSpace(startedToken)
		}

		b.mu.Lock()
		b.localBaseURL = localBase
		b.localToken = localToken
		b.cfg.Mode = config.ModeLocal
		saveFn := b.saveConfig
		cfgCopy := b.cfg
		navFn := b.navigate
		target := localBase + "/studio.html"
		b.mu.Unlock()

		if saveFn != nil {
			_ = saveFn(cfgCopy)
		}
		if navFn != nil {
			navFn(target)
		}
		return jsonMarshalString(map[string]any{"ok": true, "mode": config.ModeLocal, "targetUrl": target})

	default:
		return `{"ok":false,"error":"UNKNOWN_ACTION"}`
	}
}

func buildBridgeInitScript(cfg config.DesktopConfig, version, hostNonce string) string {
	cfgJSON, _ := json.Marshal(map[string]any{
		"version":   version,
		"mode":      cfg.Mode,
		"remoteUrl": cfg.RemoteURL,
	})
	nonceJSON, _ := json.Marshal(hostNonce)
	return fmt.Sprintf(`(function() {
  if (window.studioDesktop) return;
  var initial = %s;
  var hostNonce = %s;
  var _freeze = Object.freeze;
  var _defineProperty = Object.defineProperty;
  var _stringify = JSON.stringify;
  var _parse = JSON.parse;
  var _resolve = Promise.resolve.bind(Promise);
  var _URL = window.URL;
  var _hostCall = window.studioDesktopHost;
  if (window.chrome && window.chrome.webview && typeof window.chrome.webview.postMessage === "function") {
    try {
      _defineProperty(window.chrome.webview, "postMessage", {
        value: window.chrome.webview.postMessage.bind(window.chrome.webview),
        writable: false,
        configurable: false
      });
    } catch (e) {}
  }
  function isLoopbackPage() {
    var h = window.location.hostname;
    return (window.location.protocol === "http:" || window.location.protocol === "https:") && (h === "127.0.0.1" || h === "localhost" || h === "[::1]" || h === "::1");
  }
  function isTrustedDesktopPage() {
    if (isLoopbackPage()) return true;
    if (!initial.remoteUrl) return false;
    try {
      return window.location.origin === new _URL(initial.remoteUrl).origin;
    } catch (e) {
      return false;
    }
  }
  function callHost(action, payload) {
    if (!isTrustedDesktopPage()) return _resolve({ ok: false, error: "FORBIDDEN_ORIGIN" });
    return _hostCall(hostNonce, action, payload ? _stringify(payload) : "").then(function(raw) {
      return _parse(raw);
    });
  }
  function ensureSwitcherTrusted(onTrusted) {
    if (isTrustedDesktopPage()) {
      onTrusted();
      return;
    }
    var proto = window.location.protocol;
    if (proto !== "http:" && proto !== "https:") return;
    _hostCall(hostNonce, "checkRemoteOrigin", _stringify({ origin: window.location.origin })).then(function(raw) {
      var res = _parse(raw);
      if (res && res.ok && res.trusted === true) {
        initial.mode = "remote";
        initial.remoteUrl = window.location.origin;
        onTrusted();
      }
    }).catch(function() {});
  }
  var desktopAPI = _freeze({
    getVersion: _freeze(function() { return initial.version; }),
    getConfig: _freeze(function() { return callHost("getInfo", null); }),
    getMode: _freeze(function() { return initial.mode; }),
    getWorkspaceToken: _freeze(function() {
      if (!isLoopbackPage()) return _resolve({ ok: false, error: "FORBIDDEN_ORIGIN" });
      return callHost("getWorkspaceToken", { origin: window.location.origin });
    }),
    openDataDir: _freeze(function() {
      if (!isLoopbackPage()) return _resolve({ ok: false, error: "FORBIDDEN_ORIGIN" });
      return callHost("openDataDir", { origin: window.location.origin });
    })
  });
  _defineProperty(window, "studioDesktop", {
    value: desktopAPI,
    writable: false,
    configurable: false,
    enumerable: true
  });
  function el(tag, style, text) {
    var node = document.createElement(tag);
    if (style) node.style.cssText = style;
    if (typeof text === "string") node.textContent = text;
    return node;
  }
  function openSwitcher() {
    if (document.getElementById("__studioDesktopSwitcher")) return;
    callHost("getInfo", null).then(function(info) {
      if (!info || !info.ok) return;
      var isLocalActive = info.mode === "local" && Boolean(info.localBaseUrl);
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
      localBtn.appendChild(el("div", "font-size:11.5px;color:#666;margin-top:2px;word-break:break-all", isLocalActive ? ("数据本地保存在：" + (info.dataDir || "")) : "切换后将按需自动启动本机工作站引擎"));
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
      if (isLocalActive) {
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
      localBtn.onclick = function() {
        callHost("switchMode", { mode: "local", remoteUrl: "" }).then(function(r) {
          if (!r || !r.ok) {
            alert((r && r.error) || "切换本机模式失败");
            return;
          }
          close();
        });
      };
      goBtn.onclick = function() {
        callHost("switchMode", { mode: "remote", remoteUrl: urlInput.value }).then(function(r) {
          if (!r || !r.ok) {
            alert((r && r.error) || "切换远端服务器失败");
            return;
          }
          close();
        });
      };
    });
  }
  document.addEventListener("click", function(e) {
    var target = e.target && e.target.closest ? e.target.closest("a[target='_blank']") : null;
    if (!target) return;
    var rel = String(target.getAttribute("rel") || "");
    if (!/\bnoopener\b/i.test(rel)) rel = (rel ? rel + " " : "") + "noopener";
    if (!/\bnoreferrer\b/i.test(rel)) rel += " noreferrer";
    target.setAttribute("rel", rel.trim());
  }, true);
  window.addEventListener("keydown", function(e) {
    if (!e.isTrusted) return;
    if ((e.ctrlKey || e.metaKey) && e.shiftKey && (e.key === "D" || e.key === "d")) {
      e.preventDefault();
      ensureSwitcherTrusted(openSwitcher);
    }
  });
})();`, cfgJSON, nonceJSON)
}

func normalizeOrigin(rawURL string) string {
	parsed, err := url.Parse(strings.TrimSpace(rawURL))
	if err != nil || parsed.Scheme == "" || parsed.Host == "" {
		return ""
	}
	scheme := strings.ToLower(parsed.Scheme)
	hostname := strings.ToLower(parsed.Hostname())
	port := parsed.Port()
	var host string
	if port == "" || (scheme == "https" && port == "443") || (scheme == "http" && port == "80") {
		if strings.Contains(hostname, ":") {
			host = "[" + hostname + "]"
		} else {
			host = hostname
		}
	} else {
		host = net.JoinHostPort(hostname, port)
	}
	return scheme + "://" + host
}
