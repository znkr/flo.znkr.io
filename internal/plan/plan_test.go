package plan

import (
	"bytes"
	"fmt"
	"io/fs"
	"os"
	"path/filepath"
	"slices"
	"testing"

	"flo.znkr.io/internal/build"
	"flo.znkr.io/internal/markst"
	"flo.znkr.io/internal/site"
	"flo.znkr.io/internal/source"
)

// TestPlanComputesNothing checks the property the rest of the design rests on:
// planning declares the build and runs none of it. A tree no step can survive
// is planned without error, and fails only where a value is asked for.
func TestPlanComputesNothing(t *testing.T) {
	t.Parallel()
	dir := fixture(t)
	write(t, filepath.Join(dir, "site/about.mst"), "#no-such-function()\n")
	write(t, filepath.Join(dir, "templates/article.html"), "{{ .Unterminated ")

	s := load(t, dir)

	c := build.NewCache(0)
	d := s.Doc("/about/")
	if d == nil {
		t.Fatal("/about/ is missing from the plan")
	}
	if _, err := d.Page.Get(t.Context(), c); err == nil {
		t.Error("Page.Get() with templates that do not parse = nil, want error")
	}
}

// TestDocumentErrorsRenderAnErrorPage checks that a document with errors does
// not stop the site from loading: its metadata names the error type, the index
// is rendered without it, and its page lists the errors naming the file.
func TestDocumentErrorsRenderAnErrorPage(t *testing.T) {
	t.Parallel()
	for _, tc := range []struct {
		name, src, want string
	}{
		{"missing doc-meta", "", "site/about.mst: missing doc-meta"},
		{"unknown doc type", "#metadata((title: \"T\", type: \"artikel\")) <doc-meta>\n", "site/about.mst: unknown doc type: &#34;artikel&#34;"},
		{"compile error", "#no-such-function()\n", "site/about.mst:1:2: unknown variable: no-such-function"},
	} {
		t.Run(tc.name, func(t *testing.T) {
			dir := fixture(t)
			write(t, filepath.Join(dir, "site/about.mst"), tc.src)

			s := load(t, dir)
			c := build.NewCache(0)
			d := s.Doc("/about/")
			meta, err := d.Meta.Get(t.Context(), c)
			if err != nil || meta.Type != site.ErrorType {
				t.Errorf("Meta.Get() = %+v, %v, want type %q", meta, err, site.ErrorType)
			}
			if _, err := s.Doc("/").Page.Get(t.Context(), c); err != nil {
				t.Errorf("index Page.Get() = %v, want nil", err)
			}
			page, err := d.Page.Get(t.Context(), c)
			if err != nil || !bytes.Contains(page, []byte(tc.want)) {
				t.Errorf("Page.Get() = %s, %v, want a page holding %q", page, err, tc.want)
			}
		})
	}
}

// TestMetadataNeedsNoHighlighting checks what a cold start rests on: reading
// what every document says about itself, which is all the index and the router
// need, highlights nothing.
func TestMetadataNeedsNoHighlighting(t *testing.T) {
	t.Parallel()
	c := build.NewCache(0)
	s := load(t, fixture(t))

	for _, d := range s.Docs() {
		if _, err := d.Meta.Get(t.Context(), c); err != nil {
			t.Fatalf("%s: Meta.Get() = %v", d.Path, err)
		}
	}
	st := c.Stats()
	if got := st.Kinds["fragment"].Misses; got != 0 {
		t.Errorf("reading metadata highlighted %d fragments, want 0", got)
	}
	if got := st.Kinds["page"].Misses; got != 0 {
		t.Errorf("reading metadata rendered %d pages, want 0", got)
	}
	if got := st.Kinds["doc"].Misses; got == 0 {
		t.Error("reading metadata compiled no documents")
	}
}

