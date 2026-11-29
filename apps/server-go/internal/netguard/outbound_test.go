package netguard

import (
	"net/http"
	"net/http/httptest"
	"net/netip"
	"testing"
	"time"
)

func TestIsBlockedIP(t *testing.T) {
	blocked := []string{
		"127.0.0.1",
		"::1",
		"::ffff:127.0.0.1",
		"::ffff:169.254.169.254",
		"::ffff:10.0.0.1",
		"169.254.169.254",
		"100.100.100.200",
		"100.64.0.1",
		"0.0.0.0",
		"0.0.0.1",
		"192.0.0.1",
		"198.18.0.1",
		"240.0.0.1",
		"192.168.1.1",
		"172.16.0.1",
		"10.0.0.1",
		"fc00::1",
		"fe80::1",
		"64:ff9b::169.254.169.254",
		"64:ff9b:1::10.0.0.1",
		"::ffff:0:127.0.0.1",
		"2002:7f00:0001::",
		"2001::1",
	}
	for _, raw := range blocked {
		addr, err := netip.ParseAddr(raw)
		if err != nil {
			t.Fatalf("parse %s: %v", raw, err)
		}
		if !IsBlockedIP(addr) {
			t.Fatalf("expected %s to be blocked", raw)
		}
	}

	allowed := []string{"1.1.1.1", "8.8.8.8", "2606:4700:4700::1111"}
	for _, raw := range allowed {
		addr, err := netip.ParseAddr(raw)
		if err != nil {
			t.Fatalf("parse %s: %v", raw, err)
		}
		if IsBlockedIP(addr) {
			t.Fatalf("expected public IP %s to be allowed", raw)
		}
	}
}

func TestValidateOutboundURL(t *testing.T) {
	invalid := []string{
		"",
		"ftp://example.com",
		"http://user:pass@example.com/v1",
		"https://example.com/v1#frag",
		"http://127.0.0.1:8080/v1",
		"http://[::ffff:127.0.0.1]:8080/v1",
		"http://[::ffff:169.254.169.254]/latest/meta-data",
		"http://100.100.100.200/latest/meta-data",
		"http://localhost:8787/v1",
		"http://metadata.google.internal/",
	}
	for _, raw := range invalid {
		if err := ValidateOutboundURL(raw, false, false); err == nil {
			t.Fatalf("expected %q to fail validation", raw)
		}
	}

	if err := ValidateOutboundURL("https://api.openai.com/v1", false, false); err != nil {
		t.Fatalf("expected valid public URL to pass, got %v", err)
	}
	if err := ValidateOutboundURL("http://127.0.0.1:8080/v1", true, false); err != nil {
		t.Fatalf("expected private URL with allowPrivate=true to pass, got %v", err)
	}
}

func TestNewSafeHTTPClientBlocksLoopbackByDefault(t *testing.T) {
	ts := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.WriteHeader(http.StatusOK)
	}))
	defer ts.Close()

	client := NewSafeHTTPClient(false, 2*time.Second)
	if _, err := client.Get(ts.URL); err == nil {
		t.Fatal("expected NewSafeHTTPClient(false) to block loopback server")
	}

	allowClient := NewSafeHTTPClient(true, 2*time.Second)
	resp, err := allowClient.Get(ts.URL)
	if err != nil {
		t.Fatalf("expected allowPrivate=true to reach loopback server, got %v", err)
	}
	_ = resp.Body.Close()
}
