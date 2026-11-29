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
	"time"

	"github.com/margetrp-hub/image-agent-studio/apps/desktop-go/internal/config"
	"github.com/margetrp-hub/image-agent-studio/apps/desktop-go/internal/engine"
	"github.com/margetrp-hub/image-agent-studio/apps/desktop-go/internal/gui"
)

var version = "1.0.33"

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
		if err != nil || (u.Scheme != "http" && u.Scheme != "https") || u.Host == "" {
			msg := fmt.Sprintf("无效的远端 Studio 地址: %q", *remoteFlag)
			fmt.Fprintln(os.Stderr, msg)
			if !*headlessCheck {
				gui.ShowError("Image Agent Studio - 启动参数错误", msg)
			}
			os.Exit(1)
		}
		cfg.Mode = config.ModeRemote
		cfg.RemoteURL = u.String()
	}

	if cfg.Mode == config.ModeRemote && !*headlessCheck {
		if err := gui.Run(cfg, "", "", version); err != nil {
			fmt.Fprintf(os.Stderr, "desktop GUI error: %v\n", err)
			gui.ShowError("Image Agent Studio - 启动失败", fmt.Sprintf("桌面端界面启动失败：\n%v", err))
			os.Exit(1)
		}
		return
	}

	port := cfg.LocalPort
	if flagPassed("port") {
		port = *portFlag
	}
	eng, err := engine.Start(cfg.DataDir, port, version)
	if err != nil {
		msg := fmt.Sprintf("本地工作站引擎启动失败：%v", err)
		fmt.Fprintln(os.Stderr, msg)
		if !*headlessCheck {
			gui.ShowError("Image Agent Studio - 引擎启动失败", msg)
		}
		os.Exit(1)
	}
	defer eng.Close()

	if *headlessCheck {
		summary, err := runHeadlessSelfCheck(eng)
		if err != nil {
			fmt.Fprintf(os.Stderr, "headless self-check failed: %v\n", err)
			os.Exit(1)
		}
		enc, _ := json.MarshalIndent(summary, "", "  ")
		fmt.Println(string(enc))
		return
	}

	if err := gui.Run(cfg, eng.BaseURL, eng.Token, version); err != nil {
		fmt.Fprintf(os.Stderr, "desktop GUI error: %v\n", err)
		gui.ShowError("Image Agent Studio - 桌面端错误", fmt.Sprintf("桌面端界面异常退出：\n%v", err))
		os.Exit(1)
	}
}

func runHeadlessSelfCheck(eng *engine.LocalEngine) (map[string]any, error) {
	client := &http.Client{Timeout: 5 * time.Second}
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
		"ok":          true,
		"baseUrl":     eng.BaseURL,
		"health":      health,
		"libraryOk":   libResp.StatusCode == http.StatusOK,
		"studioBytes": len(htmlBody),
	}, nil
}
