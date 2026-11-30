package config

import (
	"os"
	"path/filepath"
	"testing"
)

func TestDefaultConfigAndSaveLoadRoundTrip(t *testing.T) {
	tmpHome := t.TempDir()
	t.Setenv("APPDATA", tmpHome)
	t.Setenv("XDG_CONFIG_HOME", tmpHome)
	t.Setenv("LOCALAPPDATA", tmpHome)

	def := DefaultConfig()
	if def.Mode != ModeLocal {
		t.Fatalf("expected default mode %q, got %q", ModeLocal, def.Mode)
	}
	if def.RemoteURL != "" {
		t.Fatalf("expected clean open-source default RemoteURL, got %q", def.RemoteURL)
	}
	if def.LocalPort != 18787 {
		t.Fatalf("expected default LocalPort 18787, got %d", def.LocalPort)
	}

	custom := def
	custom.Mode = ModeRemote
	custom.RemoteURL = "https://studio.example.com/studio/"
	custom.LocalPort = 19001
	custom.WindowWidth = 1280
	custom.WindowHeight = 800

	if err := Save(custom); err != nil {
		t.Fatalf("Save failed: %v", err)
	}

	if _, err := os.Stat(ConfigFilePath()); err != nil {
		t.Fatalf("expected config file to exist at %s: %v", ConfigFilePath(), err)
	}

	loaded := Load()
	if loaded.Mode != ModeRemote || loaded.RemoteURL != custom.RemoteURL || loaded.LocalPort != 19001 {
		t.Fatalf("loaded config mismatch: %+v", loaded)
	}
	if filepath.Base(ConfigFilePath()) != "desktop-config.json" {
		t.Fatalf("unexpected config filename: %s", ConfigFilePath())
	}

	// Invalid out-of-range LocalPort in config JSON should fall back to default.
	if err := os.WriteFile(ConfigFilePath(), []byte(`{"localPort": 80}`), 0o600); err != nil {
		t.Fatalf("write invalid port config failed: %v", err)
	}
	fallbackCfg := Load()
	if fallbackCfg.LocalPort != 18787 {
		t.Fatalf("expected invalid port 80 to fall back to 18787, got %d", fallbackCfg.LocalPort)
	}
}

func TestIsPortableModeAndPaths(t *testing.T) {
	origExecDir := executableDir
	t.Cleanup(func() {
		executableDir = origExecDir
	})

	// Non-portable fallback when neither portable.flag nor sibling data/ exists.
	plainExeDir := t.TempDir()
	tmpHome := t.TempDir()
	t.Setenv("APPDATA", tmpHome)
	t.Setenv("XDG_CONFIG_HOME", tmpHome)
	t.Setenv("LOCALAPPDATA", tmpHome)
	executableDir = func() string { return plainExeDir }

	if IsPortableMode() {
		t.Fatalf("expected IsPortableMode() false in clean temp dir")
	}
	if cfgPath := ConfigFilePath(); cfgPath != filepath.Join(tmpHome, "ImageAgentStudio", "desktop-config.json") {
		t.Fatalf("expected user config dir path %q, got %q", filepath.Join(tmpHome, "ImageAgentStudio", "desktop-config.json"), cfgPath)
	}
	if dataDir := defaultDataDir(); dataDir != filepath.Join(tmpHome, "ImageAgentStudio", "data") {
		t.Fatalf("expected user local data dir, got %q", dataDir)
	}

	// Sibling portable.flag activates portable mode.
	flagExeDir := t.TempDir()
	if err := os.WriteFile(filepath.Join(flagExeDir, "portable.flag"), []byte(""), 0o600); err != nil {
		t.Fatalf("write portable.flag failed: %v", err)
	}
	executableDir = func() string { return flagExeDir }
	if !IsPortableMode() {
		t.Fatalf("expected portable.flag to enable portable mode")
	}
	if got := ConfigFilePath(); got != filepath.Join(flagExeDir, "data", "desktop-config.json") {
		t.Fatalf("unexpected portable config path: %q", got)
	}
	if got := WebViewUserDataDir(); got != filepath.Join(flagExeDir, "data", "webview2") {
		t.Fatalf("unexpected portable webview2 path: %q", got)
	}

	// Sibling data/ folder activates portable mode without portable.flag.
	dataExeDir := t.TempDir()
	if err := os.MkdirAll(filepath.Join(dataExeDir, "data"), 0o700); err != nil {
		t.Fatalf("mkdir portable data failed: %v", err)
	}
	executableDir = func() string { return dataExeDir }
	if !IsPortableMode() {
		t.Fatalf("expected sibling data/ dir to enable portable mode")
	}
	if got := defaultDataDir(); got != filepath.Join(dataExeDir, "data") {
		t.Fatalf("unexpected portable defaultDataDir: %q", got)
	}

	// Custom --data-dir paths must resolve to distinct isolated WebView2 user-data directories.
	wvDefault := WebViewUserDataDirFor(defaultDataDir())
	wvA := WebViewUserDataDirFor(filepath.Join(t.TempDir(), "profile-a"))
	wvB := WebViewUserDataDirFor(filepath.Join(t.TempDir(), "profile-b"))
	if wvDefault != WebViewUserDataDir() {
		t.Fatalf("expected defaultDataDir to match default WebViewUserDataDir: %q vs %q", wvDefault, WebViewUserDataDir())
	}
	if wvA == wvDefault || wvB == wvDefault || wvA == wvB {
		t.Fatalf("expected isolated WebViewUserDataDir per custom dataDir, got default=%q a=%q b=%q", wvDefault, wvA, wvB)
	}
}
