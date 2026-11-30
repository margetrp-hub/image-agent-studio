package gui

import (
	"encoding/json"
	"fmt"
	"strings"
	"testing"

	"github.com/margetrp-hub/image-agent-studio/apps/desktop-go/internal/config"
)

func TestValidateRemoteURLRejectsUserinfoAndInvalidSchemes(t *testing.T) {
	if _, err := validateRemoteURL("https://user:pass@studio.example.com/studio/"); err == nil {
		t.Fatalf("expected userinfo URL to be rejected")
	}
	if _, err := validateRemoteURL("javascript:alert(1)"); err == nil {
		t.Fatalf("expected javascript scheme to be rejected")
	}
	if _, err := validateRemoteURL("http://public.studio.example.com/studio/"); err == nil {
		t.Fatalf("expected non-loopback plain http remote URL to require https by default")
	}
	if gotLoopback, err := validateRemoteURL("http://127.0.0.1:8080/studio/"); err != nil || gotLoopback != "http://127.0.0.1:8080/studio/" {
		t.Fatalf("expected loopback http remote URL to remain allowed, got %q err=%v", gotLoopback, err)
	}
	t.Setenv("STUDIO_ALLOW_INSECURE_REMOTE_HTTP", "true")
	if gotOverride, err := validateRemoteURL("http://public.studio.example.com/studio/"); err != nil || gotOverride != "http://public.studio.example.com/studio/" {
		t.Fatalf("expected explicit STUDIO_ALLOW_INSECURE_REMOTE_HTTP=true override to succeed, got %q err=%v", gotOverride, err)
	}
	got, err := validateRemoteURL("https://studio.example.com/studio/")
	if err != nil || got != "https://studio.example.com/studio/" {
		t.Fatalf("expected valid https URL, got %q err=%v", got, err)
	}
}

func TestHostBridgeNonceIsolationRemoteRedactionAndLazyLocalSwitch(t *testing.T) {
	nonce, err := generateHostNonce()
	if err != nil || len(nonce) != 64 {
		t.Fatalf("expected 64-hex nonce, got %q err=%v", nonce, err)
	}

	var navigated []string
	var opened []string
	lazyCalls := 0
	cfg := config.DesktopConfig{
		Mode:      config.ModeRemote,
		RemoteURL: "https://studio.example.com/studio/",
		DataDir:   "/tmp/secret-desktop-data",
	}

	stopped := 0
	b := newHostBridge(
		cfg,
		"",
		"",
		"1.0.34-test",
		nonce,
		func() (string, string, error) {
			lazyCalls++
			return "http://127.0.0.1:29876", "desktop-local-secret-token", nil
		},
		func() {
			stopped++
		},
		func(targetURL string) {
			navigated = append(navigated, targetURL)
		},
		func(dir string) {
			opened = append(opened, dir)
		},
	)
	b.saveConfig = func(config.DesktopConfig) error { return nil }

	// 1. Invalid nonce must be rejected
	if res := b.HandleHostCall("bad-nonce", "getInfo", ""); !strings.Contains(res, "UNAUTHORIZED_HOST_CALL") {
		t.Fatalf("expected UNAUTHORIZED_HOST_CALL for wrong nonce, got %s", res)
	}

	// 2. Remote mode must redact dataDir and localBaseUrl
	var remoteInfo map[string]any
	if err := json.Unmarshal([]byte(b.HandleHostCall(nonce, "getInfo", "")), &remoteInfo); err != nil {
		t.Fatalf("unmarshal remote getInfo failed: %v", err)
	}
	if remoteInfo["dataDir"] != "" || remoteInfo["localBaseUrl"] != "" {
		t.Fatalf("expected dataDir and localBaseUrl to be redacted in remote mode, got %+v", remoteInfo)
	}

	// 3. Token must not be issued in remote mode even with spoofed origin
	if res := b.HandleHostCall(nonce, "getWorkspaceToken", `{"origin":"http://127.0.0.1:29876"}`); !strings.Contains(res, "WORKSPACE_TOKEN_UNAVAILABLE") {
		t.Fatalf("expected token blocked in remote mode, got %s", res)
	}

	// 4. Switch from remote to local lazily starts engine and navigates
	switchRes := b.HandleHostCall(nonce, "switchMode", `{"mode":"local","remoteUrl":""}`)
	if !strings.Contains(switchRes, `"ok":true`) || lazyCalls != 1 {
		t.Fatalf("expected lazy switch to local succeed once, got %s (lazyCalls=%d)", switchRes, lazyCalls)
	}
	if len(navigated) != 1 || navigated[0] != "http://127.0.0.1:29876/studio.html" {
		t.Fatalf("unexpected navigation after local switch: %v", navigated)
	}

	// 5. After switching to local, exact local origin receives token and wrong origin is denied
	if res := b.HandleHostCall(nonce, "getWorkspaceToken", `{"origin":"https://evil.example"}`); !strings.Contains(res, "WORKSPACE_TOKEN_UNAVAILABLE") {
		t.Fatalf("expected evil origin rejected, got %s", res)
	}
	tokRes := b.HandleHostCall(nonce, "getWorkspaceToken", `{"origin":"http://127.0.0.1:29876"}`)
	if !strings.Contains(tokRes, "desktop-local-secret-token") {
		t.Fatalf("expected local origin to receive workspace token, got %s", tokRes)
	}

	if res := b.HandleHostCall(nonce, "openDataDir", `{"origin":"http://127.0.0.1:29876"}`); !strings.Contains(res, `"ok":true`) || len(opened) != 1 {
		t.Fatalf("expected openDataDir succeed for local origin, got %s opened=%v", res, opened)
	}

	// 6. Switch back to remote stops local engine and redacts local info
	remSwitch := b.HandleHostCall(nonce, "switchMode", `{"mode":"remote","remoteUrl":"https://studio.example.com/studio/"}`)
	if !strings.Contains(remSwitch, `"ok":true`) || stopped != 1 {
		t.Fatalf("expected switch to remote stop local engine once, got %s stopped=%d", remSwitch, stopped)
	}
	if res := b.HandleHostCall(nonce, "getWorkspaceToken", `{"origin":"http://127.0.0.1:29876"}`); !strings.Contains(res, "WORKSPACE_TOKEN_UNAVAILABLE") {
		t.Fatalf("expected local token cleared after switch to remote, got %s", res)
	}
}

