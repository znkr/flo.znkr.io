import { colorOf, fmtPct, logMinorTicks, logPct } from "./format.ts"
import {
    bindRowFocus,
    createCard,
    detailItem,
    h,
    makeBarFrame,
    makeTabs,
    onReveal,
    reducedMotion,
    tween,
} from "./dom.ts"
import type { BarFrame } from "./dom.ts"
import type { BarChartSpec, LogBarsPanelSpec, PanelController, StackedPanelSpec } from "./types.ts"

function renderTicks(
    frame: BarFrame,
    ticks: readonly number[],
    pos: (v: number) => number,
    fmt: (v: number) => string,
    opts?: { baseline?: number; minor?: readonly number[] },
): void {
    for (const v of opts?.minor ?? []) {
        const mt = h("span", "chart-bars-minor-tick")
        mt.style.left = `${pos(v)}%`
        frame.axis.appendChild(mt)
    }
    for (const tk of ticks) {
        const left = `${pos(tk)}%`
        const cls = opts?.baseline === tk ? " baseline" : ""
        const gl = h("div", "chart-bars-gline" + cls)
        gl.style.left = left
        frame.grid.appendChild(gl)

        const t = h("span", "chart-bars-tick" + cls, fmt(tk))
        t.style.left = left
        frame.axis.appendChild(t)
    }
}

// renderBars mounts a horizontal logarithmic bar chart with confidence
// intervals, optional raw-factor markers, and view tabs inside fig.
export function renderBars(fig: HTMLElement, spec: BarChartSpec): void {
    const firstView = spec.views[0]
    if (!firstView) return
    const ui = createCard(fig, spec.title)
    ui.setScale("log")
    const viewById = new Map(spec.views.map((v) => [v.id, v]))
    let mode = firstView.id
    let activeIdx = -1
    let cancelTween: (() => void) | null = null

    ui.controls.appendChild(makeTabs(spec.views, "Aggregation metric", mode, (next) => {
        mode = next
        layout(true)
    }))

    const legend = h("div", "chart-legend")
    legend.setAttribute("aria-hidden", "true")
    const rawLegend = h(
        "span",
        "chart-legend-item",
        h("span", "chart-leg-diamond"),
        "Untrimmed raw factor",
    )
    legend.append(
        h("span", "chart-legend-item", h("span", "chart-leg-baseline"), "znkr baseline (1.0×)"),
        h("span", "chart-legend-item", h("span", "chart-leg-ci"), "95% commit-cluster CI"),
        rawLegend,
    )
    ui.body.appendChild(legend)

    const pct = (v: number) => logPct(v, spec.domain.min, spec.domain.max)
    const frame = makeBarFrame(ui.body, undefined, "13.2rem")
    renderTicks(frame, spec.ticks, pct, (t) => `${t}×`, {
        baseline: 1,
        minor: logMinorTicks(spec.domain.min, spec.domain.max, spec.ticks),
    })

    const rows = spec.rows.map((d, i) => {
        const row = h("div", "chart-row")
        row.role = "listitem"
        row.tabIndex = 0
        row.style.setProperty("--bar-color", colorOf(d.color))
        row.style.setProperty("--stagger", `${i * 28}ms`)

        const track = h("div", "chart-row-track")
        const bar = h("div", "chart-bar")
        const ci = h(
            "div",
            "chart-ci",
            h("span", "chart-ci-line"),
            h("span", "chart-ci-cap l"),
            h("span", "chart-ci-cap r"),
        )
        const diamond = h("div", "chart-diamond")

        const valMain = h("span", "chart-val-main")
        const valCi = h("span", "chart-val-sub")
        const valExtra = h("span", "chart-val-extra")
        const val = h("div", "chart-row-value", valMain, valCi, valExtra)

        track.append(bar, ci, diamond)
        row.append(h("div", "chart-row-label", d.name), track, val)
        frame.body.appendChild(row)

        const init = d.values[mode] ?? d.values.p995
        return {
            d,
            row,
            bar,
            ci,
            diamond,
            valMain,
            valCi,
            valExtra,
            curVal: init.val,
            curHw: init.hw,
        }
    })

    function renderDetail(): void {
        const view = viewById.get(mode)
        const d = activeIdx >= 0 ? spec.rows[activeIdx] : undefined
        if (!d) {
            ui.detail.replaceChildren(h("span", "chart-detail-hint", view?.hint ?? ""))
            return
        }
        const p = d.values.p995
        const g = d.values.gm
        const sq = h("span", "chart-detail-sq")
        sq.style.background = colorOf(d.color)
        ui.detail.replaceChildren(
            h("span", "chart-detail-head", sq, d.name),
            detailItem(
                "p99.5: ",
                `${p.val.toFixed(2)}×`,
                ` [${p.lo.toFixed(2)}×, ${p.hi.toFixed(2)}×]`,
            ),
            detailItem("raw: ", `${p.raw.toFixed(2)}×`),
            detailItem(
                "File GM: ",
                `${g.val.toFixed(2)}×`,
                ` [${g.lo.toFixed(2)}×, ${g.hi.toFixed(2)}×]`,
            ),
            detailItem("p99.5 total: ", d.p995Total),
        )
    }

    bindRowFocus(frame.body, rows.map((r) => r.row), (idx) => {
        activeIdx = idx
        renderDetail()
    })

    function layout(animate: boolean): void {
        const view = viewById.get(mode)
        if (!view) return

        ui.subtitle.textContent = view.subtitle
        frame.caption.textContent = view.caption
        rawLegend.classList.toggle("is-hidden", !view.showRaw)
        renderDetail()

        const targets = rows.map((r) => {
            const m = r.d.values[mode] ?? r.d.values.p995
            const raw = r.d.values.p995.raw
            r.bar.style.width = `${pct(m.val)}%`
            r.ci.style.left = `${pct(m.lo)}%`
            r.ci.style.width = `${Math.max(0.25, pct(m.hi) - pct(m.lo))}%`
            r.diamond.style.left = `${pct(raw)}%`
            r.diamond.classList.toggle("visible", Boolean(view.showRaw))

            const showRawNote = Boolean(view.showRaw) && m.val > 0 &&
                Math.abs(raw - m.val) / m.val >= 0.025
            r.valExtra.textContent = showRawNote ? `[raw ${raw.toFixed(1)}×]` : ""
            r.row.setAttribute(
                "aria-label",
                `${r.d.name}: ${m.val.toFixed(2)}×, 95% CI ${m.lo.toFixed(2)}× to ${
                    m.hi.toFixed(2)
                }×`,
            )
            return { r, fromVal: r.curVal, toVal: m.val, fromHw: r.curHw, toHw: m.hw }
        })

        cancelTween?.()
        const applyNums = (e: number) => {
            for (const t of targets) {
                t.r.curVal = t.fromVal + (t.toVal - t.fromVal) * e
                t.r.curHw = t.fromHw + (t.toHw - t.fromHw) * e
                t.r.valMain.textContent = `${t.r.curVal.toFixed(2)}×`
                t.r.valCi.textContent = ` (±${t.r.curHw.toFixed(1)}%)`
            }
        }
        if (!animate || reducedMotion()) {
            applyNums(1)
        } else {
            cancelTween = tween(320, applyNums)
        }
    }

    layout(false)
    onReveal(ui.card, () => requestAnimationFrame(() => ui.card.classList.add("is-ready")))
}

