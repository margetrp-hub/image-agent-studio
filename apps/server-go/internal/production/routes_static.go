package production

import (
	"bytes"
	"io"
	"io/fs"
	"mime"
	"net"
	"net/http"
	"net/url"
	"os"
	"path"
	"path/filepath"
	"strings"
)

func (s *Server) serveStatic(w http.ResponseWriter, r *http.Request) bool {
	if r.Method != http.MethodGet && r.Method != http.MethodHead {
		return false
	}
	var fsys fs.FS
	if s.cfg.StaticFS != nil {
		fsys = s.cfg.StaticFS
	} else if s.cfg.StaticDir != "" {
		fsys = os.DirFS(s.cfg.StaticDir)
	} else {
		return false
	}

	reqPath := r.URL.Path
	if s.cfg.BasePath != "" {
		if reqPath == s.cfg.BasePath {
			http.Redirect(w, r, s.cfg.BasePath+"/", http.StatusFound)
			return true
		}
		if reqPath == "/" {
			http.Redirect(w, r, s.cfg.BasePath+"/", http.StatusFound)
			return true
		}
		reqPath = strings.TrimPrefix(reqPath, s.cfg.BasePath)
	} else if reqPath == "/studio" {
		http.Redirect(w, r, "/studio/", http.StatusFound)
		return true
	}

	p := strings.TrimPrefix(reqPath, "/")
	p = strings.TrimPrefix(p, "studio/")
	if p == "" || p == "studio" {
		p = "studio.html"
	}
	clean := path.Clean(p)
	if strings.HasPrefix(clean, "..") || strings.HasPrefix(clean, "images/") || clean == "images" {
		return false
	}
	if s.cfg.AuthMode != "standalone" && (clean == "admin.html" || clean == "admin") {
		return false
	}
	if s.cfg.AuthMode == "standalone" && clean == "admin" {
		http.Redirect(w, r, s.cfg.BasePath+"admin.html", http.StatusMovedPermanently)
		return true
	}
	if s.cfg.StaticFS == nil && s.cfg.StaticDir != "" {
		evalRoot, rootErr := filepath.EvalSymlinks(s.cfg.StaticDir)
		targetPath := filepath.Join(s.cfg.StaticDir, filepath.FromSlash(clean))
		if evalTarget, tErr := filepath.EvalSymlinks(targetPath); tErr == nil && rootErr == nil {
			rel, relErr := filepath.Rel(evalRoot, evalTarget)
			if relErr != nil || strings.HasPrefix(rel, "..") || filepath.IsAbs(rel) {
				return false
			}
		}
	}
	f, err := fsys.Open(clean)
	if err != nil && clean == "studio.html" {
		clean = "index.html"
		f, err = fsys.Open(clean)
	}
	if err != nil {
		return false
	}
	defer f.Close()
	stat, err := f.Stat()
	if err != nil || stat.IsDir() {
		return false
	}
	ext := strings.ToLower(filepath.Ext(clean))
	if ct := mime.TypeByExtension(ext); ct != "" {
		w.Header().Set("Content-Type", ct)
	}
	if strings.HasPrefix(clean, "studio-assets/") || strings.HasPrefix(clean, "assets/") {
		w.Header().Set("Cache-Control", "public, max-age=31536000, immutable")
	} else if ext == ".html" {
		w.Header().Set("Cache-Control", "no-cache")
		w.Header().Set("Content-Security-Policy", "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob: https:; media-src 'self' data: blob: https:; connect-src 'self' https:; font-src 'self' data:; object-src 'none'; base-uri 'self'; frame-ancestors 'none'; form-action 'self'")
		authModeMeta := ""
		switch s.cfg.AuthMode {
		case "local", "gateway", "standalone":
			authModeMeta = s.cfg.AuthMode
		}
		if authModeMeta != "" && (clean == "studio.html" || clean == "index.html" || clean == "login.html" || clean == "admin.html") {
			if raw, readErr := io.ReadAll(io.LimitReader(f, 4<<20)); readErr == nil {
				metaTag := []byte(`<head><meta name="studio-auth-mode" content="` + authModeMeta + `">`)
				injected := bytes.Replace(raw, []byte("<head>"), metaTag, 1)
				http.ServeContent(w, r, clean, stat.ModTime(), bytes.NewReader(injected))
				return true
			}
		}
	}
	if rs, ok := f.(io.ReadSeeker); ok {
		http.ServeContent(w, r, clean, stat.ModTime(), rs)
		return true
	}
	_, _ = io.Copy(w, f)
	return true
}