// TestReloadReusesEverything checks the baseline incrementality rests on: a
// rebuild from unchanged inputs runs no step twice.
func TestReloadReusesEverything(t *testing.T) {
	t.Parallel()
	dir := fixture(t)

	c := build.NewCache(0)
	forceAll(t, c, load(t, dir))
	// Discard the first build's counts: the cache outlives a build, so the
	// counts do too unless they are read.
	c.Stats()

	forceAll(t, c, load(t, dir))
	if st := c.Stats(); st.Misses != 0 {
		t.Errorf("second build recomputed %d steps, want 0: %v", st.Misses, st.Kinds)
	}
}

// TestRebuildsOnlyWhatChanged checks that editing a file a single document
// includes recompiles that document and nothing else, and that the fragments of
// that document which don't involve the edited file are still reused.
func TestRebuildsOnlyWhatChanged(t *testing.T) {
	t.Parallel()
	dir := fixture(t)

	c := build.NewCache(0)
	before := load(t, dir)
	forceAll(t, c, before)
	c.Stats()

	// before.go is reachable only through the include in site/diffs/index.mst;
	// nothing links to it from any other document.
	appendTo(t, filepath.Join(dir, "site/diffs/before.go"), "\nvar added = 1\n")

	after := load(t, dir)
	forceAll(t, c, after)
	st := c.Stats()

	if got := st.Kinds["doc"].Misses; got != 1 {
		t.Errorf("recompiled %d documents, want 1: %v", got, st.Kinds)
	}
	if got := st.Kinds["templates"].Misses; got != 0 {
		t.Errorf("reparsed the templates %d times, want 0", got)
	}
	if got := st.Kinds["lib"].Misses; got != 0 {
		t.Errorf("recompiled %d libraries, want 0", got)
	}
	// The document holds two diffs: one from before.go/after.go, which has to
	// be redone, and one from example.diff, which does not.
	if got := st.Kinds["fragment"]; got.Misses != 1 || got.Hits == 0 {
		t.Errorf("fragments %+v, want one miss and some hits", got)
	}

	// The edited document is a new page; every other one is the page it was.
	pb, pa := pageKeys(before), pageKeys(after)
	if pb["/diffs/"] == pa["/diffs/"] {
		t.Error("/diffs/ was reused even though one of its includes changed")
	}
	for _, p := range []string{"/about/", "/snippets/", "/prose/", "/unpublished/"} {
		if pb[p] != pa[p] {
			t.Errorf("%s was rebuilt even though nothing it depends on changed", p)
		}
	}
}

// TestProseEditReusesFragments checks the point of keeping one artifact per
// fragment: editing the prose around a code block does not highlight it again.
func TestProseEditReusesFragments(t *testing.T) {
	t.Parallel()
	dir := fixture(t)

	c := build.NewCache(0)
	forceAll(t, c, load(t, dir))
	c.Stats()

	appendTo(t, filepath.Join(dir, "site/prose/index.mst"), "\nA paragraph that highlights nothing.\n")

	forceAll(t, c, load(t, dir))
	st := c.Stats()

	if got := st.Kinds["doc"].Misses; got != 1 {
		t.Errorf("recompiled %d documents, want 1", got)
	}
	if got := st.Kinds["fragment"]; got.Misses != 0 || got.Hits == 0 {
		t.Errorf("fragments %+v, want no misses and some hits", got)
	}
}

// TestRebuildsOnLibraryChange checks that a library edit reaches every document,
// since any of them may use its bindings.
func TestRebuildsOnLibraryChange(t *testing.T) {
	t.Parallel()
	dir := fixture(t)

	c := build.NewCache(0)
	before := load(t, dir)
	forceAll(t, c, before)
	c.Stats()
	docs := 0
	for _, d := range before.Docs() {
		if d.Source != "" && filepath.Ext(d.Source) == ".mst" {
			docs++
		}
	}

	appendTo(t, filepath.Join(dir, "lib/base.mst"), "\n#let unused_helper() = { \"x\" }\n")

	forceAll(t, c, load(t, dir))
	if st := c.Stats(); st.Kinds["doc"].Misses != docs {
		t.Errorf("recompiled %d of %d documents after a library edit, want all",
			st.Kinds["doc"].Misses, docs)
	}
}

