// In-page zoom overlay for chart figures with FLIP expand/collapse animations.

import { reducedMotion } from "./dom.ts"

export const ICON_EXPAND =
    '<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path class="c c-tl" d="M2.5 6V2.5H6"/><path class="c c-tr" d="M10 2.5h3.5V6"/><path class="c c-br" d="M13.5 10v3.5H10"/><path class="c c-bl" d="M6 13.5H2.5V10"/></svg>'
export const ICON_COMPRESS =
    '<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path class="c c-tl" d="M6 2.5V6H2.5"/><path class="c c-tr" d="M13.5 6H10V2.5"/><path class="c c-br" d="M10 13.5V10h3.5"/><path class="c c-bl" d="M2.5 10H6v3.5"/></svg>'

const CENTER = "translateX(-50%) translate(0px, 0px) scale(1, 1)"
const IDENTITY = "translate(0px, 0px) scale(1, 1)"

let active: HTMLElement | null = null
let placeholder: HTMLDivElement | null = null
let backdrop: HTMLDivElement | null = null
let anim: Animation | null = null
let inertSiblings: HTMLElement[] = []
let onResize: (() => void) | null = null
let closing = false
let boundEscape = false

export interface BoxRect {
    left: number
    top: number
    width: number
    height: number
}

// flipTransform returns the CSS transform that maps an element at rect from
// onto rect to. Pass prefix "translateX(-50%) " when from is fixed-centered.
export function flipTransform(from: BoxRect, to: BoxRect, prefix = ""): string {
    const dx = (to.left + to.width / 2) - (from.left + from.width / 2)
    const dy = (to.top + to.height / 2) - (from.top + from.height / 2)
    const sx = from.width > 0 ? Math.max(0.2, to.width / from.width) : 1
    const sy = from.height > 0 ? Math.max(0.2, to.height / from.height) : 1
    return `${prefix}translate(${dx}px, ${dy}px) scale(${sx}, ${sy})`
}

// computePinnedTop returns the top offset (in px, at least 20) that vertically
// centers an overlay of height rectHeight in a viewport of viewportHeight.
export function computePinnedTop(viewportHeight: number, rectHeight: number): number {
    return Math.max(20, Math.round((viewportHeight - rectHeight) / 2))
}

function setBackgroundInert(fig: HTMLElement): void {
    inertSiblings = []
    let cur: HTMLElement | null = fig
    while (cur && cur !== document.body) {
        const parent: HTMLElement | null = cur.parentElement
        if (!parent) break
        for (const child of Array.from(parent.children)) {
            if (
                child !== cur && child !== backdrop && child instanceof HTMLElement && !child.inert
            ) {
                child.inert = true
                inertSiblings.push(child)
            }
        }
        cur = parent
    }
}

function clearBackgroundInert(): void {
    for (const el of inertSiblings) {
        el.inert = false
    }
    inertSiblings = []
}

function pinOverlayGeometry(fig: HTMLElement): void {
    fig.style.top = ""
    fig.style.maxHeight = ""
    const expandedRect = fig.getBoundingClientRect()
    const pinnedTop = computePinnedTop(window.innerHeight, expandedRect.height)
    fig.style.top = `${pinnedTop}px`
    fig.style.maxHeight = `calc(100dvh - ${pinnedTop + 20}px)`
}

function syncBtn(fig: HTMLElement, expanded: boolean): void {
    const btn = fig.querySelector<HTMLButtonElement>(".chart-expand-btn")
    if (!btn) return
    btn.dataset.expanded = String(expanded)
    btn.innerHTML = expanded ? ICON_COMPRESS : ICON_EXPAND
    const label = expanded ? "Close expanded view" : "Expand chart"
    btn.setAttribute("aria-label", label)
    btn.title = label
}