func TestHostBridgeSwitchToLocalFailureStaysInRemoteMode(t *testing.T) {
	nonce, _ := generateHostNonce()
	cfg := config.DesktopConfig{
		Mode:      config.ModeRemote,
		RemoteURL: "https://studio.example.com/studio/",
		DataDir:   "/tmp/data",
	}
	b := newHostBridge(
		cfg,
		"",
		"",
		"1.0.34-test",
		nonce,
		func() (string, string, error) {
			return "", "", fmt.Errorf("port unavailable")
		},
		nil,
		nil,
		nil,
	)
	b.saveConfig = func(config.DesktopConfig) error { return nil }

	res := b.HandleHostCall(nonce, "switchMode", `{"mode":"local","remoteUrl":""}`)
	if !strings.Contains(res, `"ok":false`) || !strings.Contains(res, "port unavailable") {
		t.Fatalf("expected error response on lazy start failure, got %s", res)
	}
	info := b.HandleHostCall(nonce, "getInfo", "")
	if !strings.Contains(info, `"mode":"remote"`) {
		t.Fatalf("expected mode to remain remote on failure, got %s", info)
	}
}

func TestBridgeInitScriptHidesSwitchModeAndPassesNonceLocally(t *testing.T) {
	script := buildBridgeInitScript(config.DefaultConfig(), "1.0.34-test", "deadbeefnonce")
	if strings.Contains(script, "switchMode:") {
		t.Fatalf("window.studioDesktop must not expose switchMode directly")
	}
	if !strings.Contains(script, `var hostNonce = "deadbeefnonce"`) {
		t.Fatalf("expected hostNonce bound inside IIFE closure")
	}
	if strings.Contains(script, "window.hostNonce") {
		t.Fatalf("hostNonce must never be attached to window")
	}
	if !strings.Contains(script, "切换本机模式失败") {
		t.Fatalf("expected error alert guard on localBtn switch failure")
	}
	if !strings.Contains(script, "Object.freeze") || !strings.Contains(script, "Object.defineProperty") {
		t.Fatalf("expected frozen non-configurable studioDesktop bridge")
	}
	if strings.Contains(script, "_hostCall.call(") {
		t.Fatalf("bridge script must invoke _hostCall directly instead of Function.prototype.call")
	}
	if !strings.Contains(script, "isTrustedDesktopPage") || !strings.Contains(script, "writable: false") {
		t.Fatalf("expected trusted origin guard and frozen webview postMessage in bridge script")
	}
	if !strings.Contains(script, "if (!e.isTrusted) return;") {
		t.Fatalf("bridge keydown shortcut must ignore untrusted synthetic events")
	}
}

