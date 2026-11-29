//go:build windows

package main

import (
	"crypto/sha256"
	"encoding/hex"
	"fmt"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"syscall"
	"unsafe"
)

var (
	kernel32                 = syscall.NewLazyDLL("kernel32.dll")
	user32Desktop            = syscall.NewLazyDLL("user32.dll")
	procCreateMutexW         = kernel32.NewProc("CreateMutexW")
	procCloseHandle          = kernel32.NewProc("CloseHandle")
	procEnumWindows          = user32Desktop.NewProc("EnumWindows")
	procGetWindowThreadPID   = user32Desktop.NewProc("GetWindowThreadProcessId")
	procIsWindowVisible      = user32Desktop.NewProc("IsWindowVisible")
	procGetWindowTextW       = user32Desktop.NewProc("GetWindowTextW")
	procFindWindowW          = user32Desktop.NewProc("FindWindowW")
	procShowWindow           = user32Desktop.NewProc("ShowWindow")
	procSetForegroundWin     = user32Desktop.NewProc("SetForegroundWindow")
)

const errAlreadyExists = syscall.Errno(183)

func acquireSingleInstance(dataDir string) (release func(), alreadyRunning bool) {
	norm := strings.ToLower(strings.TrimSpace(dataDir))
	if abs, err := filepath.Abs(norm); err == nil {
		norm = strings.ToLower(abs)
	}
	sum := sha256.Sum256([]byte(norm))
	mutexName := "Local\\ImageAgentStudio_" + hex.EncodeToString(sum[:8])
	ptr, err := syscall.UTF16PtrFromString(mutexName)
	if err != nil {
		return func() {}, false
	}
	handle, _, callErr := procCreateMutexW.Call(0, 0, uintptr(unsafe.Pointer(ptr)))
	if handle == 0 {
		fmt.Fprintf(os.Stderr, "[desktop-go] CreateMutexW failed: %v\n", callErr)
		return func() {}, false
	}
	pidPath := ""
	if strings.TrimSpace(dataDir) != "" {
		pidPath = filepath.Join(dataDir, ".desktop-instance.pid")
	}
	if callErr == errAlreadyExists {
		_, _, _ = procCloseHandle.Call(handle)
		if !focusWindowByPIDFile(pidPath) {
			focusExistingWindow("Image Agent Studio")
		}
		return func() {}, true
	}
	if pidPath != "" {
		if mkErr := os.MkdirAll(dataDir, 0o700); mkErr != nil {
			fmt.Fprintf(os.Stderr, "[studio-desktop] warning: create dataDir failed: %v\n", mkErr)
		} else if wErr := os.WriteFile(pidPath, []byte(strconv.Itoa(os.Getpid())), 0o600); wErr != nil {
			fmt.Fprintf(os.Stderr, "[studio-desktop] warning: write pid file failed: %v\n", wErr)
		}
	}
	return func() {
		if pidPath != "" {
			_ = os.Remove(pidPath)
		}
		_, _, _ = procCloseHandle.Call(handle)
	}, false
}

func focusWindowByPIDFile(pidPath string) bool {
	if pidPath == "" {
		return false
	}
	raw, err := os.ReadFile(pidPath)
	if err != nil {
		return false
	}
	parsed, err := strconv.ParseUint(strings.TrimSpace(string(raw)), 10, 32)
	if err != nil || parsed == 0 {
		return false
	}
	targetPID := uint32(parsed)
	var foundHWND uintptr
	cb := syscall.NewCallback(func(hwnd uintptr, _ uintptr) uintptr {
		vis, _, _ := procIsWindowVisible.Call(hwnd)
		if vis == 0 {
			return 1
		}
		var winPID uint32
		_, _, _ = procGetWindowThreadPID.Call(hwnd, uintptr(unsafe.Pointer(&winPID)))
		if winPID == targetPID {
			var titleBuf [256]uint16
			n, _, _ := procGetWindowTextW.Call(hwnd, uintptr(unsafe.Pointer(&titleBuf[0])), uintptr(len(titleBuf)))
			title := syscall.UTF16ToString(titleBuf[:n])
			if strings.Contains(strings.ToLower(title), "image agent studio") {
				foundHWND = hwnd
				return 0
			}
		}
		return 1
	})
	_, _, _ = procEnumWindows.Call(cb, 0)
	if foundHWND == 0 {
		return false
	}
	activateHWND(foundHWND)
	return true
}

func activateHWND(hwnd uintptr) {
	if hwnd == 0 {
		return
	}
	const swRestore = 9
	_, _, _ = procShowWindow.Call(hwnd, swRestore)
	_, _, _ = procSetForegroundWin.Call(hwnd)
}

func focusExistingWindow(title string) {
	titlePtr, err := syscall.UTF16PtrFromString(title)
	if err != nil {
		return
	}
	hwnd, _, _ := procFindWindowW.Call(0, uintptr(unsafe.Pointer(titlePtr)))
	activateHWND(hwnd)
}
