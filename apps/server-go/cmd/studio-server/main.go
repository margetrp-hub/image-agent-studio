package main

import (
	"context"
	"flag"
	"fmt"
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

var version = "1.0.34"

func runHealthcheck(targetURL string) int {
	if strings.TrimSpace(targetURL) == "" {
		port := strings.TrimSpace(os.Getenv("PORT"))
		if port == "" {
			port = strings.TrimSpace(os.Getenv("STUDIO_HISTORY_PORT"))
		}
		if port == "" {
			port = strings.TrimSpace(os.Getenv("STUDIO_GO_PORT"))
		}
		if port == "" {
			port = "8787"
		}
		basePath := strings.TrimRight(strings.TrimSpace(os.Getenv("STUDIO_BASE_PATH")), "/")
		if basePath == "/" {
			basePath = ""
		}
		targetURL = "http://" + net.JoinHostPort("127.0.0.1", port) + basePath + "/studio-api/health"
	}
	client := &http.Client{Timeout: 2 * time.Second}
	resp, err := client.Get(targetURL)
	if err != nil {
		return 1
	}
	_ = resp.Body.Close()
	if resp.StatusCode == http.StatusOK {
		return 0
	}
	return 1
}

func main() {
	versionFlag := flag.Bool("version", false, "Print studio-server version and exit")
	healthcheckFlag := flag.Bool("healthcheck", false, "Probe local /studio-api/health and exit")
	healthcheckURLFlag := flag.String("healthcheck-url", "", "Override healthcheck target URL")
	flag.Parse()
	if *versionFlag {
		fmt.Println(version)
		os.Exit(0)
	}
	if *healthcheckFlag {
		os.Exit(runHealthcheck(*healthcheckURLFlag))
	}

	hardenProcessUmask()

	runtimeMode := strings.ToLower(strings.TrimSpace(os.Getenv("STUDIO_RUNTIME_MODE")))
	if runtimeMode == "legacy-httpapi" {
		// Backward-compatible v1.x JSON store runtime boundary (deprecated, scheduled for v1.1.0 removal).
		runLegacyHTTPAPIServer()
		return
	}

	prodCfg := production.LoadConfig()
	if strings.TrimSpace(os.Getenv("STUDIO_VERSION")) == "" && strings.TrimSpace(os.Getenv("npm_package_version")) == "" && strings.TrimSpace(version) != "" {
		prodCfg.Version = version
	}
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
		IdleTimeout:       60 * time.Second,
		MaxHeaderBytes:    1 << 20,
	}

	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()
	shutdownDone := make(chan struct{})
	go func() {
		<-ctx.Done()
		prodSrv.BeginShutdown()
		shutdownCtx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
		defer cancel()
		_ = httpServer.Shutdown(shutdownCtx)
		close(shutdownDone)
	}()

	displayHost := prodCfg.Host
	if displayHost == "0.0.0.0" || displayHost == "::" || displayHost == "" {
		displayHost = "127.0.0.1"
	}
	listenURL := "http://" + net.JoinHostPort(displayHost, prodCfg.Port) + prodCfg.BasePath + "/"
	slog.Info("image-agent-studio go server listening",
		"url", listenURL,
		"address", addr,
		"dataDir", prodCfg.DataDir,
		"authMode", prodCfg.AuthMode,
		"version", prodCfg.Version,
	)
	if err := httpServer.ListenAndServe(); err != nil && err != http.ErrServerClosed {
		slog.Error("go server failed", "error", err)
		os.Exit(1)
	}
	if ctx.Err() != nil {
		<-shutdownDone
	}
}

func runLegacyHTTPAPIServer() {
	cfg := config.Load()
	studioStore := store.New(cfg.DataDir)
	server := httpapi.NewServer(cfg, studioStore)
	if err := server.StartupError(); err != nil {
		slog.Error("go legacy server initialization failed", "error", err)
		os.Exit(1)
	}

	httpServer := &http.Server{
		Addr:              cfg.Address(),
		Handler:           server,
		ReadHeaderTimeout: 10 * time.Second,
		IdleTimeout:       60 * time.Second,
		MaxHeaderBytes:    1 << 20,
	}

	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()
	shutdownDone := make(chan struct{})
	go func() {
		<-ctx.Done()
		shutdownCtx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
		defer cancel()
		_ = httpServer.Shutdown(shutdownCtx)
		close(shutdownDone)
	}()

	slog.Info("image-agent-studio go legacy server listening",
		"address", cfg.Address(),
		"dataDir", cfg.DataDir,
		"version", cfg.Version,
	)
	if err := httpServer.ListenAndServe(); err != nil && err != http.ErrServerClosed {
		slog.Error("go legacy server failed", "error", err)
		os.Exit(1)
	}
	if ctx.Err() != nil {
		<-shutdownDone
	}
}
