module github.com/margetrp-hub/image-agent-studio/apps/desktop-go

go 1.26.0

replace github.com/margetrp-hub/image-agent-studio/apps/server-go => ../server-go

require (
	github.com/jchv/go-webview2 v0.0.0-20260205173254-56598839c808
	github.com/margetrp-hub/image-agent-studio/apps/server-go v0.0.0-00010101000000-000000000000
)

require (
	github.com/dustin/go-humanize v1.1.0 // indirect
	github.com/google/uuid v1.6.0 // indirect
	github.com/jchv/go-winloader v0.0.0-20250406163304-c1995be93bd1 // indirect
	github.com/mattn/go-isatty v0.0.24 // indirect
	github.com/ncruces/go-strftime v1.1.0 // indirect
	github.com/remyoudompheng/bigfft v0.0.0-20230129092748-24d4a6f8daec // indirect
	golang.org/x/sys v0.49.0 // indirect
	modernc.org/libc v1.80.1 // indirect
	modernc.org/mathutil v1.7.1 // indirect
	modernc.org/memory v1.12.1 // indirect
	modernc.org/sqlite v1.63.0 // indirect
)