// TestDropsDeletedDocuments checks that the site is planned from the tree rather
// than accumulated, so a deleted file leaves nothing behind.
func TestDropsDeletedDocuments(t *testing.T) {
	t.Parallel()
	dir := fixture(t)

	c := build.NewCache(0)
	s := load(t, dir)
	if s.Doc("/prose/") == nil {
		t.Fatal("/prose/ is missing from the first build")
	}
	forceAll(t, c, s)

	if err := os.RemoveAll(filepath.Join(dir, "site/prose")); err != nil {
		t.Fatal(err)
	}

	s = load(t, dir)
	if s.Doc("/prose/") != nil {
		t.Error("/prose/ is still served after its source was deleted")
	}
}

// TestTransparency is the test the correctness of every key rests on.
//
// For each input file in turn it edits that file, rebuilds through a warm graph,
// and builds the same tree from scratch. The two have to render identically: if
// any artifact's key is missing an input, the warm build serves a value computed
// before the edit and the two disagree.
func TestTransparency(t *testing.T) {
	t.Parallel()
	// Files that legitimately change nothing that is rendered. Keeping this
	// list explicit is also a check that the fixture carries no dead weight.
	inert := map[string]bool{
		// Excluded from the site and included by no document.
		"site/ignored/asset.txt": true,
		"site/ignored/index.mst": true,
		// Appending a comment line changes no pattern.
		"site/ignored/.ignore": true,
		// The fixture holds no document with errors.
		"templates/error.html": true,
	}

	base := fixture(t)
	tree, err := source.Scan(base)
	if err != nil {
		t.Fatalf("Scan() = %v", err)
	}
	// Warm the cache once on the unedited tree, rendering everything, since a
	// value that was never computed cannot go stale.
	warmCache := build.NewCache(0)
	pristine := forceAll(t, warmCache, load(t, base))

	for _, f := range tree.Files("") {
		t.Run(f.Path, func(t *testing.T) {
			t.Parallel()
			dir := fixture(t)

			appendTo(t, filepath.Join(dir, filepath.FromSlash(f.Path)), edit(f.Path))

			warm := forceAll(t, warmCache, load(t, dir))
			cold := forceAll(t, build.NewCache(0), load(t, dir))
			if warm != cold {
				t.Errorf("editing %s: a warm build and a cold one disagree", f.Path)
			}

			// A mutation that changes nothing proves nothing, so make sure the
			// ones expected to matter actually do.
			if changed := warm != pristine; changed == inert[f.Path] {
				if changed {
					t.Errorf("%s is listed as inert but editing it changed the output", f.Path)
				} else {
					t.Errorf("%s changed nothing when edited: the mutation is vacuous", f.Path)
				}
			}
		})
	}
}

// TestRepeatedEditsSettle checks that the cache is bounded in the way a long
// serve session needs: every edit mints new keys for the compile, the metadata,
// the fragments and the pages, and the old ones have to go.
func TestRepeatedEditsSettle(t *testing.T) {
	t.Parallel()
	dir := fixture(t)
	const max = 512
	c := build.NewCache(max)

	for i := range 12 {
		appendTo(t, filepath.Join(dir, "site/prose/index.mst"),
			fmt.Sprintf("\nParagraph %d.\n", i))
		forceAll(t, c, load(t, dir))
		if c.Len() > max {
			t.Fatalf("after %d edits the cache holds %d values, want at most %d", i+1, c.Len(), max)
		}
	}
	// Bounded is not the same as working: the last build must still have reused
	// most of what the one before it computed.
	c.Stats()
	forceAll(t, c, load(t, dir))
	if st := c.Stats(); st.Misses != 0 {
		t.Errorf("rebuilding an unchanged site recomputed %d steps, want 0: %v", st.Misses, st.Kinds)
	}
}

