package main

import (
	"context"
	"log/slog"
	"net"
	"net/http"
	"os"
	"os/signal"
	"strings"
	"syscall"
	"time"

	"github.com/margetrp-hub/image-agent-studio/apps/server-go/internal/config"
	"github.com/margetrp-hub/image-agent-studio/apps/server-go/internal/httpapi"
	"github.com/margetrp-hub/image-agent-studio/apps/server-go/internal/production"
	"github.com/margetrp-hub/image-agent-studio/apps/server-go/internal/store"
)

func main() {
	runtimeMode := strings.ToLower(strings.TrimSpace(os.Getenv("STUDIO_RUNTIME_MODE")))
	authMode := strings.ToLower(strings.TrimSpace(os.Getenv("STUDIO_AUTH_MODE")))
	if runtimeMode == "production" || authMode != "" {
		prodCfg := production.LoadConfig()
		prodSrv := production.NewServer(prodCfg)
		if err := prodSrv.StartupError(); err != nil {
			slog.Error("go production server initialization failed", "error", err)
			os.Exit(1)
		}
		defer func() { _ = prodSrv.Close() }()

		addr := net.JoinHostPort(prodCfg.Host, prodCfg.Port)
		httpServer := &http.Server{
			Addr:              addr,
			Handler:           prodSrv,
			ReadHeaderTimeout: 10 * time.Second,
		}

		ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
		defer stop()
		go func() {
			<-ctx.Done()
			shutdownCtx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
			defer cancel()
			_ = httpServer.Shutdown(shutdownCtx)
		}()

		slog.Info("image-agent-studio go production server listening",
			"address", addr,
			"dataDir", prodCfg.DataDir,
			"authMode", prodCfg.AuthMode,
			"version", prodCfg.Version,
		)
		if err := httpServer.ListenAndServe(); err != nil && err != http.ErrServerClosed {
			slog.Error("go production server failed", "error", err)
			os.Exit(1)
		}
		return
	}

	cfg := config.Load()
	studioStore := store.New(cfg.DataDir)
	server := httpapi.NewServer(cfg, studioStore)
	if err := server.StartupError(); err != nil {
		slog.Error("go server initialization failed", "error", err)
		os.Exit(1)
	}

	httpServer := &http.Server{
		Addr:              cfg.Address(),
		Handler:           server,
		ReadHeaderTimeout: 10 * time.Second,
	}

	slog.Info("image-agent-studio go server listening",
		"address", cfg.Address(),
		"dataDir", cfg.DataDir,
		"version", cfg.Version,
	)

	if err := httpServer.ListenAndServe(); err != nil && err != http.ErrServerClosed {
		slog.Error("go server failed", "error", err)
		os.Exit(1)
	}
}
