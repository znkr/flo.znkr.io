// Package serve implements `site serve`.
package serve

import (
	"context"
	"errors"
	"fmt"
	"io/fs"
	"log/slog"
	"os"
	"os/exec"
	"path/filepath"
	"slices"
	"strings"
	"syscall"
	"time"

	"flo.znkr.io/internal/build"
	"flo.znkr.io/internal/command"
	"flo.znkr.io/internal/load"
	"flo.znkr.io/internal/plan"
	"flo.znkr.io/internal/server"
	"flo.znkr.io/internal/site"
	"flo.znkr.io/internal/source"
	"github.com/fsnotify/fsnotify"
)

var draftsFlag = command.BoolFlag("drafts", false, "list drafts on the index and in the feed")

// Command returns the `serve` command.
func Command() command.Command {
	return command.Command{
		Name:  "serve",
		Short: "Serve the site and rebuild on file changes.",
		Flags: []command.Flag{draftsFlag},
		Run:   run,
	}
}

func run(ctx context.Context, _ *command.Env, _ []string) error {
	dir, err := os.Getwd()
	if err != nil {
		return fmt.Errorf("determining workdir: %v", err)
	}
	opts := plan.Options{
		Unminified: true,
		Drafts:     command.GetFlag(ctx, draftsFlag),
	}

	// One cache for the life of the process. A build declares what the site
	// is made of and computes none of it; a page is rendered when it is
	// first requested, and held until something it depends on changes.
	cache := build.NewCache(load.CacheSize)

	start := time.Now()
	s, report, loadErr := load.Reload(ctx, cache, dir, opts)
	if loadErr != nil {
		// An empty site is served, so that the browser shows the failure
		// and the next change to the files is picked up.
		slog.Error("failed to load site", "err", loadErr)
		s, _ = site.New(nil)
	} else {
		slog.Info("site loaded", "took", time.Since(start))
	}
	cache.Stats()

	// Start serving.
	const addr = "localhost:8080"
	srv, err := server.Run(addr, cache, s, report)
	if err != nil {
		return err
	}
	defer srv.Close()
	if loadErr != nil {
		srv.ReportFailure(loadErr)
	}
	slog.Info("serving, press Ctrl-C to shut down", "url", "http://"+addr)

	// Setup file watcher to trigger reloading of the site should anything change on disk.
	watcher, err := fsnotify.NewWatcher()
	if err != nil {
		return fmt.Errorf("starting watcher: %v", err)
	}
	defer watcher.Close()
	// The generator's own source is watched too: a change to it rebuilds
	// the generator and restarts serve with it.
	if err := watcher.Add(dir); err != nil {
		return fmt.Errorf("starting watch: %v", err)
	}
	watchDirs := append(slices.Clone(source.Dirs), "cli", "internal")
	for _, subdir := range watchDirs {
		if err := watchDir(watcher, filepath.Join(dir, subdir)); err != nil && !errors.Is(err, fs.ErrNotExist) {
			return fmt.Errorf("starting watch: %v", err)
		}
	}

	// A single save usually produces several events. Rebuilding once per
	// event would be wasteful and, worse, would refresh the browser
	// several times, so events are coalesced.
	const debounceDelay = 30 * time.Millisecond
	var debounce, restart <-chan time.Time

	for {
		select {
		case event := <-watcher.Events:
			// Absolutely no need to react to chmod.
			if event.Has(fsnotify.Chmod) {
				continue
			}

			rel, err := filepath.Rel(dir, event.Name)
			if err != nil {
				continue
			}
			rel = filepath.ToSlash(rel)

			// Update watch list should new directories be added.
			if stat, err := os.Stat(event.Name); err == nil && event.Has(fsnotify.Create) && stat.IsDir() {
				if inAnyDir(rel, watchDirs) {
					if err := watchDir(watcher, event.Name); err != nil {
						return fmt.Errorf("adding watch: %v", err)
					}
					slog.Info("watching directory", "dir", rel)
				}
			}

			switch {
			case inAnyDir(rel, source.Dirs):
				debounce = time.After(debounceDelay)
			case isGeneratorSource(rel):
				restart = time.After(debounceDelay)
			}

		case <-restart:
			restart = nil

			start := time.Now()
			bin, err := buildGenerator(ctx, dir)
			if err != nil {
				// The running generator keeps serving, and the next change
				// to its source tries again.
				// The error holds the compiler's output. A message is
				// printed line by line, an attribute quoted.
				slog.Error(err.Error())
				srv.ReportFailure(err)
				continue
			}
			slog.Info("generator rebuilt, restarting", "took", time.Since(start))
			// Exec does not return on success, so nothing deferred runs. The
			// server is closed here, so that the new process can listen on
			// the same address and every browser reconnects to it.
			srv.Close()
			watcher.Close()
			if err := syscall.Exec(bin, os.Args, os.Environ()); err != nil {
				return fmt.Errorf("restarting: %v", err)
			}

		case <-debounce:
			debounce = nil

			start := time.Now()
			// Discard what serving the pages did since the last reload, so
			// that the counts below cover only this one.
			cache.Stats()
			s, report, err := load.Reload(ctx, cache, dir, opts)
			if err != nil {
				slog.Error("failed to reload site", "err", err)
				srv.ReportFailure(err)
				continue
			}
			st := cache.Stats()
			srv.ReplaceSite(s, report)
			slog.Info("site reloaded", "took", time.Since(start),
				"recompiled", st.Kinds["doc"].Misses, "reused", fmt.Sprintf("%d/%d", st.Hits, st.Hits+st.Misses))

		case err := <-srv.Error():
			return fmt.Errorf("serving: %v", err)

		case err := <-watcher.Errors:
			return fmt.Errorf("watching: %v", err)

		case <-ctx.Done():
			fmt.Print("\r") // remove Ctrl-C output characters
			slog.Info("shutting down")
			return nil
		}
	}
}

