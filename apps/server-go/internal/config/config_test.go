package config

import (
	"encoding/hex"
	"strings"
	"testing"
)

func TestLoadDefaultsAndEnvOverrides(t *testing.T) {
	t.Setenv("STUDIO_DATA_DIR", t.TempDir())
	t.Setenv("STUDIO_GO_HOST", "0.0.0.0")
	t.Setenv("STUDIO_GO_PORT", "9099")
	t.Setenv("STUDIO_VERSION", "1.0.34")
	t.Setenv("STUDIO_REGISTRATION_ENABLED", "false")
	t.Setenv("STUDIO_MASTER_KEY", strings.Repeat("ab", 32))

	cfg := Load()
	if cfg.Address() != "0.0.0.0:9099" {
		t.Fatalf("expected address 0.0.0.0:9099, got %q", cfg.Address())
	}
	if cfg.Version != "1.0.34" || cfg.RegistrationEnabled {
		t.Fatalf("unexpected version or registration flag: %+v", cfg)
	}
	key, err := cfg.MasterKeyBytes()
	if err != nil || len(key) != 32 || hex.EncodeToString(key) != strings.Repeat("ab", 32) {
		t.Fatalf("expected valid 32-byte MasterKeyBytes, got len=%d err=%v", len(key), err)
	}

	t.Setenv("STUDIO_MASTER_KEY", "short")
	cfgBad := Load()
	if _, err := cfgBad.MasterKeyBytes(); err == nil {
		t.Fatalf("expected invalid MasterKeyBytes to fail")
	}
}