// buildStackedPanel renders a horizontal stacked-bar panel into container and
// returns a controller whose updateDetail refreshes the shared footer.
export function buildStackedPanel(
    container: HTMLElement,
    spec: StackedPanelSpec,
    setDetail: (nodes: Node[]) => void,
): PanelController {
    let activeIdx = -1

    const legend = h("div", "chart-legend")
    legend.setAttribute("aria-hidden", "true")
    for (const b of spec.bands) {
        const swatch = h("span", "chart-leg-swatch")
        swatch.style.background = colorOf(b.color)
        legend.appendChild(h("span", "chart-legend-item", swatch, b.label))
    }
    container.appendChild(legend)

    const frame = makeBarFrame(container, "7.2rem", "11.8rem")
    frame.caption.textContent = spec.caption
    const maxPct = spec.max > 0 ? spec.max : 100
    renderTicks(frame, spec.ticks, (tk) => (tk / maxPct) * 100, (tk) => `${tk}%`)

    const rows = spec.rows.map((d, i) => {
        const nonMin = Math.max(0, 100 - d.minimal)
        const nonMinCount = d.counts[1] + d.counts[2] + d.counts[3] + d.counts[4]

        const row = h("div", "chart-row stacked")
        row.role = "listitem"
        row.tabIndex = 0
        row.dataset.rowId = d.id
        row.style.setProperty("--stagger", `${i * 35}ms`)

        const track = h("div", "chart-row-track")
        const stack = h("div", "chart-stack")
        stack.style.width = `${Math.max(0.5, (nonMin / maxPct) * 100)}%`

        if (nonMin > 0) {
            spec.bands.forEach((b, bi) => {
                const bandVal = d.bands[bi] ?? 0
                if (bandVal <= 0) return
                const seg = h("div", "chart-seg")
                seg.style.width = `${(bandVal / nonMin) * 100}%`
                seg.style.background = colorOf(b.color)
                stack.appendChild(seg)
            })
        }

        const val = h(
            "div",
            "chart-row-value",
            h("span", "chart-val-main", `${nonMin.toFixed(2)}%`),
            " ",
            h("span", "chart-val-sub", `(${nonMinCount.toLocaleString()} files)`),
        )

        track.append(stack)
        row.append(h("div", "chart-row-label", d.id), track, val)
        frame.body.appendChild(row)
        row.setAttribute(
            "aria-label",
            `${d.id}: ${nonMin.toFixed(2)}% non-minimal (${nonMinCount.toLocaleString()} files)`,
        )
        return row
    })

    function updateDetail(): void {
        const d = activeIdx >= 0 ? spec.rows[activeIdx] : undefined
        if (!d) {
            setDetail([h("span", "chart-detail-hint", spec.hint)])
            return
        }
        const [cMin, cLt1, c1_5, c5_10, cGe10] = d.counts
        const dot = h("span", "chart-detail-dot")
        dot.style.background = colorOf(d.color)
        setDetail([
            h("span", "chart-detail-head", dot, d.id),
            detailItem("minimal: ", cMin.toLocaleString(), ` (${d.minimal.toFixed(2)}%)`),
            detailItem("<1%: ", cLt1.toLocaleString()),
            detailItem("1–5%: ", c1_5.toLocaleString()),
            detailItem("5–10%: ", c5_10.toLocaleString()),
            detailItem("≥10%: ", cGe10.toLocaleString()),
            detailItem("agg: ", `+${fmtPct(d.agg)}`),
            detailItem("p99: ", `+${fmtPct(d.p99)}`),
            detailItem("max: ", `+${fmtPct(d.max)}`),
        ])
    }

    bindRowFocus(frame.body, rows, (idx) => {
        activeIdx = idx
        updateDetail()
    })

    updateDetail()
    return { updateDetail }
}

