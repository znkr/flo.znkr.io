package command

import (
	"io"
	"os"
)

// Env is the ambient environment of one invocation. Tests construct one
// directly with buffers; main builds it with NewEnv.
type Env struct {
	Stdout io.Writer
	Stderr io.Writer

	// Getenv returns the value of an environment variable, or "" if it is unset.
	Getenv func(key string) string
}

// Get returns the value of the environment variable key, or "" if e or
// e.Getenv is nil.
func (e *Env) Get(key string) string {
	if e == nil || e.Getenv == nil {
		return ""
	}
	return e.Getenv(key)
}

// NewEnv returns the Env for a real invocation.
func NewEnv() *Env {
	return &Env{
		Stdout: os.Stdout,
		Stderr: os.Stderr,
		Getenv: os.Getenv,
	}
}