function restoreInline(fig: HTMLElement): void {
    if (onResize) {
        window.removeEventListener("resize", onResize)
        onResize = null
    }
    clearBackgroundInert()
    fig.classList.remove("is-expanded")
    fig.removeAttribute("role")
    fig.removeAttribute("aria-modal")
    fig.removeAttribute("aria-labelledby")
    fig.style.top = ""
    fig.style.maxHeight = ""
    syncBtn(fig, false)
    placeholder?.remove()
    placeholder = null
    document.documentElement.classList.remove("chart-zoom-open")
}

function finishCollapse(fig: HTMLElement): void {
    anim?.cancel()
    anim = null
    if (fig.classList.contains("is-expanded")) {
        restoreInline(fig)
    }
    fig.style.position = ""
    fig.style.zIndex = ""
    backdrop?.remove()
    backdrop = null
    active = null
    closing = false
    fig.querySelector<HTMLButtonElement>(".chart-expand-btn")?.focus({ preventScroll: true })
}

function collapse(): void {
    if (!active || closing) return
    const fig = active
    closing = true
    anim?.cancel()
    anim = null

    if (reducedMotion()) {
        finishCollapse(fig)
        return
    }

    // True FLIP: switch to the final inline layout first, invert back to the
    // expanded rect, and animate to identity so the final frame has zero snap.
    const expandedRect = fig.getBoundingClientRect()
    restoreInline(fig)
    const inlineRect = fig.getBoundingClientRect()
    const start = flipTransform(inlineRect, expandedRect)

    fig.style.position = "relative"
    fig.style.zIndex = "1001"
    backdrop?.classList.remove("is-open")

    anim = fig.animate(
        [
            { transform: start },
            { transform: IDENTITY },
        ],
        { duration: 240, easing: "cubic-bezier(0.22, 1, 0.36, 1)" },
    )
    anim.onfinish = () => {
        anim = null
        finishCollapse(fig)
    }
    anim.oncancel = () => {
        if (closing && active === fig) {
            anim = null
            finishCollapse(fig)
        }
    }
}

// toggleZoom expands fig into a centered viewport overlay, or collapses it if
// it is already expanded.
export function toggleZoom(fig: HTMLElement): void {
    if (!boundEscape) {
        boundEscape = true
        window.addEventListener("keydown", (e) => {
            if (e.key === "Escape" && active) collapse()
        })
    }

    if (active === fig) {
        collapse()
        return
    }
    if (active) {
        finishCollapse(active)
    }

    const first = fig.getBoundingClientRect()
    placeholder = document.createElement("div")
    placeholder.style.height = `${first.height}px`
    placeholder.style.margin = "1.5rem 0"
    fig.parentNode?.insertBefore(placeholder, fig)

    backdrop = document.createElement("div")
    backdrop.className = "chart-backdrop"
    backdrop.addEventListener("click", collapse)
    document.body.appendChild(backdrop)

    document.documentElement.classList.add("chart-zoom-open")
    fig.classList.add("is-expanded")
    fig.setAttribute("role", "dialog")
    fig.setAttribute("aria-modal", "true")
    const titleEl = fig.querySelector<HTMLElement>(".chart-title")
    if (titleEl?.id) {
        fig.setAttribute("aria-labelledby", titleEl.id)
    }
    setBackgroundInert(fig)
    syncBtn(fig, true)
    active = fig

    // Pin top once from the initial centered height so tab switches that change
    // panel height keep the header and tab buttons stationary.
    pinOverlayGeometry(fig)
    onResize = () => pinOverlayGeometry(fig)
    window.addEventListener("resize", onResize)
    fig.querySelector<HTMLButtonElement>(".chart-expand-btn")?.focus()

    if (reducedMotion()) {
        backdrop.classList.add("is-open")
        return
    }

    const start = flipTransform(fig.getBoundingClientRect(), first, "translateX(-50%) ")
    requestAnimationFrame(() => backdrop?.classList.add("is-open"))
    anim = fig.animate(
        [
            { transform: start },
            { transform: CENTER },
        ],
        { duration: 280, easing: "cubic-bezier(0.22, 1, 0.36, 1)" },
    )
    anim.onfinish = () => {
        anim = null
    }
}
