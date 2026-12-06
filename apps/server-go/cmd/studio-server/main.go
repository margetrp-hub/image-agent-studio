// Author: ohlao
package main

import (
	"context"
	"encoding/json"
	"errors"
	"flag"
	"fmt"
	"io"
	"log/slog"
	"net"
	"net/http"
	"os"
	"os/signal"
	"runtime"
	"strings"
	"syscall"
	"time"

	"github.com/margetrp-hub/image-agent-studio/apps/server-go/internal/config"
	"github.com/margetrp-hub/image-agent-studio/apps/server-go/internal/httpapi"
	"github.com/margetrp-hub/image-agent-studio/apps/server-go/internal/netguard"
	"github.com/margetrp-hub/image-agent-studio/apps/server-go/internal/production"
	"github.com/margetrp-hub/image-agent-studio/apps/server-go/internal/sqliteauth"
	"github.com/margetrp-hub/image-agent-studio/apps/server-go/internal/store"
)

var version = "1.0.38"

const studioAuthor = "ohlao"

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

func readAdminPasswordInput(passwordFile string) (string, error) {
	if trimmed := strings.TrimSpace(passwordFile); trimmed != "" {
		info, err := os.Stat(trimmed)
		if err != nil {
			return "", err
		}
		if !info.Mode().IsRegular() {
			return "", errors.New("admin password file must be a regular file")
		}
		if runtime.GOOS != "windows" && (info.Mode().Perm()&0o077) != 0 {
			return "", errors.New("admin password file must not be accessible by group or other users (chmod 600)")
		}
		raw, err := os.ReadFile(trimmed)
		if err != nil {
			return "", err
		}
		return strings.TrimRight(string(raw), "\r\n"), nil
	}
	if info, err := os.Stdin.Stat(); err == nil && (info.Mode()&os.ModeCharDevice) != 0 {
		return "", errors.New("provide -admin-password-file PATH or pipe the password via stdin")
	}
	raw, err := io.ReadAll(io.LimitReader(os.Stdin, 16*1024+1))
	if err != nil {
		return "", err
	}
	if len(raw) > 16*1024 {
		return "", errors.New("password input is too large")
	}
	return strings.TrimRight(string(raw), "\r\n"), nil
}

func runCreateAdminCLI(email, username, passwordFile string) error {
	if strings.TrimSpace(email) == "" || strings.TrimSpace(username) == "" {
		return errors.New("both -admin-email and -admin-username are required")
	}
	password, err := readAdminPasswordInput(passwordFile)
	if err != nil {
		return err
	}
	prodCfg := production.LoadConfig()
	if err := os.MkdirAll(prodCfg.DataDir, 0o700); err != nil {
		return err
	}
	_ = os.Chmod(prodCfg.DataDir, 0o700)
	authStore, err := sqliteauth.Open(sqliteauth.StoreOptions{
		DatabasePath:          prodCfg.AuthDatabasePath,
		SessionTTL:            prodCfg.AuthSessionTTL,
		PasswordIterations:    prodCfg.AuthPasswordIterations,
		MinimumPasswordLength: prodCfg.AuthPasswordMinLength,
		LoginMaxFailures:      prodCfg.AuthLoginMaxFailures,
		LoginFailureWindow:    prodCfg.AuthLoginFailureWindow,
		MasterKey:             prodCfg.MasterKey,
		AllowPrivateURLs:      prodCfg.AllowPrivateProviderURLs,
		BillingDefaults:       sqliteauth.BillingSettings{CreditsEnabled: prodCfg.CreditsEnabled},
		HTTPClient:            netguard.NewSafeHTTPClient(prodCfg.AllowPrivateProviderURLs, 30*time.Second),
	})
	if err != nil {
		return err
	}
	defer func() { _ = authStore.Close() }()
	user, err := authStore.CreateUser(email, username, password, "admin")
	if err != nil {
		return err
	}
	authStore.SecureDatabaseFiles()
	out, err := json.MarshalIndent(map[string]any{
		"ok":           true,
		"databasePath": prodCfg.AuthDatabasePath,
		"user":         user,
	}, "", "  ")
	if err != nil {
		return err
	}
	fmt.Println(string(out))
	return nil
}

func main() {
	versionFlag := flag.Bool("version", false, "Print studio-server version and exit")
	healthcheckFlag := flag.Bool("healthcheck", false, "Probe local /studio-api/health and exit")
	healthcheckURLFlag := flag.String("healthcheck-url", "", "Override healthcheck target URL")
	createAdminFlag := flag.Bool("create-admin", false, "Create a standalone administrator user and exit")
	adminEmailFlag := flag.String("admin-email", "", "Administrator email for -create-admin")
	adminUsernameFlag := flag.String("admin-username", "", "Administrator username for -create-admin")
	adminPasswordFileFlag := flag.String("admin-password-file", "", "Optional password file for -create-admin (defaults to stdin)")
	flag.Parse()
	if *versionFlag {
		fmt.Println(version)
		os.Exit(0)
	}
	if *healthcheckFlag {
		os.Exit(runHealthcheck(*healthcheckURLFlag))
	}
	if *createAdminFlag {
		if err := runCreateAdminCLI(*adminEmailFlag, *adminUsernameFlag, *adminPasswordFileFlag); err != nil {
			slog.Error("create-admin failed", "error", err)
			os.Exit(1)
		}
		os.Exit(0)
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
	prodSrv, httpServer, err := buildProductionServer(prodCfg)
	if err != nil {
		slog.Error("go production server initialization failed", "error", err)
		os.Exit(1)
	}
	defer func() { _ = prodSrv.Close() }()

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
		"address", httpServer.Addr,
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

func buildProductionServer(prodCfg production.Config) (*production.Server, *http.Server, error) {
	prodSrv := production.NewServer(prodCfg)
	if err := prodSrv.StartupError(); err != nil {
		_ = prodSrv.Close()
		return nil, nil, err
	}
	httpServer := &http.Server{
		Addr:              net.JoinHostPort(prodCfg.Host, prodCfg.Port),
		Handler:           prodSrv,
		ReadHeaderTimeout: 10 * time.Second,
		IdleTimeout:       60 * time.Second,
		MaxHeaderBytes:    1 << 20,
	}
	return prodSrv, httpServer, nil
}

func buildLegacyHTTPAPIServer(cfg config.Config) (*httpapi.Server, *http.Server, error) {
	studioStore := store.New(cfg.DataDir)
	server := httpapi.NewServer(cfg, studioStore)
	if err := server.StartupError(); err != nil {
		return nil, nil, err
	}
	httpServer := &http.Server{
		Addr:              cfg.Address(),
		Handler:           server,
		ReadHeaderTimeout: 10 * time.Second,
		IdleTimeout:       60 * time.Second,
		MaxHeaderBytes:    1 << 20,
	}
	return server, httpServer, nil
}

func runLegacyHTTPAPIServer() {
	cfg := config.Load()
	_, httpServer, err := buildLegacyHTTPAPIServer(cfg)
	if err != nil {
		slog.Error("go legacy server initialization failed", "error", err)
		os.Exit(1)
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
