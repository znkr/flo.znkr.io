# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## What this is

The source and the static site generator for flo.znkr.io. Articles are written
in markst (a Typst-like markup language, `znkr.io/markst`), rendered to HTML by
the Go program at the repository root, and deployed to GitHub Pages as a tar
archive.

## Commands

```
go run . serve                    # serve at localhost:8080, rebuilding on file changes
go run . pack out.tar             # pack the whole site into a tar archive
go test ./...                     # all Go tests
go test ./internal -run TestGenerator # golden end-to-end test
go test ./internal -update            # rewrite internal/testdata/golden after an intentional change
go test ./internal -bench . -run '^$' # cache benchmarks
go vet ./...
deno task check                   # format check, lint, type-check, and test assets
```

`gofmt -l .` fails on `internal/markst/markst.go`: it holds a method with type
parameters, which Go 1.27 builds and vets but gofmt cannot parse. Do not
reformat around it, and do not trust a gofmt exit code as a lint result.

## Layout

- `site/` — the articles and static assets, one directory per article with an
  `index.mst` and whatever it includes. `site/_assets` holds static files such
  as icons that are served as-is.
- `assets/` — TypeScript and CSS entry points and their imported modules. Each
  top-level `.ts` (excluding `*_test.ts`) and `.css` file is bundled in-process
  by `esbuild` (`internal/assets`) and served at `/_assets/<name>.js` and
  `/_assets/<name>.css` with a content-hash `?v=` query parameter. Type-checking
  and unit tests use Deno (`deno.json`), provided via `../flake.nix`.
- `lib/` — markst libraries every document gets without an import: `article`,
  `page`, admonitions, math, charts.
- `templates/` — `html/template` files. `article.html` and `page.html` are the
  two page templates, named by a document's `type` metadata; `fragments/` holds
  the partials, including the ones the snippet and diff includes are drawn with.
- `cli/` — subcommand packages (`serve`, `pack`) wired into `main.go` via
  `internal/command`.
- `internal/` — the generator packages. `markst` compiles and renders documents
  and knows nothing of the site or its templates; `renderers` holds every step
  that executes a template: the page around a body, the includes, the index.

## Architecture

The generator is a build graph, not a render loop. Read
`internal/build/build.go`'s package comment first; the rest follows from it.

`build.Derive` declares a value: the rule that computes it and the artifacts it
is computed from. Declaring computes nothing. A key is derived from the rule and
its arguments, so a value is valid for any build producing the same key, and
`Cache` can be bounded — an artifact carries everything its rule needs, so a
dropped value costs only the recompute. A rule is a plain function given values,
never artifacts. A rule whose first argument is a `context.Context` gets the one
passed to `Artifact.Get`; that argument is not part of the key.

The pipeline:

1. `source.Scan` reads `templates`, `lib`, `assets` and `site` into an immutable
   hashed `Tree`. It is the only filesystem boundary — everything downstream
   reads through the tree, so any input a step can reach is one that has been
   hashed. An `.ignore` file excludes its globs from becoming documents; the
   files are still read, because they are snippet and diff sources.
2. `plan.Plan` (in `internal/plan`) declares the whole site as artifacts and
   returns a `*site.Site` plus one artifact holding every diagnostic. This is
   where a change to what the site is made of goes: paths, metadata, which
   documents exist, what the index and the feed are built from. `plan.Options`
   selects variants of the site, such as an index that lists drafts; the zero
   value is the published site.
3. `Doc.Page.Get` or `Doc.FeedContent.Get` computes a document on demand, against
   the cache. `plan` is also where `markst.Metadata`, what a document declares,
   becomes `site.Metadata`, and where the doc type is checked against
   `site.DocTypes`.

Granularity is deliberate. A document's summary, body, table of contents,
metadata, page and each highlighted fragment are separate artifacts, so an edit recomputes only what it
changed. Keep it that way when adding steps.

Diagnostics are returned, never printed where they arise. A compile carries its
warnings in the value, so `collectDiags` can report them again for a document
this build did not recompile.

`serve` holds one cache for the life of the process and reloads the plan on file
changes; the cache survives the reload, which is what makes the rebuild cheap.
`pack` builds every document once, minifies JSON, SVG and XML (JS and CSS are
minified by `esbuild`), and writes the tar the deploy workflow uploads.

## Assets

Top-level `.ts` and `.css` files in `assets/` are entry points bundled by
`internal/assets` using `github.com/evanw/esbuild/pkg/api`:

- `assets/script.ts` → `/_assets/script.js` (theme toggle, footnote popovers,
  table of contents scroll tracking, foldable diff tables).
- `assets/style.css` → `/_assets/style.css` (site tokens, typography, layout,
  table of contents, footer, code blocks, math and admonitions).
- `assets/charts.ts` → `/_assets/charts.js` and `assets/charts.css` →
  `/_assets/charts.css` (interactive charts, loaded only on documents that call
  `#chart`).

Modules under `assets/` use relative imports with explicit extensions (`./...`).
`esbuild` strips types, bundles IIFE output, inlines relative `.svg` `url(...)`
icons as data URIs, and embeds inline source maps when unminified (`serve`). Run
`deno check` and `deno test` (also run in CI) to type-check and test TypeScript.
Non-relative CSS `url(...)` tokens (`data:` URIs and `/_assets/...` paths) are
left external.

## Documents

A `.mst` file at `site/foo/index.mst` is served at `/foo`; any other name is
served at its path without the extension. A document's own directory is the
filesystem it can include from, so include paths are relative to it. A document
at the site root can include nothing.

The first call in an article is `#article(title:, published:, updated:,
summary:)`, from `lib/lib.mst`; it emits the `<doc-meta>` metadata the generator
reads. A page uses `#show: page.with(...)` instead. Metadata `type` selects the
template and must be one of `site.DocTypes`.

`#include-snippet` and `#include-diff` (`internal/markst/builtins`) read their file and resolve
the lexer and line range at compile time, so a missing file or a bad range is a
compile error pointing at the argument. The highlighting itself is deferred to
an artifact per fragment, and the markup around it is the fragment templates',
executed through `renderers`' implementation of `markst.Includes`.

Files whose extension `mime.TypeByExtension` does not know (`.go`, `.diff`,
`.mod`) are served as plain text. Do not add extension special-cases to
`mimeType`; the fallback is the answer.

## Tests

`TestGenerator` loads the fixture site in `internal/testdata/root`, packs it,
and compares against `internal/testdata/golden`. The fixture brings its own
templates and library so the golden files stay small. Regenerate with `-update`
and read the diff before committing.

`TestPackSite` packs the real site in this repository, checking only that every
document loads, renders and lands in the archive.
