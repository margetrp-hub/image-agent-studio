package engine

import (
	"context"
	"crypto/rand"
	"encoding/hex"
	"fmt"
	"net"
	"net/http"
	"os"
	"path/filepath"
	"strings"
	"time"

	"github.com/margetrp-hub/image-agent-studio/apps/desktop-go/internal/webui"
	"github.com/margetrp-hub/image-agent-studio/apps/server-go/studioengine"
)

type LocalEngine struct {
	BaseURL    string
	Token      string
	DataDir    string
	httpServer *http.Server
	prodSrv    *studioengine.Server
}

func loadOrCreateLocalToken(dataDir string) (string, error) {
	tokenPath := filepath.Join(dataDir, ".desktop-workspace-token")
	if raw, err := os.ReadFile(tokenPath); err == nil {
		existing := strings.TrimSpace(string(raw))
		if strings.HasPrefix(existing, "desktop-local-") && len(existing) >= 24 {
			return existing, nil
		}
	}
	tokBytes := make([]byte, 16)
	if _, err := rand.Read(tokBytes); err != nil {
		return "", err
	}
	localToken := "desktop-local-" + hex.EncodeToString(tokBytes)
	if err := os.WriteFile(tokenPath, []byte(localToken+"\n"), 0o600); err != nil {
		return "", err
	}
	return localToken, nil
}

func listenLoopback(preferredPort int) (net.Listener, error) {
	if preferredPort > 0 {
		for offset := 0; offset <= 12; offset++ {
			cand := preferredPort + offset
			if cand > 65535 {
				break
			}
			if ln, err := net.Listen("tcp", fmt.Sprintf("127.0.0.1:%d", cand)); err == nil {
				return ln, nil
			}
		}
	}
	return net.Listen("tcp", "127.0.0.1:0")
}

func Start(dataDir string, port int, version string) (*LocalEngine, error) {
	if dataDir == "" {
		dataDir = filepath.Join(".", ".image-agent-studio-desktop-data")
	}
	absData, err := filepath.Abs(dataDir)
	if err != nil {
		return nil, err
	}
	if err := os.MkdirAll(absData, 0o700); err != nil {
		return nil, err
	}
	_ = os.Chmod(absData, 0o700)

	localToken, err := loadOrCreateLocalToken(absData)
	if err != nil {
		return nil, err
	}

	ln, err := listenLoopback(port)
	if err != nil {
		return nil, err
	}
	boundPort := ln.Addr().(*net.TCPAddr).Port

	addr := ln.Addr().String()
	cfg := studioengine.LoadConfig()
	cfg.Host = "127.0.0.1"
	cfg.Port = fmt.Sprintf("%d", boundPort)
	cfg.DataDir = absData
	cfg.AuthMode = "local"
	cfg.LocalWorkspaceToken = localToken
	cfg.AllowedOrigins = []string{"http://" + addr}
	cfg.StaticFS = webui.FS()
	cfg.LibraryDir = ""
	cfg.LibraryAssetDirs = nil
	cfg.AllowPrivateProviderURLs = true
	if version != "" {
		cfg.Version = version
	}
	cfg.StartedAt = time.Now()

	prodSrv := studioengine.NewServer(cfg)
	if err := prodSrv.StartupError(); err != nil {
		_ = ln.Close()
		return nil, err
	}

	httpServer := &http.Server{
		Handler:           prodSrv,
		ReadHeaderTimeout: 10 * time.Second,
		IdleTimeout:       60 * time.Second,
		MaxHeaderBytes:    1 << 20,
	}
	go func() {
		_ = httpServer.Serve(ln)
	}()

	return &LocalEngine{
		BaseURL:    "http://" + addr,
		Token:      localToken,
		DataDir:    absData,
		httpServer: httpServer,
		prodSrv:    prodSrv,
	}, nil
}

func (e *LocalEngine) StudioURL() string {
	return e.BaseURL + "/studio.html"
}

func (e *LocalEngine) Close() {
	if e == nil {
		return
	}
	if e.prodSrv != nil {
		e.prodSrv.BeginShutdown()
	}
	ctx, cancel := context.WithTimeout(context.Background(), 3*time.Second)
	defer cancel()
	if e.httpServer != nil {
		_ = e.httpServer.Shutdown(ctx)
	}
	if e.prodSrv != nil {
		_ = e.prodSrv.Close()
	}
}
