//go:build !windows

package main

import "syscall"

func hardenProcessUmask() {
	syscall.Umask(0o077)
}
