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

// ShowConfirm asks the user via a native Win32 confirmation dialog before elevated transitions.
func ShowConfirm(title, body string) bool {
	tPtr, _ := syscall.UTF16PtrFromString(title)
	bPtr, _ := syscall.UTF16PtrFromString(body)
	const mbOKCancelIconQuestion = 0x00000021
	const idOK = 1
	ret, _, _ := procMessageBoxW.Call(0, uintptr(unsafe.Pointer(bPtr)), uintptr(unsafe.Pointer(tPtr)), mbOKCancelIconQuestion)
	return ret == idOK
}

func hasWebView2Runtime() bool {
	candidates := []string{
		os.Getenv("ProgramFiles(x86)"),
		os.Getenv("ProgramFiles"),
		os.Getenv("LOCALAPPDATA"),
	}
	for _, root := range candidates {
		if strings.TrimSpace(root) == "" {
			continue
		}
		if info, err := os.Stat(filepath.Join(root, "Microsoft", "EdgeWebView", "Application")); err == nil && info.IsDir() {
			return true
		}
	}
	return false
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
		DataPath:  config.WebViewUserDataDirFor(cfg.DataDir),
		WindowOptions: webview2.WindowOptions{
			Title:  "Image Agent Studio",
			Width:  uint(cfg.WindowWidth),
			Height: uint(cfg.WindowHeight),
			Center: true,
		},
	})
	if w == nil {
		if !hasWebView2Runtime() {
			ShowError(
				"Image Agent Studio - 缺少 WebView2 运行时",
				"未检测到系统 Microsoft Edge WebView2 运行时。\n请从 Microsoft 官网下载并安装 Evergreen WebView2 Runtime 后重新打开：\nhttps://developer.microsoft.com/microsoft-edge/webview2/",
			)
			return fmt.Errorf("Edge WebView2 runtime is not available")
		}
		ShowError(
			"Image Agent Studio - 窗口初始化失败",
			"桌面端 WebView2 容器未能初始化，可能是当前数据目录正在被另一桌面进程占用，或用户权限受限。\n建议关闭残留进程或检查目录写入权限后重试。",
		)
		return fmt.Errorf("Edge WebView2 window failed to initialize (data path conflict or permission denied)")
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
	bridge.confirmSwitch = func(targetMode, remoteURL string) bool {
		if targetMode == config.ModeLocal {
			return ShowConfirm("Image Agent Studio - 切换运行模式确认", "当前处于远端服务器模式，是否确认启动本地引擎并切换回本机工作区？")
		}
		return ShowConfirm("Image Agent Studio - 切换远端服务器确认", fmt.Sprintf("是否确认切换到新的远端服务器地址：\n%s", remoteURL))
	}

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
