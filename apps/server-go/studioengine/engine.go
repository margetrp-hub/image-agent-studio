// Package studioengine exports the production Studio server runtime for sibling modules
// such as apps/desktop-go without exposing internal implementation details.
package studioengine

import (
	"github.com/margetrp-hub/image-agent-studio/apps/server-go/internal/production"
)

type Config = production.Config
type Server = production.Server

func LoadConfig() Config {
	return production.LoadConfig()
}

func NewServer(cfg Config) *Server {
	return production.NewServer(cfg)
}
