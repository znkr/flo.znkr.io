// DOM, SVG, animation, and shared chrome helpers for chart renderers.

import type { TabOption } from "./types.ts"
import { ICON_EXPAND, toggleZoom } from "./zoom.ts"

const NS = "http://www.w3.org/2000/svg"

// reducedMotion reports whether the user prefers reduced motion.
export function reducedMotion(): boolean {
    return window.matchMedia("(prefers-reduced-motion: reduce)").matches
}

// svgEl creates an SVG element with the given attributes.
export function svgEl<K extends keyof SVGElementTagNameMap>(
    tag: K,
    attrs: Record<string, string | number> = {},
): SVGElementTagNameMap[K] {
    const node = document.createElementNS(NS, tag)
    for (const [k, v] of Object.entries(attrs)) {
        node.setAttribute(k, String(v))
    }
    return node
}

// h creates an HTML element with an optional class name and child nodes or
// text strings.
export function h<K extends keyof HTMLElementTagNameMap>(
    tag: K,
    cls?: string,
    ...children: (Node | string)[]
): HTMLElementTagNameMap[K] {
    const el = document.createElement(tag)
    if (cls) el.className = cls
    if (children.length > 0) el.append(...children)
    return el
}

// detailItem builds a single "label: value [extra]" footer detail entry.
export function detailItem(
    label: string,
    value: string,
    extra?: string,
): HTMLSpanElement {
    return extra
        ? h("span", "chart-detail-item", label, h("strong", undefined, value), extra)
        : h("span", "chart-detail-item", label, h("strong", undefined, value))
}

// tween runs onFrame with a cubic ease-out progress in [0, 1] over dur
// milliseconds and returns a function that cancels the animation.
export function tween(dur: number, onFrame: (eased: number) => void): () => void {
    if (dur <= 0) {
        onFrame(1)
        return () => {}
    }
    let id = 0
    const start = performance.now()
    const step = (now: number) => {
        const p = Math.max(0, Math.min(1, (now - start) / dur))
        onFrame(1 - (1 - p) ** 3)
        if (p < 1) {
            id = requestAnimationFrame(step)
        }
    }
    id = requestAnimationFrame(step)
    return () => cancelAnimationFrame(id)
}

// onReveal invokes fn once el enters the viewport, or immediately when
// IntersectionObserver is unavailable or reduced motion is requested.
export function onReveal(el: Element, fn: () => void): void {
    if (!("IntersectionObserver" in window) || reducedMotion()) {
        fn()
        return
    }
    const io = new IntersectionObserver((entries) => {
        if (entries.some((e) => e.isIntersecting)) {
            io.disconnect()
            fn()
        }
    }, { threshold: 0.15 })
    io.observe(el)
}

// drawStrokeEntrance animates solid SVG paths from zero to full length once
// and returns a cancel function that restores normal stroke styling immediately.
export function drawStrokeEntrance(paths: { el: SVGPathElement; dashed: boolean }[]): () => void {
    if (reducedMotion()) return () => {}
    const active: { el: SVGPathElement; anim: Animation }[] = []
    for (const p of paths) {
        if (p.dashed) continue
        const len = p.el.getTotalLength()
        if (len <= 0) continue
        p.el.style.strokeDasharray = `${len}`
        const anim = p.el.animate(
            [{ strokeDashoffset: len }, { strokeDashoffset: 0 }],
            { duration: 600, easing: "cubic-bezier(0.22, 1, 0.36, 1)" },
        )
        const cleanup = () => {
            p.el.style.strokeDasharray = ""
            p.el.style.strokeDashoffset = ""
        }
        anim.onfinish = cleanup
        anim.oncancel = cleanup
        active.push({ el: p.el, anim })
    }
    return () => {
        for (const item of active) {
            item.anim.cancel()
        }
    }
}

let nextId = 0

// uniqueId returns a document-unique element ID with the given prefix.
export function uniqueId(prefix: string): string {
    nextId += 1
    return `${prefix}-${nextId}`
}

// makeTabs builds an accessible segmented tablist with keyboard navigation and
// invokes onChange with the selected item's id.
export function makeTabs(
    items: readonly TabOption[],
    label: string,
    initial: string,
    onChange: (id: string) => void,
    panelIds?: readonly string[],
): HTMLDivElement {
    const wrap = h("div", "chart-tabs")
    wrap.role = "tablist"
    wrap.setAttribute("aria-label", label)
    wrap.style.setProperty("--tab-count", String(items.length))

    let idx = Math.max(0, items.findIndex((it) => it.id === initial))
    wrap.style.setProperty("--tab-idx", String(idx))

    const thumb = h("span", "chart-tab-thumb")
    thumb.setAttribute("aria-hidden", "true")
    wrap.appendChild(thumb)

    const btns = items.map((it, i) => {
        const btn = h("button", "chart-tab-btn", it.label)
        btn.type = "button"
        btn.role = "tab"
        const tabId = uniqueId("chart-tab")
        btn.id = tabId
        const panelId = panelIds?.[i]
        if (panelId) {
            btn.setAttribute("aria-controls", panelId)
        }
        btn.setAttribute("aria-selected", String(i === idx))
        btn.tabIndex = i === idx ? 0 : -1
        btn.addEventListener("click", () => select(i))
        btn.addEventListener("keydown", (e) => {
            let next = -1
            if (e.key === "ArrowLeft" || e.key === "ArrowRight") {
                const delta = e.key === "ArrowRight" ? 1 : -1
                next = (idx + delta + items.length) % items.length
            } else if (e.key === "Home") {
                next = 0
            } else if (e.key === "End") {
                next = items.length - 1
            }
            if (next >= 0) {
                e.preventDefault()
                select(next)
                btns[next]?.focus()
            }
        })
        wrap.appendChild(btn)
        return btn
    })

    function select(next: number) {
        if (next === idx) return
        const item = items[next]
        if (!item) return
        idx = next
        wrap.style.setProperty("--tab-idx", String(idx))
        btns.forEach((b, i) => {
            b.setAttribute("aria-selected", String(i === idx))
            b.tabIndex = i === idx ? 0 : -1
        })
        onChange(item.id)
    }

    return wrap
}