// buildLogBarsPanel renders a horizontal logarithmic bar panel with optional
// worst-case diamond markers into container and returns a PanelController.
export function buildLogBarsPanel(
    container: HTMLElement,
    spec: LogBarsPanelSpec,
    setDetail: (nodes: Node[]) => void,
): PanelController {
    let activeIdx = -1

    const legend = h("div", "chart-legend")
    legend.setAttribute("aria-hidden", "true")
    legend.appendChild(h("span", "chart-legend-item", h("span", "chart-leg-bar"), spec.barLegend))
    if (spec.markerLegend) {
        legend.appendChild(
            h("span", "chart-legend-item", h("span", "chart-leg-diamond"), spec.markerLegend),
        )
    }
    container.appendChild(legend)

    const frame = makeBarFrame(container, "7.2rem", "11.8rem")
    frame.caption.textContent = spec.caption
    const pct = (v: number) => logPct(v, spec.domain.min, spec.domain.max)
    renderTicks(
        frame,
        spec.ticks,
        pct,
        (tk) => (tk >= 1000 ? `${tk.toLocaleString("en-US")}%` : `${tk}%`),
        { minor: logMinorTicks(spec.domain.min, spec.domain.max, spec.ticks) },
    )

    const rows = spec.rows.map((d, i) => {
        const row = h("div", "chart-row")
        row.role = "listitem"
        row.tabIndex = 0
        row.dataset.rowId = d.id
        row.style.setProperty("--bar-color", colorOf(d.color))
        row.style.setProperty("--stagger", `${i * 35}ms`)

        const track = h("div", "chart-row-track")
        const barW = Math.max(0.5, pct(d.val))
        const bar = h("div", "chart-bar")
        bar.style.width = `${barW}%`
        track.appendChild(bar)

        if (d.max != null && d.max > 0) {
            const maxX = pct(d.max)
            if (maxX > barW) {
                const whisker = h("div", "chart-whisker")
                whisker.style.left = `${barW}%`
                whisker.style.width = `${maxX - barW}%`
                track.appendChild(whisker)
            }
            const diamond = h("div", "chart-diamond visible")
            diamond.style.left = `${maxX}%`
            track.appendChild(diamond)
        }

        const valParts: (Node | string)[] = [h("span", "chart-val-main", `+${fmtPct(d.val)}`)]
        if (d.max != null) {
            valParts.push(" ", h("span", "chart-val-sub", `(max +${fmtPct(d.max)})`))
        }
        const val = h("div", "chart-row-value", ...valParts)

        row.append(h("div", "chart-row-label", d.id), track, val)
        frame.body.appendChild(row)
        row.setAttribute(
            "aria-label",
            d.max != null
                ? `${d.id}: +${fmtPct(d.val)} aggregate excess, worst file +${fmtPct(d.max)}`
                : `${d.id}: +${fmtPct(d.val)} aggregate excess`,
        )
        return row
    })

    function updateDetail(): void {
        const d = activeIdx >= 0 ? spec.rows[activeIdx] : undefined
        if (!d) {
            setDetail([h("span", "chart-detail-hint", spec.hint)])
            return
        }
        const dot = h("span", "chart-detail-dot")
        dot.style.background = colorOf(d.color)
        const items: Node[] = [
            h("span", "chart-detail-head", dot, d.id),
            detailItem("agg: ", `+${fmtPct(d.val)}`),
        ]
        if (d.p99 != null) items.push(detailItem("p99: ", `+${fmtPct(d.p99)}`))
        if (d.max != null) items.push(detailItem("max: ", `+${fmtPct(d.max)}`))
        if (d.nonMinCount != null && d.minimal != null) {
            const nonMinPct = Math.max(0, 100 - d.minimal)
            items.push(
                detailItem(
                    "non-minimal: ",
                    d.nonMinCount.toLocaleString(),
                    ` (${nonMinPct.toFixed(2)}%)`,
                ),
            )
        }
        setDetail(items)
    }

    bindRowFocus(frame.body, rows, (idx) => {
        activeIdx = idx
        updateDetail()
    })

    updateDetail()
    return { updateDetail, scaleBadge: "log" }
}
