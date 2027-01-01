export interface Ramp {
    max: number
    from: number
    span: number
}

export interface Place {
    index: number
    share: number
    width?: number
}

// clamp restricts t to [0, 1].
export function clamp(t: number): number {
    return Math.min(Math.max(t, 0), 1)
}

// locateInBounds returns the stretch index containing line and its fractional
// position within that stretch, or { index: -1, share: 0 } above the first
// bound.
export function locateInBounds(line: number, bounds: readonly number[]): Place {
    const k = Math.min(bounds.findLastIndex((b) => b <= line), bounds.length - 2)
    if (k < 0) {
        return { index: -1, share: 0 }
    }
    const lo = bounds[k] ?? 0
    const hi = bounds[k + 1] ?? lo
    const span = hi - lo
    return {
        index: k,
        share: span > 0 ? clamp((line - lo) / span) : 0,
    }
}

// computeRamp returns where the reading line stops following the top of the
// reading area (the last reachable heading scroll position) and the scroll
// distance remaining after it.
export function computeRamp(starts: readonly number[], max: number): Ramp {
    const anchor = Math.max(0, starts.findLastIndex((start) => start <= max))
    const from = starts[anchor] ?? 0
    return { max, from, span: max - from }
}

// readingLine returns the document position read at scroll offset y for a
// viewport of readingHeight pixels.
export function readingLine(y: number, ramp: Ramp, readingHeight: number): number {
    const t = ramp.span > 0 ? clamp((y - ramp.from) / ramp.span) : (y >= ramp.max ? 1 : 0)
    return y + readingHeight * t
}

// scrollPositionFor returns the scroll offset whose reading line lands at
// target.
export function scrollPositionFor(target: number, ramp: Ramp, readingHeight: number): number {
    if (target <= ramp.from) {
        return target
    }
    if (ramp.span <= 0) {
        return ramp.max
    }
    return (target * ramp.span + readingHeight * ramp.from) / (ramp.span + readingHeight)
}

export class Scroller {
    // The share of the room the last heading would need to reach the top of the
    // reading area. Giving all of it would leave a screen of blank before the
    // footer; giving half of it brings all but the last heading or two within
    // reach, and the reading line covers the rest.
    static #tailShare = 0.5

    #tocLinks: HTMLAnchorElement[]
    #headers: HTMLElement[]
    #content: HTMLElement
    #ticking = false
    #activeIndex = -1
    #aside: HTMLElement
    #nav: HTMLElement
    #bar: HTMLElement
    #path: HTMLElement
    #label: string | number = "contents"
    #inset = 0
    #place: Place | null = null
    #anchored: boolean

    // mount initializes table-of-contents tracking if the page has a table of
    // contents and the browser supports popovers.
    static mount(): Scroller | null {
        // A browser that cannot parse :popover-open has no sheet to open, and
        // the stylesheet leaves out the table of contents there.
        const tocLinks = document.querySelectorAll<HTMLAnchorElement>(".toc nav a")
        if (tocLinks.length === 0 || !CSS.supports("selector(:popover-open)")) {
            return null
        }
        const content = document.querySelector<HTMLElement>("main .content")
        const aside = document.querySelector<HTMLElement>(".toc")
        const nav = aside?.querySelector<HTMLElement>("nav")
        const bar = aside?.querySelector<HTMLElement>(".toc-bar")
        const path = aside?.querySelector<HTMLElement>(".toc-path")
        if (!content || !aside || !nav || !bar || !path) {
            return null
        }
        const pairs: { link: HTMLAnchorElement; header: HTMLElement }[] = []
        for (const link of tocLinks) {
            const hash = link.hash.slice(1)
            if (!hash) continue
            let id = hash
            try {
                id = decodeURIComponent(hash)
            } catch {
                // keep raw hash if percent-decoding fails
            }
            const header = document.getElementById(id)
            if (header) {
                pairs.push({ link, header })
            }
        }
        if (pairs.length === 0) {
            return null
        }
        return new Scroller(
            pairs.map((p) => p.link),
            pairs.map((p) => p.header),
            content,
            aside,
            nav,
            bar,
            path,
        )
    }

