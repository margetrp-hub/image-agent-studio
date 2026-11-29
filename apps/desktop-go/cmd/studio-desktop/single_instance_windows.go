//go:build windows

package main

import (
	"crypto/sha256"
	"encoding/hex"
	"path/filepath"
	"strings"
	"syscall"
	"unsafe"
)

var (
	kernel32               = syscall.NewLazyDLL("kernel32.dll")
	user32Desktop          = syscall.NewLazyDLL("user32.dll")
	procCreateMutexW       = kernel32.NewProc("CreateMutexW")
	procCloseHandle        = kernel32.NewProc("CloseHandle")
	procFindWindowW        = user32Desktop.NewProc("FindWindowW")
	procShowWindow         = user32Desktop.NewProc("ShowWindow")
	procSetForegroundWin   = user32Desktop.NewProc("SetForegroundWindow")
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
		return func() {}, false
	}
	if callErr == errAlreadyExists {
		_, _, _ = procCloseHandle.Call(handle)
		focusExistingWindow("Image Agent Studio")
		return func() {}, true
	}
	return func() {
		_, _, _ = procCloseHandle.Call(handle)
	}, false
}

func focusExistingWindow(title string) {
	titlePtr, err := syscall.UTF16PtrFromString(title)
	if err != nil {
		return
	}
	hwnd, _, _ := procFindWindowW.Call(0, uintptr(unsafe.Pointer(titlePtr)))
	if hwnd != 0 {
		const swRestore = 9
		_, _, _ = procShowWindow.Call(hwnd, swRestore)
		_, _, _ = procSetForegroundWin.Call(hwnd)
	}
}
