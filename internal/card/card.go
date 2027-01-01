// Package card draws the image a link to a page is previewed with.
package card

import (
	"bytes"
	"html"
	"image"
	"image/color"
	"image/draw"
	"image/png"
	"strings"
	"sync"

	"golang.org/x/image/font"
	"golang.org/x/image/font/gofont/gobold"
	"golang.org/x/image/font/gofont/goregular"
	"golang.org/x/image/font/opentype"
	"golang.org/x/image/math/fixed"

	"flo.znkr.io/internal/site"
)

// Width and Height are the size a card is drawn at, which a link preview
// states next to the image URL.
const (
	Width, Height = 1200, 630
)

// The card is laid out in three bands with generous breathing room:
// the gradient bar and site mark/name at the top, the title and summary
// centered in the middle, and the author and publication month at the bottom.
const (
	margin         = 80
	barHeight      = 8
	markTop        = 58
	markSize       = 40
	markGap        = 16
	nameSize       = 32
	titleSize      = 64
	minTitleSize   = 44
	maxTitleLines  = 3
	summarySize    = 30
	summaryLeading = 44
	summaryGap     = 20
	footerSize     = 26
	footerBottom   = 72
	siteName       = "flo.znkr.io"
	authorName     = "Florian Zenker"
)

// The colors mirror the site's light palette.
var (
	bg        = color.RGBA{0xff, 0xff, 0xff, 0xff}
	text      = color.RGBA{0x1f, 0x21, 0x29, 0xff}
	textSoft  = color.RGBA{0x52, 0x55, 0x61, 0xff}
	textFaint = color.RGBA{0x67, 0x6b, 0x79, 0xff}
	markDark  = color.RGBA{0x18, 0x1b, 0x23, 0xff}
	white     = color.RGBA{0xff, 0xff, 0xff, 0xff}

	// The header gradient, left to right.
	gradient = []struct {
		at float64
		c  color.RGBA
	}{
		{0, color.RGBA{0x22, 0xe1, 0xff, 0xff}},
		{0.48, color.RGBA{0x1d, 0x8f, 0xe1, 0xff}},
		{1, color.RGBA{0x74, 0x6f, 0xd2, 0xff}},
	}

	// The icon gradient stops, matching site/_assets/icon.svg.
	iconGradient = []struct {
		at float64
		c  color.RGBA
	}{
		{0, color.RGBA{0x22, 0xe1, 0xff, 0xff}},
		{0.5, color.RGBA{0x1d, 0x8f, 0xe1, 0xff}},
		{1, color.RGBA{0x74, 0x6f, 0xd2, 0xff}},
	}

	// The Z glyph vertices in the 100x100 icon viewBox.
	zPoly = [][2]float64{
		{31, 32}, {69, 32}, {69, 42}, {44, 62}, {69, 62},
		{69, 72}, {31, 72}, {31, 62}, {56, 42}, {31, 42},
	}

	bold    = mustParse(gobold.TTF)
	regular = mustParse(goregular.TTF)

	// baseCard holds the static parts of every card (background, top gradient,
	// Z mark, site name, and author name) so Render only draws the per-page
	// title, summary, and publication date.
	baseCard = sync.OnceValue(renderBase)

	pngPool = &pngBufferPool{}
)

type pngBufferPool struct {
	pool sync.Pool
}

func (p *pngBufferPool) Get() *png.EncoderBuffer {
	if b, ok := p.pool.Get().(*png.EncoderBuffer); ok {
		return b
	}
	return nil
}

func (p *pngBufferPool) Put(b *png.EncoderBuffer) {
	p.pool.Put(b)
}

func mustParse(ttf []byte) *opentype.Font {
	f, err := opentype.Parse(ttf)
	if err != nil {
		panic(err)
	}
	return f
}

func renderBase() *image.RGBA {
	img := image.NewRGBA(image.Rect(0, 0, Width, Height))
	draw.Draw(img, img.Bounds(), image.NewUniform(bg), image.Point{}, draw.Src)
	fillGradient(img, image.Rect(0, 0, Width, barHeight))

	// Header: gradient-ringed Z mark + site name.
	drawMark(img, margin, markTop, markSize)
	nameFace, err := newFace(bold, nameSize)
	if err != nil {
		panic(err)
	}
	nameMetrics := nameFace.Metrics()
	nameBaseline := markTop + (markSize+nameMetrics.CapHeight.Ceil())/2
	d := &font.Drawer{Dst: img, Src: image.NewUniform(text), Face: nameFace}
	d.Dot = fixed.P(margin+markSize+markGap, nameBaseline)
	d.DrawString(siteName)

	// Footer: author on the left.
	footerFace, err := newFace(regular, footerSize)
	if err != nil {
		panic(err)
	}
	footerBaseline := Height - footerBottom
	fd := &font.Drawer{Dst: img, Src: image.NewUniform(textFaint), Face: footerFace}
	fd.Dot = fixed.P(margin, footerBaseline)
	fd.DrawString(authorName)

	return img
}