func (s *Server) requestRemoteIP(r *http.Request) net.IP {
	host, _, err := net.SplitHostPort(r.RemoteAddr)
	if err != nil || host == "" {
		host = strings.TrimSpace(r.RemoteAddr)
	}
	return net.ParseIP(host)
}

func (s *Server) applyCORS(w http.ResponseWriter, r *http.Request) bool {
	origin := strings.TrimRight(strings.TrimSpace(r.Header.Get("Origin")), "/")
	if origin == "" {
		return true
	}
	allowed := false
	for _, candidate := range s.cfg.AllowedOrigins {
		if candidate == origin {
			allowed = true
			break
		}
	}
	if !allowed {
		if u, err := url.Parse(origin); err == nil {
			reqScheme := "http"
			if r.TLS != nil {
				reqScheme = "https"
			} else if remoteIP := s.requestRemoteIP(r); remoteIP != nil && s.isTrustedProxy(remoteIP) && strings.EqualFold(r.Header.Get("X-Forwarded-Proto"), "https") {
				reqScheme = "https"
			}
			hostOnly := strings.ToLower(u.Hostname())
			isLoopbackOrigin := hostOnly == "127.0.0.1" || hostOnly == "localhost" || hostOnly == "::1"
			if r.Host != "" && strings.EqualFold(u.Scheme, reqScheme) && strings.EqualFold(u.Host, r.Host) {
				// Guard against DNS Rebinding when AuthMode == "local" with explicit non-loopback domains.
				if s.cfg.AuthMode != "local" || len(s.cfg.AllowedOrigins) == 0 || isLoopbackOrigin {
					allowed = true
				}
			}
		}
	}
	if !allowed {
		return false
	}
	w.Header().Set("Access-Control-Allow-Origin", origin)
	w.Header().Set("Vary", "Origin")
	w.Header().Set("Access-Control-Allow-Methods", "GET, POST, DELETE, OPTIONS")
	w.Header().Set("Access-Control-Allow-Headers", "Authorization, Content-Type, New-Api-User, X-Client-Request-ID, X-Studio-Bootstrap-Token, X-Studio-Guest-Id")
	return true
}

func (s *Server) isTrustedProxy(ip net.IP) bool {
	if ip == nil || len(s.cfg.TrustedProxies) == 0 {
		return false
	}
	for _, network := range s.cfg.TrustedProxies {
		if network.Contains(ip) {
			return true
		}
	}
	return false
}

func (s *Server) clientIP(r *http.Request) string {
	host, _, err := net.SplitHostPort(r.RemoteAddr)
	if err != nil || host == "" {
		host = strings.TrimSpace(r.RemoteAddr)
	}
	remoteIP := net.ParseIP(host)
	if remoteIP != nil && s.isTrustedProxy(remoteIP) {
		if xff := r.Header.Get("X-Forwarded-For"); xff != "" {
			parts := strings.Split(xff, ",")
			for i := len(parts) - 1; i >= 0; i-- {
				cand := strings.TrimSpace(parts[i])
				if cand == "" {
					continue
				}
				parsed := net.ParseIP(cand)
				if parsed == nil {
					break
				}
				if !s.isTrustedProxy(parsed) {
					return parsed.String()
				}
			}
		}
		if xri := strings.TrimSpace(r.Header.Get("X-Real-IP")); xri != "" {
			if parsed := net.ParseIP(xri); parsed != nil {
				return parsed.String()
			}
		}
	}
	return firstNonEmpty(host, "unknown")
}
