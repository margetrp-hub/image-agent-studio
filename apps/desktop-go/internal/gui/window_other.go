//go:build !windows

package gui

import (
	"fmt"

	"github.com/margetrp-hub/image-agent-studio/apps/desktop-go/internal/config"
)

func Run(cfg config.DesktopConfig, localBaseURL, version string) error {
	target := localBaseURL + "/studio.html"
	if cfg.Mode == config.ModeRemote && cfg.RemoteURL != "" {
		target = cfg.RemoteURL
	}
	return fmt.Errorf("native WebView2 desktop GUI is built for Windows; headless server is available at %s (version %s)", target, version)
}