// Render returns the card for the page described by m, as a PNG. When compress
// is true it uses maximum PNG compression; otherwise it favors encoding speed.
func Render(m site.Metadata, compress bool) ([]byte, error) {
	base := baseCard()
	img := image.NewRGBA(base.Rect)
	copy(img.Pix, base.Pix)

	// Footer: publication month on the right.
	footerFace, err := newFace(regular, footerSize)
	if err != nil {
		return nil, err
	}
	footerBaseline := Height - footerBottom
	if !m.Published.IsZero() {
		date := m.Published.Format("January 2006")
		dateWidth := font.MeasureString(footerFace, date).Ceil()
		fd := &font.Drawer{Dst: img, Src: image.NewUniform(textFaint), Face: footerFace}
		fd.Dot = fixed.P(Width-margin-dateWidth, footerBaseline)
		fd.DrawString(date)
	}

	// Center block: title and optional summary, vertically centered between
	// header and footer.
	contentWidth := Width - 2*margin
	size := titleSize
	var titleFace font.Face
	var title []string
	for {
		titleFace, err = newFace(bold, size)
		if err != nil {
			return nil, err
		}
		title = wrap(titleFace, m.Title, contentWidth)
		if len(title) <= maxTitleLines || size <= minTitleSize {
			break
		}
		size = max(minTitleSize, size-6)
	}
	titleLeading := size * 120 / 100

	var summaryFace font.Face
	var summary []string
	if clean := plainText(m.Summary); clean != "" {
		summaryFace, err = newFace(regular, summarySize)
		if err != nil {
			return nil, err
		}
		maxSummaryLines := 3
		if len(title) >= 3 {
			maxSummaryLines = 2
		}
		summary = wrapLimit(summaryFace, clean, contentWidth, maxSummaryLines)
	}

	headerBottom := markTop + markSize
	footerTop := footerBaseline - footerFace.Metrics().Ascent.Ceil()
	groupHeight := len(title) * titleLeading
	if len(summary) > 0 {
		groupHeight += summaryGap + len(summary)*summaryLeading
	}
	groupTop := headerBottom + (footerTop-headerBottom-groupHeight)/2

	drawLines(img, titleFace, text, title, groupTop, titleLeading)
	if len(summary) > 0 {
		drawLines(img, summaryFace, textSoft, summary, groupTop+len(title)*titleLeading+summaryGap, summaryLeading)
	}

	level := png.BestSpeed
	if compress {
		level = png.BestCompression
	}
	var buf bytes.Buffer
	enc := png.Encoder{
		CompressionLevel: level,
		BufferPool:       pngPool,
	}
	if err := enc.Encode(&buf, img); err != nil {
		return nil, err
	}
	return buf.Bytes(), nil
}

func newFace(f *opentype.Font, size int) (font.Face, error) {
	return opentype.NewFace(f, &opentype.FaceOptions{Size: float64(size), DPI: 72, Hinting: font.HintingNone})
}

// drawLines draws lines on the left margin, each in a box leading pixels
// high starting at top.
func drawLines(img *image.RGBA, face font.Face, c color.Color, lines []string, top, leading int) {
	met := face.Metrics()
	// The baseline that centers the font's ascent and descent in the box.
	offset := (leading-(met.Ascent+met.Descent).Ceil())/2 + met.Ascent.Ceil()
	d := &font.Drawer{Dst: img, Src: image.NewUniform(c), Face: face}
	for _, line := range lines {
		d.Dot = fixed.P(margin, top+offset)
		d.DrawString(line)
		top += leading
	}
}

// wrap breaks s into lines no wider than maxWidth pixels in face, at spaces. A
// word wider than maxWidth is a line of its own.
func wrap(face font.Face, s string, maxWidth int) []string {
	var lines []string
	var line string
	for word := range strings.FieldsSeq(s) {
		candidate := word
		if line != "" {
			candidate = line + " " + word
		}
		if line != "" && font.MeasureString(face, candidate).Ceil() > maxWidth {
			lines = append(lines, line)
			line = word
			continue
		}
		line = candidate
	}
	if line != "" {
		lines = append(lines, line)
	}
	return lines
}

// wrapLimit wraps s to at most maxLines lines, truncating the last line with an
// ellipsis if s overflows.
func wrapLimit(face font.Face, s string, maxWidth, maxLines int) []string {
	lines := wrap(face, s, maxWidth)
	if len(lines) <= maxLines || maxLines <= 0 {
		return lines
	}
	lines = lines[:maxLines]
	lines[maxLines-1] = truncateLine(face, lines[maxLines-1], maxWidth)
	return lines
}