export interface CardUI {
    card: HTMLDivElement
    subtitle: HTMLParagraphElement
    controls: HTMLDivElement
    body: HTMLDivElement
    detail: HTMLDivElement
    setScale: (label: string | null) => void
}

// createCard replaces fig's children with the shared chart card shell
// (header, controls slot, body, detail footer, and zoom button).
export function createCard(fig: HTMLElement, title: string): CardUI {
    const card = h("div", "chart-card")
    const header = h("div", "chart-header")
    const titles = h("div", "chart-titles")
    const scaleBadge = h("span", "chart-scale-badge")
    scaleBadge.setAttribute("aria-hidden", "true")
    const titleEl = h("figcaption", "chart-title", title)
    titleEl.id = uniqueId("chart-title")
    const titleRow = h("div", "chart-title-row", titleEl, scaleBadge)
    const subtitle = h("p", "chart-subtitle")
    titles.append(titleRow, subtitle)

    const controls = h("div", "chart-controls")
    header.append(titles, controls)

    const body = h("div", "chart-body")
    const footer = h("div", "chart-footer")
    const detail = h("div", "chart-detail")

    const expandBtn = h("button", "chart-expand-btn")
    expandBtn.type = "button"
    expandBtn.innerHTML = ICON_EXPAND
    expandBtn.setAttribute("aria-label", "Expand chart")
    expandBtn.title = "Expand chart"
    expandBtn.addEventListener("click", () => toggleZoom(fig))
    footer.append(detail, expandBtn)

    card.append(header, body, footer)
    fig.replaceChildren(card)
    const setScale = (label: string | null) => {
        if (label) {
            scaleBadge.textContent = label
            scaleBadge.classList.add("is-visible")
            scaleBadge.removeAttribute("aria-hidden")
        } else {
            scaleBadge.classList.remove("is-visible")
            scaleBadge.setAttribute("aria-hidden", "true")
        }
    }
    return { card, subtitle, controls, body, detail, setScale }
}

export interface BarFrame {
    plot: HTMLDivElement
    grid: HTMLDivElement
    body: HTMLDivElement
    axis: HTMLDivElement
    caption: HTMLParagraphElement
}

// makeBarFrame appends the shared grid, rows, axis, and caption container used
// by horizontal bar and stacked-bar charts.
export function makeBarFrame(
    parent: HTMLElement,
    labelWidth?: string,
    valWidth?: string,
): BarFrame {
    const plot = h("div", "chart-bars-plot")
    if (labelWidth) {
        plot.style.setProperty("--label-w", labelWidth)
    }
    if (valWidth) {
        plot.style.setProperty("--val-w", valWidth)
    }

    const grid = h("div", "chart-bars-grid")
    grid.setAttribute("aria-hidden", "true")

    const body = h("div", "chart-bars-body", grid)
    body.role = "list"

    const axis = h("div", "chart-bars-axis")
    axis.setAttribute("aria-hidden", "true")

    const caption = h("p", "chart-bars-caption")
    plot.append(body, axis, caption)
    parent.appendChild(plot)
    return { plot, grid, body, axis, caption }
}

// bindRowFocus wires pointer and keyboard focus highlighting across a list of
// bar rows and invokes onChange with the active row index (or -1 when cleared).
export function bindRowFocus(
    body: HTMLElement,
    rows: readonly HTMLElement[],
    onChange: (idx: number) => void,
): void {
    let active = -1
    let clearTimer = 0
    const setActive = (idx: number) => {
        clearTimeout(clearTimer)
        if (idx === active) return
        active = idx
        body.classList.toggle("has-focus", idx >= 0)
        rows.forEach((r, i) => r.classList.toggle("is-active", i === idx))
        onChange(idx)
    }
    const scheduleClear = () => {
        clearTimeout(clearTimer)
        clearTimer = setTimeout(() => setActive(-1), 80)
    }
    rows.forEach((row, i) => {
        row.addEventListener("pointerenter", () => setActive(i))
        row.addEventListener("focus", () => setActive(i))
        row.addEventListener("blur", scheduleClear)
    })
    body.addEventListener("pointerleave", scheduleClear)
}
