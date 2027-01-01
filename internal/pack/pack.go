package pack

import (
	"archive/tar"
	"context"
	"fmt"
	"mime"
	"os"
	"path/filepath"
	"regexp"
	"runtime"
	"strings"
	"sync"
	"sync/atomic"

	"github.com/tdewolff/minify/v2"
	"github.com/tdewolff/minify/v2/json"
	"github.com/tdewolff/minify/v2/svg"
	"github.com/tdewolff/minify/v2/xml"

	"flo.znkr.io/internal/build"
	"flo.znkr.io/internal/site"
)

var (
	jsonMIME = regexp.MustCompile("[/+]json$")
	xmlMIME  = regexp.MustCompile("[/+]xml$")
)

func newMinifier() *minify.M {
	m := minify.New()
	m.AddFunc("image/svg+xml", svg.Minify)
	m.AddFuncRegexp(jsonMIME, json.Minify)
	m.AddFuncRegexp(xmlMIME, xml.Minify)
	return m
}

func Pack(ctx context.Context, filename string, c *build.Cache, s *site.Site) error {
	docs := s.Docs()
	pages := make([][]byte, len(docs))
	errs := make([]error, len(docs))

	var (
		next atomic.Int64
		wg   sync.WaitGroup
	)
	workers := min(len(docs), max(1, runtime.GOMAXPROCS(0)))
	for range workers {
		wg.Go(func() {
			minifier := newMinifier()
			for {
				i := int(next.Add(1) - 1)
				if i >= len(docs) {
					return
				}
				d := docs[i]
				b, err := d.Page.Get(ctx, c)
				if err != nil {
					errs[i] = fmt.Errorf("rendering %s: %v", d.Path, err)
					continue
				}

				mt, _, err := mime.ParseMediaType(d.MimeType)
				if err != nil {
					errs[i] = fmt.Errorf("invalid mime type for file %v: %v", d.Path, err)
					continue
				}

				switch mt {
				case "image/svg+xml", "application/atom+xml", "application/xml", "application/json":
					b, err = minifier.Bytes(d.MimeType, b)
					if err != nil {
						errs[i] = fmt.Errorf("minification failed for %s: %v", d.Path, err)
						continue
					}
				}
				pages[i] = b
			}
		})
	}
	wg.Wait()
	for _, err := range errs {
		if err != nil {
			return err
		}
	}

	file, err := os.OpenFile(filename, os.O_RDWR|os.O_CREATE|os.O_TRUNC, 0644)
	if err != nil {
		return fmt.Errorf("opening file: %v", err)
	}
	defer file.Close()

	tw := tar.NewWriter(file)
	defer tw.Close()

	dirs := make(map[string]bool)

	for i, d := range docs {
		b := pages[i]
		path := d.Path
		if strings.HasSuffix(path, "/") {
			path += "index.html"
		}
		path = strings.TrimPrefix(path, "/")

		if dir := filepath.Dir(path); !dirs[dir] {
			name := "./" + dir + "/"
			if dir == "." {
				name = "./"
			}
			hdr := &tar.Header{
				Name: name,
				Mode: int64(0755),
			}
			if err := tw.WriteHeader(hdr); err != nil {
				return fmt.Errorf("writing header: %v", err)
			}
			dirs[dir] = true
		}

		hdr := &tar.Header{
			Name: "./" + path,
			Mode: int64(0644),
			Size: int64(len(b)),
		}
		if err := tw.WriteHeader(hdr); err != nil {
			return fmt.Errorf("writing header: %v", err)
		}
		if _, err := tw.Write(b); err != nil {
			return fmt.Errorf("writing body: %v", err)
		}
	}

	return nil
}
