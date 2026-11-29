//go:build !windows

package gui

import (
	"fmt"
	"os"

	"github.com/margetrp-hub/image-agent-studio/apps/desktop-go/internal/config"
)

// ShowError reports fatal desktop startup errors to stderr on non-Windows platforms.
func ShowError(title, body string) {
	fmt.Fprintf(os.Stderr, "%s: %s\n", title, body)
}

func Run(cfg config.DesktopConfig, localBaseURL, _ string, version string) error {
	target := localBaseURL + "/studio.html"
	if cfg.Mode == config.ModeRemote && cfg.RemoteURL != "" {
		target = cfg.RemoteURL
	}
	return fmt.Errorf("native WebView2 desktop GUI is built for Windows; headless server is available at %s (version %s)", target, version)
}
