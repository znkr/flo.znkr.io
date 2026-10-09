// Entry point for /_assets/charts.js. Finds every <figure class="chart">
// element with a data-src URL, fetches its JSON chart spec, and mounts the
// corresponding chart renderer.

import { buildLogBarsPanel, buildStackedPanel, renderBars } from "./charts/bars.ts"
import { createCard, h, makeTabs, onReveal, reducedMotion, uniqueId } from "./charts/dom.ts"
import { renderLines } from "./charts/lines.ts"
import type { ChartSpec, PanelController, TabbedChartSpec } from "./charts/types.ts"

const ROW_SEL = ".chart-row[data-row-id]"

function captureRowTops(panel: HTMLElement): Map<string, number> {
    const tops = new Map<string, number>()
    for (const row of panel.querySelectorAll<HTMLElement>(ROW_SEL)) {
        if (row.dataset.rowId) tops.set(row.dataset.rowId, row.getBoundingClientRect().top)
    }
    return tops
}

function invertRows(panel: HTMLElement, prevTops: Map<string, number>): HTMLElement[] {
    const moved: HTMLElement[] = []
    for (const row of panel.querySelectorAll<HTMLElement>(ROW_SEL)) {
        const prev = row.dataset.rowId ? prevTops.get(row.dataset.rowId) : undefined
        if (prev == null) continue
        const dy = prev - row.getBoundingClientRect().top
        if (Math.abs(dy) > 0.5) {
            row.style.transition = "none"
            row.style.transform = `translateY(${dy}px)`
            moved.push(row)
        }
    }
    return moved
}

function renderTabbed(fig: HTMLElement, spec: TabbedChartSpec): void {
    const firstPanel = spec.panels[0]
    if (!firstPanel) return
    const ui = createCard(fig, spec.title)
    let activeId = firstPanel.id
    const setDetail = (nodes: Node[]) => ui.detail.replaceChildren(...nodes)

    const panelIds = spec.panels.map(() => uniqueId("chart-panel"))
    const mounted = spec.panels.map((p, i) => {
        const el = h("div", "chart-panel")
        el.id = panelIds[i] ?? ""
        el.role = "tabpanel"
        el.hidden = p.id !== activeId
        ui.body.appendChild(el)
        const ctrl: PanelController = p.type === "stacked-bars"
            ? buildStackedPanel(el, p, setDetail)
            : buildLogBarsPanel(el, p, setDetail)
        return { p, el, ctrl }
    })

    const RESET_MS = 130
    const REORDER_MS = 160
    let revealed = false
    let pendingRaf = 0
    let pendingTimer = 0

    function cancelPending(): void {
        cancelAnimationFrame(pendingRaf)
        clearTimeout(pendingTimer)
    }

    function clearRowTransforms(panel: HTMLElement): void {
        for (const row of panel.querySelectorAll<HTMLElement>(ROW_SEL)) {
            row.style.transition = ""
            row.style.transform = ""
        }
    }

    function sync(): void {
        cancelPending()
        const target = mounted.find((m) => m.p.id === activeId)
        if (!target) return

        ui.subtitle.textContent = target.p.subtitle || ""
        ui.setScale(target.ctrl.scaleBadge ?? null)
        target.ctrl.updateDetail()

        const prev = mounted.find((m) => !m.el.hidden)
        if (!revealed || reducedMotion() || !prev || prev === target) {
            for (const m of mounted) {
                m.el.hidden = m !== target
                m.el.classList.remove("is-leaving", "is-pre-reveal")
                clearRowTransforms(m.el)
            }
            return
        }

        // 1. Reset: fade out outgoing bars, values, legend, and axis.
        prev.el.classList.add("is-leaving")
        pendingTimer = setTimeout(() => {
            // 2. Reorder: swap panels with incoming data hidden and FLIP rows.
            const prevTops = captureRowTops(prev.el)
            prev.el.hidden = true
            prev.el.classList.remove("is-leaving", "is-pre-reveal")
            clearRowTransforms(prev.el)

            target.el.classList.add("is-pre-reveal")
            target.el.hidden = false
            const moved = invertRows(target.el, prevTops)
            void target.el.offsetHeight

            pendingRaf = requestAnimationFrame(() => {
                for (const row of moved) {
                    row.style.transition = ""
                    row.style.transform = ""
                }
                // 3. Reveal: sweep bars and fade in values once rows settle.
                pendingTimer = setTimeout(() => {
                    target.el.classList.remove("is-pre-reveal")
                }, moved.length > 0 ? REORDER_MS : 0)
            })
        }, RESET_MS)
    }

    const tabs = makeTabs(spec.panels, spec.tabsLabel || "View", activeId, (next) => {
        activeId = next
        sync()
    }, panelIds)
    const tabBtns = tabs.querySelectorAll<HTMLButtonElement>('[role="tab"]')
    mounted.forEach((m, i) => {
        if (tabBtns[i]?.id) m.el.setAttribute("aria-labelledby", tabBtns[i].id)
    })
    ui.controls.appendChild(tabs)
    sync()
    onReveal(ui.card, () => {
        revealed = true
        requestAnimationFrame(() => ui.card.classList.add("is-ready"))
    })
}

function mount(fig: HTMLElement, spec: ChartSpec): void {
    switch (spec.type) {
        case "bars":
            renderBars(fig, spec)
            break
        case "lines":
            renderLines(fig, spec)
            break
        case "tabs":
            renderTabbed(fig, spec)
            break
    }
}

document.addEventListener("DOMContentLoaded", () => {
    for (const fig of document.querySelectorAll<HTMLElement>("figure.chart[data-src]")) {
        const src = fig.dataset.src
        if (!src) continue
        fetch(src)
            .then((r) => (r.ok ? r.json() : null))
            .then((spec: ChartSpec | null) => {
                if (spec) mount(fig, spec)
            })
            .catch((err) => {
                console.error(`chart ${src}:`, err)
            })
    }
})
