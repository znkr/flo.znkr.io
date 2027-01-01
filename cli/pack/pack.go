// Package pack implements `site pack`.
package pack

import (
	"context"
	"fmt"
	"os"

	"flo.znkr.io/internal/command"
	"flo.znkr.io/internal/load"
	sitepack "flo.znkr.io/internal/pack"
)

// Command returns the `pack` command.
func Command() command.Command {
	return command.Command{
		Name:       "pack",
		Synopsis:   "<file>",
		Short:      "Pack the site into a tar archive.",
		AcceptArgs: true,
		Run:        run,
	}
}

func run(ctx context.Context, _ *command.Env, args []string) error {
	if len(args) != 1 {
		return command.Usagef("usage: site pack <file>")
	}
	dir, err := os.Getwd()
	if err != nil {
		return fmt.Errorf("determining workdir: %v", err)
	}
	c, s, err := load.Dir(ctx, dir)
	if err != nil {
		return fmt.Errorf("loading site: %v", err)
	}
	return sitepack.Pack(ctx, args[0], c, s)
}