// TestNoDiagnostics checks that neither the fixture nor the real site compiles
// with a warning.
//
// A warning is reported to whoever is running the generator and is easy to
// scroll past, so the only thing that keeps the site free of them is a test
// that reads them all.
func TestNoDiagnostics(t *testing.T) {
	t.Parallel()
	for _, dir := range []string{"../testdata/root", "../.."} {
		t.Run(dir, func(t *testing.T) {
			c := build.NewCache(0)
			tree, err := source.Scan(dir)
			if err != nil {
				t.Fatalf("Scan() = %v", err)
			}
			_, diags, err := Plan(tree)
			if err != nil {
				t.Fatalf("Plan() = %v", err)
			}
			got, err := diags.Get(t.Context(), c)
			if err != nil {
				t.Fatalf("diags.Get() = %v", err)
			}
			if len(got) > 0 {
				t.Errorf("%s compiles with %d diagnostics:\n%s", dir, len(got), markst.Format(got))
			}
		})
	}
}

// load scans dir and plans the site it holds. Planning computes nothing, so the
// cache only comes in when something is forced.
func load(t *testing.T, dir string) *site.Site {
	t.Helper()
	tree, err := source.Scan(dir)
	if err != nil {
		t.Fatalf("Scan() = %v", err)
	}
	s, _, err := (Options{Unminified: true}).Plan(tree)
	if err != nil {
		t.Fatalf("Plan() = %v", err)
	}
	return s
}

// forceAll computes every artifact of s and returns its pages as one string, so
// that two sites can be compared as a whole.
func forceAll(t *testing.T, c *build.Cache, s *site.Site) string {
	t.Helper()
	var buf bytes.Buffer
	for _, d := range s.Docs() {
		if _, err := d.Meta.Get(t.Context(), c); err != nil {
			t.Fatalf("%s: Meta.Get() = %v", d.Path, err)
		}
		if _, err := d.FeedContent.Get(t.Context(), c); err != nil {
			t.Fatalf("%s: FeedContent.Get() = %v", d.Path, err)
		}
		b, err := d.Page.Get(t.Context(), c)
		if err != nil {
			t.Fatalf("%s: Page.Get() = %v", d.Path, err)
		}
		buf.WriteString(d.Path)
		buf.WriteByte(0)
		buf.Write(b)
		buf.WriteByte(0)
	}
	return buf.String()
}

// pageKeys returns the key of every document's page, keyed by site path. Two
// builds that agree on a key built that page from the same inputs.
func pageKeys(s *site.Site) map[string]build.Key {
	keys := make(map[string]build.Key)
	for _, d := range s.Docs() {
		keys[d.Path] = d.Page.Key()
	}
	return keys
}

// edit returns something to append to a file of this kind that changes what it
// means without making it invalid.
func edit(p string) string {
	// A library is only observable through what a document uses, so the edit
	// redefines a binding used by the documents.
	if p == "lib/base.mst" {
		return "\n#let note(body) = html.elem(\"div\", attrs: (class: \"note probe\"), body)\n"
	}
	if p == "lib/article.mst" {
		return "\n#let doc_type = \"probe\"\n"
	}
	switch filepath.Ext(p) {
	case ".go":
		return "\nvar transparencyProbe = 1\n"
	case ".mst":
		return "\nA paragraph added by the transparency test.\n"
	case ".html":
		return "\n<!-- transparency probe -->\n"
	case ".diff":
		return "+// transparency probe\n"
	case ".css":
		return "\n.transparency-probe { color: red; }\n"
	case ".js", ".ts":
		return "\nconsole.log(\"transparency probe\");\n"
	default:
		return "\n# transparency probe\n"
	}
}