func TestHostBridgeConfirmSwitchBlocksUnconfirmedRemoteToLocalEscape(t *testing.T) {
	nonce, _ := generateHostNonce()
	cfg := config.DesktopConfig{
		Mode:      config.ModeRemote,
		RemoteURL: "https://remote.example.com/studio/",
		DataDir:   "/tmp/confirm-data",
	}
	started := false
	b := newHostBridge(
		cfg, "", "", "1.0.34-test", nonce,
		func() (string, string, error) {
			started = true
			return "http://127.0.0.1:28888", "tok", nil
		},
		nil, nil, nil,
	)
	b.saveConfig = func(config.DesktopConfig) error { return nil }
	b.confirmSwitch = func(targetMode, remoteURL string) bool { return false }

	res := b.HandleHostCall(nonce, "switchMode", `{"mode":"local"}`)
	if !strings.Contains(res, "SWITCH_CANCELED_BY_USER") || started {
		t.Fatalf("expected canceled switch to avoid starting local engine, res=%s started=%v", res, started)
	}
}

func TestHostBridgeDynamicRemoteOriginSyncAfterLocalSwitch(t *testing.T) {
	nonce, _ := generateHostNonce()
	cfg := config.DefaultConfig()
	cfg.Mode = config.ModeLocal
	cfg.DataDir = "/tmp/local-data"

	b := newHostBridge(
		cfg, "http://127.0.0.1:18787", "tok", "1.0.34-test", nonce,
		nil, func() {}, func(string) {}, nil,
	)
	b.saveConfig = func(config.DesktopConfig) error { return nil }

	// Initially in local mode: remote origin must not be trusted.
	initCheck := b.HandleHostCall(nonce, "checkRemoteOrigin", `{"origin":"https://studio.example.com"}`)
	if !strings.Contains(initCheck, `"trusted":false`) {
		t.Fatalf("expected remote origin untrusted while in local mode, got %s", initCheck)
	}

	// Switch to remote; now checkRemoteOrigin must trust exact remote origin and reject unrelated origins.
	swRes := b.HandleHostCall(nonce, "switchMode", `{"mode":"remote","remoteUrl":"https://studio.example.com/studio/"}`)
	if !strings.Contains(swRes, `"ok":true`) {
		t.Fatalf("expected switchMode remote succeed, got %s", swRes)
	}
	trustedRes := b.HandleHostCall(nonce, "checkRemoteOrigin", `{"origin":"https://studio.example.com"}`)
	if !strings.Contains(trustedRes, `"trusted":true`) {
		t.Fatalf("expected switched remote origin to be trusted dynamically, got %s", trustedRes)
	}
	defaultPortRes := b.HandleHostCall(nonce, "checkRemoteOrigin", `{"origin":"https://studio.example.com:443"}`)
	if !strings.Contains(defaultPortRes, `"trusted":true`) {
		t.Fatalf("expected explicit :443 remote origin normalized cleanly, got %s", defaultPortRes)
	}
	t.Setenv("STUDIO_ALLOW_INSECURE_REMOTE_HTTP", "true")
	mixedCase := b.HandleHostCall(nonce, "switchMode", `{"mode":"remote","remoteUrl":"http://Studio.Example.com:80/studio/"}`)
	if !strings.Contains(mixedCase, `"ok":true`) {
		t.Fatalf("expected switchMode with :80 URL succeed, got %s", mixedCase)
	}
	if res := normalizeOrigin("https://Studio.Example.com:8443/studio/"); res != "https://studio.example.com:8443" {
		t.Fatalf("expected uppercase non-default host normalized to lowercase, got %q", res)
	}
	if res := normalizeOrigin("http://[::1]:80/studio/"); res != "http://[::1]" {
		t.Fatalf("expected IPv6 default :80 stripped cleanly, got %q", res)
	}
	if res := normalizeOrigin("http://[::1]:18787/studio/"); res != "http://[::1]:18787" {
		t.Fatalf("expected IPv6 non-default port preserved cleanly, got %q", res)
	}
	evilRes := b.HandleHostCall(nonce, "checkRemoteOrigin", `{"origin":"https://evil.example.com"}`)
	if !strings.Contains(evilRes, `"trusted":false`) {
		t.Fatalf("expected foreign origin rejected, got %s", evilRes)
	}
}

func TestBridgeInitScriptContainsOriginSyncAndNoopenerGuard(t *testing.T) {
	script := buildBridgeInitScript(config.DefaultConfig(), "1.0.34-test", "deadbeefnonce")
	if !strings.Contains(script, "ensureSwitcherTrusted") || !strings.Contains(script, "checkRemoteOrigin") {
		t.Fatalf("expected dynamic remote origin sync inside bridge init script")
	}
	if !strings.Contains(script, "noopener") || !strings.Contains(script, "noreferrer") {
		t.Fatalf("expected target=_blank noopener noreferrer hardening inside bridge init script")
	}
	if !strings.Contains(script, "var _URL = window.URL;") || !strings.Contains(script, "new _URL(initial.remoteUrl)") {
		t.Fatalf("expected cached _URL inside bridge init script to prevent global URL tampering")
	}
}
