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