// TestBundledAssets checks that top-level .ts and .css files in assets/ are
// bundled lazily, non-runtime files (deno.json, *_test.ts) do not invalidate
// bundle keys, and editing an imported module recomputes the bundle.
func TestBundledAssets(t *testing.T) {
	t.Parallel()
	dir := fixture(t)
	if err := os.MkdirAll(filepath.Join(dir, "assets/extra"), 0755); err != nil {
		t.Fatal(err)
	}
	write(t, filepath.Join(dir, "assets/deno.json"), `{"compilerOptions":{"strict":true}}`)
	write(t, filepath.Join(dir, "assets/extra.ts"), `import { msg } from "./extra/msg.ts"; console.log(msg)`)
	write(t, filepath.Join(dir, "assets/extra/msg.ts"), `export const msg: string = "v1"`)
	write(t, filepath.Join(dir, "assets/extra/msg_test.ts"), `Deno.test("ok", () => {})`)

	c := build.NewCache(0)
	s1 := load(t, dir)

	// Planning must not bundle assets eagerly.
	if got := c.Stats().Kinds["asset"].Misses; got != 0 {
		t.Fatalf("planning bundled %d assets, want 0", got)
	}
	if s1.Doc("/_assets/msg_test.js") != nil || s1.Doc("/_assets/deno.json") != nil {
		t.Fatal("non-entry files in assets/ became site documents")
	}

	d1 := s1.Doc("/_assets/extra.js")
	if d1 == nil {
		t.Fatal("/_assets/extra.js is missing from the plan")
	}
	b1, err := d1.Page.Get(t.Context(), c)
	if err != nil {
		t.Fatalf("Page.Get() = %v", err)
	}
	if !bytes.Contains(b1, []byte(`"v1"`)) {
		t.Fatalf("bundle missing v1:\n%s", b1)
	}

	// Editing deno.json or a *_test.ts file must not invalidate the bundle.
	write(t, filepath.Join(dir, "assets/deno.json"), `{"compilerOptions":{"strict":true},"fmt":{}}`)
	write(t, filepath.Join(dir, "assets/extra/msg_test.ts"), `Deno.test("changed", () => {})`)
	s2 := load(t, dir)
	d2 := s2.Doc("/_assets/extra.js")
	if d2.Page.Key() != d1.Page.Key() {
		t.Fatal("editing deno.json or *_test.ts changed /_assets/extra.js key")
	}
	if _, err := d2.Page.Get(t.Context(), c); err != nil {
		t.Fatalf("Page.Get() after non-runtime edit = %v", err)
	}
	if got := c.Stats().Kinds["asset"].Misses; got != 1 {
		t.Fatalf("non-runtime edit triggered re-bundle: misses = %d, want 1", got)
	}

	// Editing an imported module must invalidate the bundle and update its output.
	write(t, filepath.Join(dir, "assets/extra/msg.ts"), `export const msg: string = "v2"`)
	s3 := load(t, dir)
	d3 := s3.Doc("/_assets/extra.js")
	if d3.Page.Key() == d1.Page.Key() {
		t.Fatal("editing imported module kept the same bundle key")
	}
	b3, err := d3.Page.Get(t.Context(), c)
	if err != nil {
		t.Fatalf("Page.Get() after module edit = %v", err)
	}
	if !bytes.Contains(b3, []byte(`"v2"`)) {
		t.Fatalf("updated bundle missing v2:\n%s", b3)
	}
}

// fixture copies testdata/root into a temporary directory.
func fixture(t *testing.T) string {
	t.Helper()
	dst := t.TempDir()
	const src = "../testdata/root"
	err := filepath.WalkDir(src, func(p string, d fs.DirEntry, err error) error {
		if err != nil {
			return err
		}
		rel, err := filepath.Rel(src, p)
		if err != nil {
			return err
		}
		target := filepath.Join(dst, rel)
		if d.IsDir() {
			return os.MkdirAll(target, 0755)
		}
		b, err := os.ReadFile(p)
		if err != nil {
			return err
		}
		return os.WriteFile(target, b, 0644)
	})
	if err != nil {
		t.Fatalf("copying fixture: %v", err)
	}
	return dst
}

func write(t *testing.T, file, s string) {
	t.Helper()
	if err := os.WriteFile(file, []byte(s), 0644); err != nil {
		t.Fatal(err)
	}
}

func appendTo(t *testing.T, file, s string) {
	t.Helper()
	b, err := os.ReadFile(file)
	if err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(file, slices.Concat(b, []byte(s)), 0644); err != nil {
		t.Fatal(err)
	}
}
