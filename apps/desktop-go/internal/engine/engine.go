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

	tokBytes := make([]byte, 16)
	_, _ = rand.Read(tokBytes)
	localToken := "desktop-local-" + hex.EncodeToString(tokBytes)

	cfg := studioengine.LoadConfig()
	cfg.Host = "127.0.0.1"
	cfg.Port = fmt.Sprintf("%d", port)
	cfg.DataDir = absData
	cfg.AuthMode = "local"
	cfg.StaticFS = webui.FS()
	cfg.AllowPrivateProviderURLs = true
	if version != "" {
		cfg.Version = version
	}
	cfg.StartedAt = time.Now()

	prodSrv := studioengine.NewServer(cfg)
	if err := prodSrv.StartupError(); err != nil {
		return nil, err
	}

	ln, err := net.Listen("tcp", fmt.Sprintf("127.0.0.1:%d", port))
	if err != nil {
		_ = prodSrv.Close()
		return nil, err
	}

	httpServer := &http.Server{
		Handler:           prodSrv,
		ReadHeaderTimeout: 10 * time.Second,
	}
	go func() {
		_ = httpServer.Serve(ln)
	}()

	addr := ln.Addr().String()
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
	ctx, cancel := context.WithTimeout(context.Background(), 3*time.Second)
	defer cancel()
	if e.httpServer != nil {
		_ = e.httpServer.Shutdown(ctx)
	}
	if e.prodSrv != nil {
		_ = e.prodSrv.Close()
	}
}
