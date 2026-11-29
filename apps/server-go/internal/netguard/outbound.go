package netguard

import (
	"context"
	"errors"
	"net"
	"net/http"
	"net/netip"
	"net/url"
	"strings"
	"time"
)

var (
	ErrInvalidURL     = errors.New("INVALID_PROVIDER_URL")
	ErrPrivateNetwork = errors.New("PRIVATE_PROVIDER_URL")
)

var nonPublicPrefixes = []netip.Prefix{
	netip.MustParsePrefix("0.0.0.0/8"),
	netip.MustParsePrefix("100.64.0.0/10"),
	netip.MustParsePrefix("192.0.0.0/24"),
	netip.MustParsePrefix("192.0.2.0/24"),
	netip.MustParsePrefix("198.18.0.0/15"),
	netip.MustParsePrefix("198.51.100.0/24"),
	netip.MustParsePrefix("203.0.113.0/24"),
	netip.MustParsePrefix("240.0.0.0/4"),
	netip.MustParsePrefix("100::/64"),
	netip.MustParsePrefix("2001::/32"),
	netip.MustParsePrefix("2001:db8::/32"),
	netip.MustParsePrefix("2002::/16"),
	netip.MustParsePrefix("64:ff9b::/96"),
	netip.MustParsePrefix("64:ff9b:1::/48"),
	netip.MustParsePrefix("::ffff:0:0:0/96"),
}

// IsBlockedIP checks whether addr points to any loopback, private, link-local,
// CGNAT/carrier-grade, reserved, or non-global-unicast address (including IPv4-mapped IPv6).
func IsBlockedIP(addr netip.Addr) bool {
	if !addr.IsValid() {
		return true
	}
	addr = addr.Unmap()
	if !addr.IsGlobalUnicast() || addr.IsPrivate() || addr.IsLoopback() ||
		addr.IsLinkLocalUnicast() || addr.IsLinkLocalMulticast() ||
		addr.IsMulticast() || addr.IsUnspecified() {
		return true
	}
	for _, prefix := range nonPublicPrefixes {
		if prefix.Contains(addr) {
			return true
		}
	}
	return false
}

// IsBlockedNetIP adapts net.IP to IsBlockedIP.
func IsBlockedNetIP(ip net.IP) bool {
	addr, ok := netip.AddrFromSlice(ip)
	if !ok {
		return true
	}
	return IsBlockedIP(addr)
}

// IsPrivateHost checks literal IPs and local/internal hostnames.
func IsPrivateHost(hostname string) bool {
	h := strings.TrimSuffix(strings.Trim(strings.ToLower(strings.TrimSpace(hostname)), "[]"), ".")
	if h == "" {
		return true
	}
	if addr, err := netip.ParseAddr(h); err == nil {
		return IsBlockedIP(addr)
	}
	if !strings.Contains(h, ".") || h == "localhost" ||
		strings.HasSuffix(h, ".localhost") || strings.HasSuffix(h, ".local") ||
		strings.HasSuffix(h, ".internal") || strings.HasSuffix(h, ".home") ||
		strings.HasSuffix(h, ".lan") || h == "metadata.google.internal" {
		return true
	}
	return false
}

// ValidateOutboundURL ensures raw is a safe http(s) URL without userinfo or fragments,
// and blocks private/internal targets when allowPrivate is false.
func ValidateOutboundURL(raw string, allowPrivate, allowQuery bool) error {
	u, err := url.Parse(strings.TrimSpace(raw))
	if err != nil || (u.Scheme != "http" && u.Scheme != "https") || u.Host == "" || u.User != nil || u.Fragment != "" || (!allowQuery && u.RawQuery != "") {
		return ErrInvalidURL
	}
	if !allowPrivate && IsPrivateHost(u.Hostname()) {
		return ErrPrivateNetwork
	}
	return nil
}

// NewSafeHTTPClient builds an HTTP client that disables environment proxies,
// refuses redirects, and rejects private/internal DNS/IP targets unless allowPrivate is true.
func NewSafeHTTPClient(allowPrivate bool, timeout time.Duration) *http.Client {
	dialer := &net.Dialer{Timeout: 15 * time.Second, KeepAlive: 30 * time.Second}
	tr := &http.Transport{
		Proxy:               nil,
		TLSHandshakeTimeout: 15 * time.Second,
		IdleConnTimeout:     60 * time.Second,
		DialContext: func(ctx context.Context, network, addr string) (net.Conn, error) {
			if allowPrivate {
				return dialer.DialContext(ctx, network, addr)
			}
			host, port, err := net.SplitHostPort(addr)
			if err != nil {
				return nil, err
			}
			cleanHost := strings.TrimSuffix(strings.Trim(strings.ToLower(strings.TrimSpace(host)), "[]"), ".")
			if ip, err := netip.ParseAddr(cleanHost); err == nil {
				if IsBlockedIP(ip) {
					return nil, ErrPrivateNetwork
				}
				return dialer.DialContext(ctx, network, net.JoinHostPort(ip.Unmap().String(), port))
			}
			if IsPrivateHost(cleanHost) {
				return nil, ErrPrivateNetwork
			}
			ips, err := net.DefaultResolver.LookupNetIP(ctx, "ip", cleanHost)
			if err != nil || len(ips) == 0 {
				return nil, errors.New("DNS lookup failed")
			}
			for _, ip := range ips {
				if IsBlockedIP(ip) {
					return nil, ErrPrivateNetwork
				}
			}
			var lastErr error
			for _, ip := range ips {
				conn, dialErr := dialer.DialContext(ctx, network, net.JoinHostPort(ip.Unmap().String(), port))
				if dialErr == nil {
					return conn, nil
				}
				lastErr = dialErr
			}
			return nil, lastErr
		},
	}
	if timeout <= 0 {
		timeout = 30 * time.Second
	}
	return &http.Client{
		Timeout:   timeout,
		Transport: tr,
		CheckRedirect: func(*http.Request, []*http.Request) error {
			return http.ErrUseLastResponse
		},
	}
}
