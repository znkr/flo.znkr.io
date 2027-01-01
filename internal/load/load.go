// Package load scans, plans, and compiles a site directory against a build
// cache.
package load

import (
	"context"
	"fmt"
	"log/slog"
	"slices"
	"strings"

	"flo.znkr.io/internal/build"
	"flo.znkr.io/internal/markst"
	"flo.znkr.io/internal/plan"
	"flo.znkr.io/internal/site"
	"flo.znkr.io/internal/source"
)

// CacheSize is how many computed values are held.
//
// It counts items, which is a proxy for the two costs that matter: what a value
// takes to hold and what it takes to compute again. One build of this site
// leaves 151 values behind, about 700KB of them bytes, and the spread between
// the largest and the average is around twentyfold. So this is a dozen or so
// builds of history, which is as far back as an edit is worth reusing.
const CacheSize = 2048

// Dir scans dir, plans the site it holds, and returns it with a cache to
// compute it against. It fails if compiling the site produces any diagnostic,
// a warning included, and reports them.
func Dir(ctx context.Context, dir string) (*build.Cache, *site.Site, error) {
	tree, err := source.Scan(dir)
	if err != nil {
		return nil, nil, fmt.Errorf("scanning %s: %v", dir, err)
	}
	s, diags, err := plan.Plan(tree)
	if err != nil {
		return nil, nil, err
	}
	c := build.NewCache(CacheSize)
	ds, err := diags.Get(ctx, c)
	if err != nil {
		return nil, nil, err
	}
	if len(ds) > 0 {
		markst.Report(ds)
		return nil, nil, fmt.Errorf("%d diagnostics", len(ds))
	}
	return c, s, nil
}

// Reload scans dir, plans the site with opts, and compiles all documents. It
// fails only if the site cannot be planned. A document that fails is reported
// and the site is served regardless; its page shows the failure when it is
// requested.
//
// Planning alone computes nothing, so the site would be served without a line
// of it having been read. The compile is forced because a document that does
// not compile, or that warns, belongs in the terminal now rather than in
// whichever request first reaches it. Forcing the metadata renders the summary
// with it, and highlights the fragments the summary holds. The body is what
// waits for a request.
//
// The diagnostics are reported in full every reload, including the ones from
// documents this reload did not have to compile, so that a diagnostic stays on
// screen until the document it is about is fixed. The returned report holds
// the warnings and every failure, formatted for the browser.
func Reload(ctx context.Context, c *build.Cache, dir string, opts plan.Options) (*site.Site, string, error) {
	tree, err := source.Scan(dir)
	if err != nil {
		return nil, "", fmt.Errorf("scanning site: %v", err)
	}
	s, diags, err := opts.Plan(tree)
	if err != nil {
		return nil, "", err
	}
	var failures []string
	for _, d := range s.Docs() {
		if _, err := d.Meta.Get(ctx, c); err != nil {
			failures = append(failures, err.Error())
		}
		// Bundled assets carry no metadata, so Meta.Get never runs esbuild;
		// force Page.Get here so TS/CSS bundling errors surface on reload
		// instead of silently returning 500 when the browser fetches /_assets/.
		if strings.HasPrefix(d.Source, "assets/") {
			if _, err := d.Page.Get(ctx, c); err != nil {
				failures = append(failures, err.Error())
			}
		}
	}
	ds, err := diags.Get(ctx, c)
	if err != nil {
		failures = append(failures, err.Error())
	}
	markst.Report(ds)
	// A failure in a step many documents share, such as a library compile
	// that could not run, is the failure of each of them.
	slices.Sort(failures)
	failures = slices.Compact(failures)
	for _, f := range failures {
		slog.Error(f)
	}
	// An error in a document is shown by the document's own page, so the
	// browser is told of the warnings and of the failures.
	var report []string
	if ws := markst.OfSeverity(ds, markst.Warning); len(ws) > 0 {
		report = append(report, markst.Format(ws))
	}
	report = append(report, failures...)
	return s, strings.Join(report, "\n"), nil
}
