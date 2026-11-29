//go:build !windows

package main

func acquireSingleInstance(dataDir string) (release func(), alreadyRunning bool) {
	_ = dataDir
	return func() {}, false
}