// inAnyDir reports whether the slash-separated path rel is one of dirs or lies
// beneath one of them.
func inAnyDir(rel string, dirs []string) bool {
	head, _, _ := strings.Cut(rel, "/")
	return slices.Contains(dirs, head)
}

// isGeneratorSource reports whether the slash-separated path rel, relative to
// the repository root, is part of the generator binary.
func isGeneratorSource(rel string) bool {
	if filepath.Ext(rel) != ".go" || strings.HasSuffix(rel, "_test.go") {
		return false
	}
	if slices.Contains(strings.Split(rel, "/"), "testdata") {
		return false
	}
	if !strings.Contains(rel, "/") {
		return true
	}
	return inAnyDir(rel, []string{"cli", "internal"})
}

// buildGenerator builds the generator from its source in dir and returns the
// path of the binary. The error of a failed build holds the compiler's output.
func buildGenerator(ctx context.Context, dir string) (string, error) {
	cache, err := os.UserCacheDir()
	if err != nil {
		return "", err
	}
	bin := filepath.Join(cache, "flo.znkr.io", "serve")
	if err := os.MkdirAll(filepath.Dir(bin), 0755); err != nil {
		return "", err
	}
	// The binary is built under another name and renamed into place, because
	// the running process can have been started from bin, and macOS kills a
	// process whose binary is written to.
	tmp := bin + ".new"
	cmd := exec.CommandContext(ctx, "go", "build", "-o", tmp, ".")
	cmd.Dir = dir
	if out, err := cmd.CombinedOutput(); err != nil {
		return "", fmt.Errorf("building generator: %v\n%s", err, out)
	}
	if err := os.Rename(tmp, bin); err != nil {
		return "", err
	}
	return bin, nil
}

func watchDir(watcher *fsnotify.Watcher, dir string) error {
	walkfn := func(path string, d fs.DirEntry, err error) error {
		if err != nil {
			if errors.Is(err, fs.ErrNotExist) {
				return nil
			}
			return err
		}
		if d.IsDir() {
			// Skip hidden directories
			if strings.HasPrefix(d.Name(), ".") {
				return filepath.SkipDir
			}
			if err := watcher.Add(path); err != nil && !errors.Is(err, fs.ErrNotExist) {
				return err
			}
		}
		return nil
	}
	return filepath.WalkDir(dir, walkfn)
}
