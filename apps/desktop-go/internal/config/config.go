package config

import (
	"encoding/json"
	"os"
	"path/filepath"
	"strings"
)

const (
	ModeLocal  = "local"
	ModeRemote = "remote"
)

type DesktopConfig struct {
	Mode         string `json:"mode"`
	RemoteURL    string `json:"remoteUrl"`
	DataDir      string `json:"dataDir"`
	WindowWidth  int    `json:"windowWidth"`
	WindowHeight int    `json:"windowHeight"`
}

func DefaultConfig() DesktopConfig {
	dataDir := defaultDataDir()
	return DesktopConfig{
		Mode:         ModeLocal,
		RemoteURL:    "https://studio.ohlao.cfd/studio/",
		DataDir:      dataDir,
		WindowWidth:  1400,
		WindowHeight: 900,
	}
}

func ConfigFilePath() string {
	base, err := os.UserConfigDir()
	if err != nil || strings.TrimSpace(base) == "" {
		base = "."
	}
	return filepath.Join(base, "ImageAgentStudio", "desktop-config.json")
}

func defaultDataDir() string {
	if localApp := strings.TrimSpace(os.Getenv("LOCALAPPDATA")); localApp != "" {
		return filepath.Join(localApp, "ImageAgentStudio", "data")
	}
	base, err := os.UserConfigDir()
	if err != nil || strings.TrimSpace(base) == "" {
		return filepath.Join(".", ".image-agent-studio-desktop-data")
	}
	return filepath.Join(base, "ImageAgentStudio", "data")
}

func WebViewUserDataDir() string {
	if localApp := strings.TrimSpace(os.Getenv("LOCALAPPDATA")); localApp != "" {
		return filepath.Join(localApp, "ImageAgentStudio", "webview2")
	}
	base, err := os.UserConfigDir()
	if err != nil || strings.TrimSpace(base) == "" {
		return filepath.Join(".", ".image-agent-studio-webview2")
	}
	return filepath.Join(base, "ImageAgentStudio", "webview2")
}

func Load() DesktopConfig {
	cfg := DefaultConfig()
	raw, err := os.ReadFile(ConfigFilePath())
	if err != nil {
		return cfg
	}
	var loaded DesktopConfig
	if err := json.Unmarshal(raw, &loaded); err != nil {
		return cfg
	}
	if loaded.Mode == ModeRemote {
		cfg.Mode = ModeRemote
	}
	if u := strings.TrimSpace(loaded.RemoteURL); u != "" {
		cfg.RemoteURL = u
	}
	if d := strings.TrimSpace(loaded.DataDir); d != "" {
		cfg.DataDir = d
	}
	if loaded.WindowWidth >= 640 {
		cfg.WindowWidth = loaded.WindowWidth
	}
	if loaded.WindowHeight >= 480 {
		cfg.WindowHeight = loaded.WindowHeight
	}
	return cfg
}

func Save(cfg DesktopConfig) error {
	p := ConfigFilePath()
	if err := os.MkdirAll(filepath.Dir(p), 0o700); err != nil {
		return err
	}
	data, err := json.MarshalIndent(cfg, "", "  ")
	if err != nil {
		return err
	}
	data = append(data, '\n')
	return os.WriteFile(p, data, 0o600)
}
