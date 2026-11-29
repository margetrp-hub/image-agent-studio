//go:build windows

package gui

import (
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"syscall"
	"unsafe"

	"github.com/jchv/go-webview2"
	"github.com/margetrp-hub/image-agent-studio/apps/desktop-go/internal/config"
)

var (
	user32                     = syscall.NewLazyDLL("user32.dll")
	procSetProcessDPIAwareness = user32.NewProc("SetProcessDpiAwarenessContext")
	procMessageBoxW            = user32.NewProc("MessageBoxW")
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

func Run(cfg config.DesktopConfig, ensureLocal func() (string, string, error), stopLocal func(), version string) error {
	enableDPIAwareness()

	hostNonce, err := generateHostNonce()
	if err != nil {
		return fmt.Errorf("failed to initialize desktop bridge security nonce: %w", err)
	}

	var localBaseURL, localToken string
	if cfg.Mode == config.ModeLocal && ensureLocal != nil {
		base, tok, startErr := ensureLocal()
		if startErr != nil {
			return startErr
		}
		localBaseURL = base
		localToken = tok
	}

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

	bridge := newHostBridge(
		cfg,
		localBaseURL,
		localToken,
		version,
		hostNonce,
		ensureLocal,
		stopLocal,
		func(targetURL string) {
			w.Dispatch(func() {
				w.Navigate(targetURL)
			})
		},
		func(dir string) {
			abs, absErr := filepath.Abs(dir)
			if absErr != nil {
				return
			}
			info, statErr := os.Stat(abs)
			if statErr != nil || !info.IsDir() {
				return
			}
			_ = exec.Command("explorer.exe", abs).Start()
		},
	)

	_ = w.Bind("studioDesktopHost", func(nonce string, action string, payloadJSON string) string {
		return bridge.HandleHostCall(nonce, action, payloadJSON)
	})

	initScript := buildBridgeInitScript(cfg, version, hostNonce)
	w.Init(initScript)

	targetURL := localBaseURL + "/studio.html"
	if cfg.Mode == config.ModeRemote && strings.TrimSpace(cfg.RemoteURL) != "" {
		validRemote, err := validateRemoteURL(cfg.RemoteURL)
		if err != nil {
			return err
		}
		targetURL = validRemote
	}
	w.Navigate(targetURL)
	w.Run()
	return nil
}
