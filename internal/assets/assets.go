// Package assets bundles TypeScript and CSS entry points from an [fs.FS]
// using esbuild.
package assets

import (
	"fmt"
	"io/fs"
	"path"
	"strings"

	"github.com/evanw/esbuild/pkg/api"
)

// Bundle bundles entry and its relative imports from fsys into a single JS or
// CSS file. entry is a slash-separated path relative to fsys. When minify is
// true, whitespace, identifiers, and syntax are minified; when false, an inline
// source map is embedded for local debugging.
func Bundle(entry string, fsys fs.FS, minify bool) ([]byte, error) {
	sourceMap := api.SourceMapNone
	var drop api.Drop
	if minify {
		drop = api.DropDebugger
	} else {
		sourceMap = api.SourceMapInline
	}
	res := api.Build(api.BuildOptions{
		EntryPoints: []string{entry},
		Bundle:      true,
		Format:      api.FormatIIFE,
		Target:      api.ES2023,
		// Baseline 2024: minimum versions supporting light-dark(),
		// :popover-open, CSS nesting, and ES2023.
		Engines: []api.Engine{
			{Name: api.EngineChrome, Version: "123"},
			{Name: api.EngineFirefox, Version: "120"},
			{Name: api.EngineSafari, Version: "17.5"},
		},
		MinifyWhitespace:  minify,
		MinifyIdentifiers: minify,
		MinifySyntax:      minify,
		Drop:              drop,
		Sourcemap:         sourceMap,
		Write:             false,
		Plugins:           []api.Plugin{fsPlugin(fsys)},
	})
	if len(res.Errors) > 0 {
		var msgs []string
		for _, m := range res.Errors {
			if m.Location != nil {
				msgs = append(msgs, fmt.Sprintf("%s:%d:%d: %s", m.Location.File, m.Location.Line, m.Location.Column, m.Text))
			} else {
				msgs = append(msgs, m.Text)
			}
		}
		return nil, fmt.Errorf("bundling %s:\n%s", entry, strings.Join(msgs, "\n"))
	}
	if len(res.OutputFiles) != 1 {
		return nil, fmt.Errorf("bundling %s: got %d output files, want 1", entry, len(res.OutputFiles))
	}
	return res.OutputFiles[0].Contents, nil
}

func fsPlugin(fsys fs.FS) api.Plugin {
	return api.Plugin{
		Name: "fs",
		Setup: func(build api.PluginBuild) {
			build.OnResolve(api.OnResolveOptions{Filter: `.*`}, func(args api.OnResolveArgs) (api.OnResolveResult, error) {
				target := args.Path
				if args.Kind == api.ResolveCSSURLToken && !strings.HasPrefix(target, "./") && !strings.HasPrefix(target, "../") {
					return api.OnResolveResult{External: true}, nil
				}
				if args.Importer != "" {
					if !strings.HasPrefix(target, "./") && !strings.HasPrefix(target, "../") {
						return api.OnResolveResult{}, fmt.Errorf("unsupported non-relative import %q from %s", target, args.Importer)
					}
					target = path.Join(path.Dir(args.Importer), target)
				}
				target = path.Clean(target)
				if !fs.ValidPath(target) {
					return api.OnResolveResult{}, fmt.Errorf("invalid asset path: %s", target)
				}
				info, err := fs.Stat(fsys, target)
				if err != nil || info.IsDir() {
					return api.OnResolveResult{}, fmt.Errorf("asset not found: %s", target)
				}
				return api.OnResolveResult{Path: target, Namespace: "fs"}, nil
			})

			build.OnLoad(api.OnLoadOptions{Filter: `.*`, Namespace: "fs"}, func(args api.OnLoadArgs) (api.OnLoadResult, error) {
				b, err := fs.ReadFile(fsys, args.Path)
				if err != nil {
					return api.OnLoadResult{}, err
				}
				loader, err := loaderFor(args.Path)
				if err != nil {
					return api.OnLoadResult{}, err
				}
				contents := string(b)
				return api.OnLoadResult{
					Contents: &contents,
					Loader:   loader,
				}, nil
			})
		},
	}
}

func loaderFor(p string) (api.Loader, error) {
	switch path.Ext(p) {
	case ".ts":
		return api.LoaderTS, nil
	case ".js":
		return api.LoaderJS, nil
	case ".css":
		return api.LoaderCSS, nil
	case ".svg":
		return api.LoaderDataURL, nil
	default:
		return api.LoaderNone, fmt.Errorf("unsupported asset extension: %s", p)
	}
}
