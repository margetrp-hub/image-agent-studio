package main

import (
	"encoding/json"
	"flag"
	"fmt"
	"io"
	"net/http"
	"os"
	"strings"

	"github.com/margetrp-hub/image-agent-studio/apps/desktop-go/internal/config"
	"github.com/margetrp-hub/image-agent-studio/apps/desktop-go/internal/engine"
	"github.com/margetrp-hub/image-agent-studio/apps/desktop-go/internal/gui"
)

var version = "1.0.33"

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
		cfg.Mode = config.ModeRemote
		cfg.RemoteURL = strings.TrimSpace(*remoteFlag)
	}

	eng, err := engine.Start(cfg.DataDir, *portFlag, version)
	if err != nil {
		fmt.Fprintf(os.Stderr, "failed to start embedded Go engine: %v\n", err)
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

	if err := gui.Run(cfg, eng.BaseURL, version); err != nil {
		fmt.Fprintf(os.Stderr, "desktop GUI error: %v\n", err)
		os.Exit(1)
	}
}

func runHeadlessSelfCheck(eng *engine.LocalEngine) (map[string]any, error) {
	healthResp, err := http.Get(eng.BaseURL + "/studio-api/health")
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

	libResp, err := http.Get(eng.BaseURL + "/studio-api/library?limit=5")
	if err != nil {
		return nil, err
	}
	defer libResp.Body.Close()
	if libResp.StatusCode != http.StatusOK {
		return nil, fmt.Errorf("library status %d", libResp.StatusCode)
	}

	htmlResp, err := http.Get(eng.BaseURL + "/studio.html")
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
