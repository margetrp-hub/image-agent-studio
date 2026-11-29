package main

import (
	"encoding/json"
	"flag"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"os"
	"strings"
	"sync"
	"time"

	"github.com/margetrp-hub/image-agent-studio/apps/desktop-go/internal/config"
	"github.com/margetrp-hub/image-agent-studio/apps/desktop-go/internal/engine"
	"github.com/margetrp-hub/image-agent-studio/apps/desktop-go/internal/gui"
)

var version = "1.0.34"

func flagPassed(name string) bool {
	found := false
	flag.Visit(func(f *flag.Flag) {
		if f.Name == name {
			found = true
		}
	})
	return found
}

func main() {
	os.Exit(run())
}

func run() int {
	remoteFlag := flag.String("remote", "", "Remote Studio URL to connect directly (optional)")
	dataDirFlag := flag.String("data-dir", "", "Override local workstation data directory")
	portFlag := flag.Int("port", 0, "Fixed loopback port for local Go engine (0 for auto)")
	headlessCheck := flag.Bool("headless-check", false, "Start local embedded Go engine, self-check endpoints, and exit")
	flag.Parse()

	cfg := config.Load()
	if strings.TrimSpace(*dataDirFlag) != "" {
		cfg.DataDir = strings.TrimSpace(*dataDirFlag)
	}
	if strings.TrimSpace(*remoteFlag) != "" {
		u, err := url.Parse(strings.TrimSpace(*remoteFlag))
		if err != nil || (u.Scheme != "http" && u.Scheme != "https") || u.Host == "" || u.User != nil {
			msg := fmt.Sprintf("无效的远端 Studio 地址: %q", *remoteFlag)
			fmt.Fprintln(os.Stderr, msg)
			if !*headlessCheck {
				gui.ShowError("Image Agent Studio - 启动参数错误", msg)
			}
			return 1
		}
		cfg.Mode = config.ModeRemote
		cfg.RemoteURL = u.String()
	}

	if !*headlessCheck {
		releaseInstance, alreadyRunning := acquireSingleInstance(cfg.DataDir)
		if alreadyRunning {
			return 0
		}
		defer releaseInstance()
	}

	port := cfg.LocalPort
	if flagPassed("port") {
		port = *portFlag
	}

	var (
		engMu     sync.Mutex
		activeEng *engine.LocalEngine
	)
	ensureLocalEngine := func() (string, string, error) {
		engMu.Lock()
		defer engMu.Unlock()
		if activeEng != nil {
			return activeEng.BaseURL, activeEng.Token, nil
		}
		started, err := engine.Start(cfg.DataDir, port, version)
		if err != nil {
			return "", "", err
		}
		activeEng = started
		return activeEng.BaseURL, activeEng.Token, nil
	}
	stopLocalEngine := func() {
		engMu.Lock()
		eng := activeEng
		activeEng = nil
		engMu.Unlock()
		if eng != nil {
			eng.Close()
		}
	}
	defer stopLocalEngine()

	if *headlessCheck {
		if _, _, err := ensureLocalEngine(); err != nil {
			fmt.Fprintf(os.Stderr, "本地工作站引擎启动失败：%v\n", err)
			return 1
		}
		engMu.Lock()
		eng := activeEng
		engMu.Unlock()
		summary, err := runHeadlessSelfCheck(eng)
		if err != nil {
			fmt.Fprintf(os.Stderr, "headless self-check failed: %v\n", err)
			return 1
		}
		enc, _ := json.MarshalIndent(summary, "", "  ")
		fmt.Println(string(enc))
		return 0
	}

	if cfg.Mode == config.ModeLocal {
		if _, _, err := ensureLocalEngine(); err != nil {
			msg := fmt.Sprintf("本地工作站引擎启动失败：%v", err)
			fmt.Fprintln(os.Stderr, msg)
			gui.ShowError("Image Agent Studio - 引擎启动失败", msg)
			return 1
		}
	}

	if err := gui.Run(cfg, ensureLocalEngine, stopLocalEngine, version); err != nil {
		fmt.Fprintf(os.Stderr, "desktop GUI error: %v\n", err)
		gui.ShowError("Image Agent Studio - 桌面端错误", fmt.Sprintf("桌面端界面异常退出：\n%v", err))
		return 1
	}
	return 0
}

func runHeadlessSelfCheck(eng *engine.LocalEngine) (map[string]any, error) {
	client := &http.Client{Timeout: 15 * time.Second}
	healthResp, err := client.Get(eng.BaseURL + "/studio-api/health")
	if err != nil {
		return nil, err
	}
	defer healthResp.Body.Close()
	if healthResp.StatusCode != http.StatusOK {
		return nil, fmt.Errorf("health status %d", healthResp.StatusCode)
	}
	var health map[string]any
	if err := json.NewDecoder(healthResp.Body).Decode(&health); err != nil {
		return nil, err
	}

	libResp, err := client.Get(eng.BaseURL + "/studio-api/library?limit=5")
	if err != nil {
		return nil, err
	}
	defer libResp.Body.Close()
	if libResp.StatusCode != http.StatusOK {
		return nil, fmt.Errorf("library status %d", libResp.StatusCode)
	}

	unauthSessionResp, err := client.Get(eng.BaseURL + "/studio-api/session")
	if err != nil {
		return nil, err
	}
	unauthSessionResp.Body.Close()
	if unauthSessionResp.StatusCode != http.StatusUnauthorized {
		return nil, fmt.Errorf("expected unauthenticated /studio-api/session status 401, got %d", unauthSessionResp.StatusCode)
	}

	authReq, err := http.NewRequest(http.MethodGet, eng.BaseURL+"/studio-api/session", nil)
	if err != nil {
		return nil, err
	}
	authReq.Header.Set("Authorization", "Bearer "+eng.Token)
	authSessionResp, err := client.Do(authReq)
	if err != nil {
		return nil, err
	}
	authSessionResp.Body.Close()
	if authSessionResp.StatusCode != http.StatusOK {
		return nil, fmt.Errorf("expected authenticated /studio-api/session status 200, got %d", authSessionResp.StatusCode)
	}

	htmlResp, err := client.Get(eng.BaseURL + "/studio.html")
	if err != nil {
		return nil, err
	}
	defer htmlResp.Body.Close()
	htmlBody, _ := io.ReadAll(io.LimitReader(htmlResp.Body, 64<<10))
	if htmlResp.StatusCode != http.StatusOK {
		return nil, fmt.Errorf("studio.html status %d", htmlResp.StatusCode)
	}

	return map[string]any{
		"ok":                  true,
		"baseUrl":             eng.BaseURL,
		"health":              health,
		"libraryOk":           libResp.StatusCode == http.StatusOK,
		"sessionAuthEnforced": unauthSessionResp.StatusCode == http.StatusUnauthorized,
		"sessionOk":           authSessionResp.StatusCode == http.StatusOK,
		"studioBytes":         len(htmlBody),
	}, nil
}
