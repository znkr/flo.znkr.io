package assets

import (
	"strings"
	"testing"
	"testing/fstest"
)

func TestBundle(t *testing.T) {
	fsys := fstest.MapFS{
		"app.ts": &fstest.MapFile{Data: []byte(`
import { greet } from "./util.ts"
const msg: string = greet("world")
console.log(msg)
`)},
		"util.ts": &fstest.MapFile{Data: []byte(`
export function greet(name: string): string {
    return "hello " + name
}
`)},
		"main.css": &fstest.MapFile{Data: []byte(`
@import "./part.css";
.main { color: var(--fg); }
`)},
		"part.css": &fstest.MapFile{Data: []byte(`
:root { --fg: black; --icon: url('data:image/svg+xml,<svg/>'); --bg: url('/_assets/icon.svg'); --local: url('./icon.svg'); }
`)},
		"icon.svg": &fstest.MapFile{Data: []byte(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 16 16"/>`)},
		"sub/nested.ts": &fstest.MapFile{Data: []byte(`
import { greet } from "../util.ts"
export const out: string = greet("nested")
`)},
		"nested_entry.ts": &fstest.MapFile{Data: []byte(`
import { out } from "./sub/nested.ts"
console.log(out)
`)},
	}

	t.Run("typescript", func(t *testing.T) {
		out, err := Bundle("app.ts", fsys, false)
		if err != nil {
			t.Fatalf("Bundle(app.ts) = %v", err)
		}
		got := string(out)
		if !strings.Contains(got, `"hello "`) || strings.Contains(got, ": string") {
			t.Errorf("unexpected JS bundle:\n%s", got)
		}
		if !strings.Contains(got, "sourceMappingURL=data:") {
			t.Errorf("unminified JS missing inline source map")
		}
		min, err := Bundle("app.ts", fsys, true)
		if err != nil {
			t.Fatalf("Bundle(app.ts, minify) = %v", err)
		}
		if strings.Contains(string(min), "sourceMappingURL") {
			t.Errorf("minified JS should not contain source map")
		}
		if len(min) >= len(out) {
			t.Errorf("minified JS (%d bytes) is not smaller than unminified (%d bytes)", len(min), len(out))
		}
	})

	t.Run("nested relative imports", func(t *testing.T) {
		out, err := Bundle("nested_entry.ts", fsys, false)
		if err != nil {
			t.Fatalf("Bundle(nested_entry.ts) = %v", err)
		}
		if !strings.Contains(string(out), `"nested"`) {
			t.Errorf("unexpected JS bundle:\n%s", out)
		}
	})

	t.Run("css", func(t *testing.T) {
		out, err := Bundle("main.css", fsys, false)
		if err != nil {
			t.Fatalf("Bundle(main.css) = %v", err)
		}
		got := string(out)
		if !strings.Contains(got, "--fg: black") ||
			!strings.Contains(got, "data:image/svg+xml") ||
			!strings.Contains(got, "/_assets/icon.svg") ||
			!strings.Contains(got, "--local: url('data:image/svg+xml,") ||
			!strings.Contains(got, ".main") {
			t.Errorf("unexpected CSS bundle:\n%s", got)
		}
		if !strings.Contains(got, "sourceMappingURL=data:") {
			t.Errorf("unminified CSS missing inline source map")
		}
		min, err := Bundle("main.css", fsys, true)
		if err != nil {
			t.Fatalf("Bundle(main.css, minify) = %v", err)
		}
		if strings.Contains(string(min), "sourceMappingURL") {
			t.Errorf("minified CSS should not contain source map")
		}
		if len(min) >= len(out) {
			t.Errorf("minified CSS (%d bytes) is not smaller than unminified (%d bytes)", len(min), len(out))
		}
	})

	errCases := []struct {
		name  string
		entry string
		files fstest.MapFS
	}{
		{
			name:  "missing import",
			entry: "bad.ts",
			files: fstest.MapFS{"bad.ts": &fstest.MapFile{Data: []byte(`import "./missing.ts"`)}},
		},
		{
			name:  "bare import",
			entry: "bad.ts",
			files: fstest.MapFS{"bad.ts": &fstest.MapFile{Data: []byte(`import "pkg"`)}},
		},
		{
			name:  "dot-prefixed non-relative import",
			entry: "bad.ts",
			files: fstest.MapFS{
				"bad.ts":     &fstest.MapFile{Data: []byte(`import ".hidden.ts"`)},
				".hidden.ts": &fstest.MapFile{Data: []byte(`export const x = 1`)},
			},
		},
		{
			name:  "path traversal",
			entry: "bad.ts",
			files: fstest.MapFS{"bad.ts": &fstest.MapFile{Data: []byte(`import "../outside.ts"`)}},
		},
		{
			name:  "directory import",
			entry: "bad.ts",
			files: fstest.MapFS{
				"bad.ts":   &fstest.MapFile{Data: []byte(`import "./sub"`)},
				"sub/a.ts": &fstest.MapFile{Data: []byte(`export const a = 1`)},
			},
		},
		{
			name:  "unsupported extension",
			entry: "bad.ts",
			files: fstest.MapFS{
				"bad.ts":   &fstest.MapFile{Data: []byte(`import "./data.txt"`)},
				"data.txt": &fstest.MapFile{Data: []byte(`hello`)},
			},
		},
	}

	for _, tc := range errCases {
		t.Run(tc.name, func(t *testing.T) {
			if _, err := Bundle(tc.entry, tc.files, false); err == nil {
				t.Fatalf("Bundle(%s) = nil, want error", tc.entry)
			}
		})
	}
}
