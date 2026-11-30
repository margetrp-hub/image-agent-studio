package config

import (
	"crypto/sha256"
	"encoding/hex"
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
	LocalPort    int    `json:"localPort"`
	WindowWidth  int    `json:"windowWidth"`
	WindowHeight int    `json:"windowHeight"`
}

var executableDir = func() string {
	exe, err := os.Executable()
	if err != nil || strings.TrimSpace(exe) == "" {
		return ""
	}
	return filepath.Dir(exe)
}

// IsPortableMode returns true when portable.flag or a local data folder sits next to the executable.
func IsPortableMode() bool {
	dir := executableDir()
	if dir == "" {
		return false
	}
	if info, err := os.Stat(filepath.Join(dir, "portable.flag")); err == nil && !info.IsDir() {
		return true
	}
	if info, err := os.Stat(filepath.Join(dir, "data")); err == nil && info.IsDir() {
		return true
	}
	return false
}

func DefaultConfig() DesktopConfig {
	dataDir := defaultDataDir()
	return DesktopConfig{
		Mode:         ModeLocal,
		RemoteURL:    "",
		DataDir:      dataDir,
		LocalPort:    18787,
		WindowWidth:  1400,
		WindowHeight: 900,
	}
}

func ConfigFilePath() string {
	if IsPortableMode() {
		return filepath.Join(executableDir(), "data", "desktop-config.json")
	}
	base, err := os.UserConfigDir()
	if err != nil || strings.TrimSpace(base) == "" {
		base = "."
	}
	return filepath.Join(base, "ImageAgentStudio", "desktop-config.json")
}

func defaultDataDir() string {
	if IsPortableMode() {
		return filepath.Join(executableDir(), "data")
	}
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
	return WebViewUserDataDirFor("")
}

func WebViewUserDataDirFor(dataDir string) string {
	var base string
	if IsPortableMode() {
		base = filepath.Join(executableDir(), "data", "webview2")
	} else if localApp := strings.TrimSpace(os.Getenv("LOCALAPPDATA")); localApp != "" {
		base = filepath.Join(localApp, "ImageAgentStudio", "webview2")
	} else if cfgBase, err := os.UserConfigDir(); err == nil && strings.TrimSpace(cfgBase) != "" {
		base = filepath.Join(cfgBase, "ImageAgentStudio", "webview2")
	} else {
		base = filepath.Join(".", ".image-agent-studio-webview2")
	}

	cleaned := strings.TrimSpace(dataDir)
	if cleaned == "" {
		return base
	}
	absCustom, err1 := filepath.Abs(cleaned)
	absDefault, err2 := filepath.Abs(defaultDataDir())
	if err1 == nil && err2 == nil && strings.EqualFold(filepath.Clean(absCustom), filepath.Clean(absDefault)) {
		return base
	}
	norm := strings.ToLower(filepath.Clean(absCustom))
	if absCustom == "" {
		norm = strings.ToLower(filepath.Clean(cleaned))
	}
	sum := sha256.Sum256([]byte(norm))
	return base + "-" + hex.EncodeToString(sum[:6])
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
	if loaded.LocalPort >= 1024 && loaded.LocalPort <= 65535 {
		cfg.LocalPort = loaded.LocalPort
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
	dir := filepath.Dir(p)
	if err := os.MkdirAll(dir, 0o700); err != nil {
		return err
	}
	data, err := json.MarshalIndent(cfg, "", "  ")
	if err != nil {
		return err
	}
	data = append(data, '\n')
	tmpFile, err := os.CreateTemp(dir, ".desktop-config-*.tmp")
	if err != nil {
		return err
	}
	tmpName := tmpFile.Name()
	if _, err := tmpFile.Write(data); err != nil {
		_ = tmpFile.Close()
		_ = os.Remove(tmpName)
		return err
	}
	_ = tmpFile.Chmod(0o600)
	if err := tmpFile.Close(); err != nil {
		_ = os.Remove(tmpName)
		return err
	}
	if err := os.Rename(tmpName, p); err != nil {
		_ = os.Remove(tmpName)
		return err
	}
	return nil
}
