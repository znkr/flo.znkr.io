// Command site builds and serves flo.znkr.io.
package main

import (
	"context"
	"errors"
	"fmt"
	"io"
	"log/slog"
	"os"
	"os/signal"
	"syscall"

	"flo.znkr.io/cli/pack"
	"flo.znkr.io/cli/serve"
	"flo.znkr.io/internal/command"
	"flo.znkr.io/internal/logs"
)

func buildRoot() command.Command {
	var r command.Command
	r = command.Command{
		Name:     "site",
		Synopsis: "<command> [args]",
		Short:    "static site generator for flo.znkr.io",
		Children: []command.Command{
			serve.Command(),
			pack.Command(),
			command.HelpCommand(func() command.Command { return r }),
		},
	}
	return r
}

var root = buildRoot()

func main() {
	// The default logger also takes what the log package writes, net/http's
	// messages included.
	slog.SetDefault(slog.New(logs.NewHandler(os.Stderr, slog.LevelInfo, logs.Color(os.Stderr))))

	ctx, stop := signal.NotifyContext(context.Background(), syscall.SIGINT, syscall.SIGTERM)
	code := run(ctx, command.NewEnv(), os.Args[1:])
	stop()
	os.Exit(code)
}

func run(ctx context.Context, e *command.Env, args []string) int {
	if len(args) == 0 {
		_, _ = io.WriteString(e.Stdout, command.Usage(root))
		return 0
	}
	if err := root.Execute(ctx, e, args); err != nil {
		if errors.Is(err, context.Canceled) && ctx.Err() != nil {
			fmt.Fprintln(e.Stderr, "site: interrupted")
			return 130
		}
		fmt.Fprintln(e.Stderr, "site:", err)
		if _, ok := errors.AsType[*command.UsageError](err); ok {
			return 2
		}
		return 1
	}
	return 0
}