    private constructor(
        tocLinks: HTMLAnchorElement[],
        headers: HTMLElement[],
        content: HTMLElement,
        aside: HTMLElement,
        nav: HTMLElement,
        bar: HTMLElement,
        path: HTMLElement,
    ) {
        this.#tocLinks = tocLinks
        this.#headers = headers
        this.#content = content
        this.#anchored = CSS.supports("anchor-name: --x")
        this.#aside = aside
        this.#nav = nav
        this.#bar = bar
        this.#path = path

        this.#nav.addEventListener("beforetoggle", (e) => {
            if ((e as ToggleEvent).newState === "open" && !this.#anchored) {
                this.#positionPopover()
            }
        })
        this.#nav.addEventListener("click", (e) => {
            if (e.target instanceof Element && e.target.closest("a")) {
                this.#close()
            }
        })
        this.#relayout()

        window.addEventListener("scroll", () => this.#onScroll(), { passive: true })
        window.addEventListener("resize", () => this.#relayout())
        window.addEventListener("load", () => this.#relayout())

        // A change in the width of the text reflows it, and the reader is
        // returned to the place they were reading.
        new ResizeObserver(() => this.#reflowed()).observe(this.#content)
    }

    // relayout adjusts to a new viewport size or a change in the page's layout.
    #relayout(): void {
        // The bar pads the document's scroll area by its height.
        this.#inset = parseFloat(getComputedStyle(document.documentElement).scrollPaddingTop) || 0
        this.#pad()
        this.#aim()
        this.#onScroll()
    }

    // reflowed closes the sheet and returns to the place the reading line was at
    // before the width of the text changed: the same share of the same stretch
    // of content, or the top of the page for a line above the content.
    #reflowed(): void {
        const width = this.#content.offsetWidth
        if (!this.#place || this.#place.width === width) {
            return
        }
        this.#close()
        this.#relayout()
        const k = this.#place.index
        if (k < 0) {
            window.scrollTo({ top: 0, behavior: "instant" })
        } else {
            const starts = this.#starts()
            const bounds = this.#bounds(starts)
            const lo = bounds[k] ?? 0
            const hi = bounds[k + 1] ?? lo
            const target = lo + this.#place.share * (hi - lo)
            window.scrollTo({
                top: this.#scrollFor(target, this.#ramp(starts)),
                behavior: "instant",
            })
        }
        this.#place.width = width
        this.#onScroll()
    }

    // locate returns the place of a reading line: the index of the stretch of
    // content it is in and the share of that stretch above it. The stretches are
    // the ones bounds returns; a line above the content has index -1.
    #locate(line: number, starts: number[]): Place {
        return locateInBounds(line, this.#bounds(starts))
    }

    // bounds returns the edges of the stretches of content, measured as starts
    // measures headings: its top, each heading and the end of the document.
    #bounds(starts: number[]): number[] {
        return [
            this.#readTop(this.#content),
            ...starts,
            document.documentElement.scrollHeight - this.#inset,
        ]
    }

    // starts returns, for each heading, the scroll position that brings it to
    // the top of the reading area.
    #starts(): number[] {
        return this.#headers.map((header) => this.#readTop(header))
    }

    // readTop returns the scroll position that brings el to the top of the
    // reading area.
    #readTop(el: Element): number {
        return Scroller.#pageTop(el) - this.#inset
    }

    static #pageTop(el: Element): number {
        return Math.round(el.getBoundingClientRect().top + window.scrollY)
    }

    // pad gives the document room to scroll its last headings closer to the top
    // of the reading area. Without it the headings of the last screen cannot be
    // reached, and a link to one of them lands short.
    #pad(): void {
        const last = this.#headers[this.#headers.length - 1]
        if (!last) {
            return
        }
        const top = Scroller.#pageTop(last)

        // The room already given is measured rather than remembered, because a
        // resize changes how much of it is needed.
        const given = parseFloat(getComputedStyle(this.#content).paddingBottom) || 0
        const trailing = document.documentElement.scrollHeight - given - top
        const room = Math.max(0, window.innerHeight - this.#inset - trailing) * Scroller.#tailShare
        this.#content.style.setProperty("--tail", `${room}px`)
    }

    // ramp reports where the reading line stops following the top of the
    // reading area: the scroll position that brings the last reachable heading
    // there, and the scroll left after it. Past that heading the line runs on to
    // the end of the document, so that the sections below it are reached as the
    // page bottoms out.
    #ramp(starts: number[]): Ramp {
        return computeRamp(starts, document.documentElement.scrollHeight - window.innerHeight)
    }

    // line returns the point a scroll position reads at, measured as starts
    // measures headings.
    #line(y: number, ramp: Ramp): number {
        return readingLine(y, ramp, window.innerHeight - this.#inset)
    }

    // scrollFor returns the scroll position whose reading line is at target.
    #scrollFor(target: number, ramp: Ramp): number {
        return scrollPositionFor(target, ramp, window.innerHeight - this.#inset)
    }

    // aim points each heading at the scroll position that reads as its own
    // section. For a heading that can be brought to the top of the reading area
    // that is where the browser would stop anyway; for one in the last screen it
    // is not, and the margin makes up the difference.
    #aim(): void {
        const starts = this.#starts()
        const ramp = this.#ramp(starts)

        this.#headers.forEach((header, i) => {
            const start = starts[i] ?? 0
            if (start <= ramp.from) {
                header.style.scrollMarginTop = ""
                return
            }
            // A line landing exactly on a heading is a rounding error away from
            // reading as the section before it, so aim just inside the section.
            let target = start + 2
            const nextStart = starts[i + 1]
            if (nextStart != null) {
                target = Math.min(target, nextStart - 1)
            }
            const y = this.#scrollFor(target, ramp)
            header.style.scrollMarginTop = `${Math.max(0, start - y)}px`
        })
    }

    // positionPopover places the popover flush below its trigger (the Contents
    // button when unpinned, the top bar when pinned) in browsers without CSS
    // anchor positioning.
    #positionPopover(): void {
        const current = this.#bar.querySelector<HTMLElement>(".toc-current")
        const bottom = this.#shouldPin()
            ? this.#bar.offsetHeight
            : Math.round(current?.getBoundingClientRect().bottom ?? this.#bar.offsetHeight)
        this.#aside.style.setProperty("--toc-bottom", `${bottom}px`)
    }

    // close closes the popover if it is open.
    #close(): void {
        if (this.#nav.matches(":popover-open")) {
            this.#nav.hidePopover()
        }
    }

    // crumbs returns the text of link and of each entry it is nested in,
    // outermost first.
    #crumbs(link: HTMLAnchorElement): string[] {
        const crumbs: string[] = []
        for (let li = link.closest("li"); li; li = li.parentElement?.closest("li") ?? null) {
            const text = li.querySelector(":scope > a")?.textContent
            if (text != null) {
                crumbs.unshift(text)
            }
        }
        return crumbs
    }

    #onScroll(): void {
        if (!this.#ticking) {
            requestAnimationFrame(() => this.#update())
            this.#ticking = true
        }
    }

    // shouldPin reports whether the sticky bar has reached the top of the
    // viewport. Measured from the non-sticky content below it so Safari's
    // asynchronous sticky scrolling does not transiently report an unpinned
    // position while scrolling upward.
    #shouldPin(): boolean {
        return this.#content.getBoundingClientRect().top <= this.#bar.offsetHeight + 1
    }

    #update(): void {
        // Every measurement comes before the first write, so that the frame lays
        // out once.
        const starts = this.#starts()
        const ramp = this.#ramp(starts)
        const place = this.#locate(Math.round(this.#line(window.scrollY, ramp)), starts)
        const width = this.#content.offsetWidth
        const pinned = this.#shouldPin()

        if (!this.#anchored && this.#nav.matches(":popover-open")) {
            this.#positionPopover()
        }

        // The stretch above the first heading reads as the first section.
        const i = Math.max(0, place.index - 1)
        const link = this.#tocLinks[i]
        if (!link) {
            this.#ticking = false
            return
        }

        // A width the text has not reflowed to yet is left for reflowed, which
        // needs the place the line was at before it.
        if (!this.#place || this.#place.width === width) {
            this.#place = { ...place, width }
        }

        if (i !== this.#activeIndex) {
            this.#activeIndex = i
            this.#tocLinks.forEach((l) => {
                l.classList.remove("active")
                l.removeAttribute("aria-current")
            })
            link.classList.add("active")
            link.setAttribute("aria-current", "location")
        }

        // In place below the header the bar names the list. Pinned, it names
        // the section being read, and above the first heading the article
        // title stands alone. The label is keyed by what it shows.
        const label: string | number = !pinned ? "contents" : (place.index > 0 ? i : "title")
        if (label !== this.#label) {
            this.#label = label
            const crumbs = !pinned ? ["Contents"] : (place.index > 0 ? this.#crumbs(link) : [])
            this.#path.replaceChildren(...crumbs.map((text) => {
                const crumb = document.createElement("span")
                crumb.textContent = text
                return crumb
            }))
        }

        this.#bar.classList.toggle("pinned", pinned)
        const progress = ramp.max > 0 ? clamp(window.scrollY / ramp.max) : 1
        this.#bar.style.setProperty("--progress", String(progress))
        this.#ticking = false
    }
}