func truncateLine(face font.Face, line string, maxWidth int) string {
	const ellipsis = "…"
	words := strings.Fields(line)
	for len(words) > 0 {
		trimmed := strings.TrimRight(strings.Join(words, " "), " ,;:.—–-(")
		if trimmed == "" {
			words = words[:len(words)-1]
			continue
		}
		candidate := trimmed + ellipsis
		if font.MeasureString(face, candidate).Ceil() <= maxWidth {
			return candidate
		}
		words = words[:len(words)-1]
	}
	// Fall back to trimming runes if even the first word exceeds maxWidth.
	runes := []rune(line)
	for len(runes) > 0 {
		candidate := string(runes) + ellipsis
		if font.MeasureString(face, candidate).Ceil() <= maxWidth {
			return candidate
		}
		runes = runes[:len(runes)-1]
	}
	return ellipsis
}

// plainText strips HTML tags and decodes HTML entities from a rendered summary.
func plainText(s string) string {
	var b strings.Builder
	b.Grow(len(s))
	inTag := false
	for _, r := range s {
		switch {
		case r == '<':
			inTag = true
		case r == '>':
			inTag = false
		case !inTag:
			b.WriteRune(r)
		}
	}
	return strings.Join(strings.Fields(html.UnescapeString(b.String())), " ")
}

// drawMark renders the gradient-ringed Z icon (matching site/_assets/icon.svg)
// at (x0, y0) with width and height size, supersampled for clean edges.
func drawMark(img *image.RGBA, x0, y0, size int) {
	const samples = 4
	const total = samples * samples
	for py := range size {
		for px := range size {
			var rSum, gSum, bSum, aSum int
			for sy := range samples {
				v := (float64(py) + (float64(sy)+0.5)/samples) * 100.0 / float64(size)
				for sx := range samples {
					u := (float64(px) + (float64(sx)+0.5)/samples) * 100.0 / float64(size)
					c := sampleMark(u, v)
					rSum += int(c.R)
					gSum += int(c.G)
					bSum += int(c.B)
					aSum += int(c.A)
				}
			}
			if aSum == 0 {
				continue
			}
			// Premultiplied average composited over destination pixel.
			dst := img.RGBAAt(x0+px, y0+py)
			invA := total*255 - aSum
			outR := (rSum*255 + int(dst.R)*invA + total*255/2) / (total * 255)
			outG := (gSum*255 + int(dst.G)*invA + total*255/2) / (total * 255)
			outB := (bSum*255 + int(dst.B)*invA + total*255/2) / (total * 255)
			img.SetRGBA(x0+px, y0+py, color.RGBA{uint8(outR), uint8(outG), uint8(outB), 0xff})
		}
	}
}

func sampleMark(u, v float64) color.RGBA {
	if !inRoundedRect(u, v, 0, 0, 100, 100, 26) {
		return color.RGBA{}
	}
	if inRoundedRect(u, v, 9, 9, 82, 82, 18) {
		if inPolygon(u, v, zPoly) {
			return white
		}
		return markDark
	}
	return gradientColor(iconGradient, (u+v)/200.0)
}

func inRoundedRect(u, v, x, y, w, h, r float64) bool {
	if u < x || u > x+w || v < y || v > y+h {
		return false
	}
	cx := clampFloat(u, x+r, x+w-r)
	cy := clampFloat(v, y+r, y+h-r)
	dx, dy := u-cx, v-cy
	return dx*dx+dy*dy <= r*r
}

func clampFloat(val, lo, hi float64) float64 {
	if val < lo {
		return lo
	}
	if val > hi {
		return hi
	}
	return val
}

func inPolygon(u, v float64, poly [][2]float64) bool {
	inside := false
	j := len(poly) - 1
	for i := range poly {
		xi, yi := poly[i][0], poly[i][1]
		xj, yj := poly[j][0], poly[j][1]
		if ((yi > v) != (yj > v)) && (u < (xj-xi)*(v-yi)/(yj-yi)+xi) {
			inside = !inside
		}
		j = i
	}
	return inside
}

// fillGradient paints r with the gradient, running left to right across r.
func fillGradient(img *image.RGBA, r image.Rectangle) {
	for x := r.Min.X; x < r.Max.X; x++ {
		c := gradientColor(gradient, float64(x-r.Min.X)/float64(r.Dx()-1))
		for y := r.Min.Y; y < r.Max.Y; y++ {
			img.SetRGBA(x, y, c)
		}
	}
}

func gradientColor(stops []struct {
	at float64
	c  color.RGBA
}, t float64) color.RGBA {
	if t <= stops[0].at {
		return stops[0].c
	}
	for i := 1; i < len(stops); i++ {
		a, b := stops[i-1], stops[i]
		if t > b.at {
			continue
		}
		f := (t - a.at) / (b.at - a.at)
		return color.RGBA{
			lerp(a.c.R, b.c.R, f),
			lerp(a.c.G, b.c.G, f),
			lerp(a.c.B, b.c.B, f),
			0xff,
		}
	}
	return stops[len(stops)-1].c
}

func lerp(a, b uint8, f float64) uint8 {
	return uint8(float64(a) + (float64(b)-float64(a))*f + 0.5)
}
