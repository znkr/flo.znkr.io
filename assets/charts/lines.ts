import { colorOf, fmtAxisVal, fmtBytes, fmtThru, fmtTime, logMinorTicks, yNorm } from "./format.ts"
import {
    createCard,
    detailItem,
    drawStrokeEntrance,
    h,
    makeTabs,
    onReveal,
    reducedMotion,
    svgEl,
    tween,
} from "./dom.ts"
import type { LineChartSpec, LineView, YScale } from "./types.ts"

function lineScaleBadge(yScale: YScale): string {
    return yScale === "log" ? "log-log" : "log x"
}

export interface PlotPoint {
    active: boolean
    x: number
    y: number
}

// buildPathD encodes active points into an SVG path string, starting a new
// subpath after any inactive (missing) point.
export function buildPathD(pts: readonly PlotPoint[]): string {
    let d = ""
    let penDown = false
    for (const pt of pts) {
        if (pt.active) {
            d += (penDown ? " L " : (d ? " M " : "M ")) +
                `${pt.x.toFixed(1)} ${pt.y.toFixed(1)}`
            penDown = true
        } else {
            penDown = false
        }
    }
    return d
}

// nearestIndex returns the index in xs whose xPos(xs[i]) is closest to targetX,
// or -1 if xs is empty.
export function nearestIndex(
    xs: readonly number[],
    targetX: number,
    xPos: (v: number) => number,
): number {
    let best = -1
    let bestDist = Infinity
    for (let i = 0; i < xs.length; i++) {
        const xv = xs[i]
        if (xv == null) continue
        const d = Math.abs(xPos(xv) - targetX)
        if (d < bestDist) {
            bestDist = d
            best = i
        }
    }
    return best
}

// scalingRelative returns the relative factor between val and baseVal for a
// scaling detail row, or null when the denominator is not positive.
export function scalingRelative(
    val: number,
    baseVal: number,
    isThroughput: boolean,
): number | null {
    return isThroughput ? (val > 0 ? baseVal / val : null) : (baseVal > 0 ? val / baseVal : null)
}

function detailDot(color: string): HTMLSpanElement {
    const dot = h("span", "chart-detail-dot")
    dot.style.background = colorOf(color)
    return dot
}

function formatLineDetail(
    spec: LineChartSpec,
    view: LineView,
    hoverIdx: number,
    focus: string | null,
): Node[] {
    if (hoverIdx >= 0) {
        const i = hoverIdx
        if (spec.detailMode === "cdf") {
            const xv = spec.xs[i]
            if (xv != null) {
                const xStr = xv >= 10 ? `${xv.toFixed(1)}×` : `${xv.toFixed(2)}×`
                const rows = spec.series
                    .map((s) => ({ s, above: Math.max(0, 100 - (view.data[s.id]?.[i] ?? 0)) }))
                    .sort((a, b) => b.above - a.above)
                return [
                    h("span", "chart-detail-head", `≥ ${xStr} faster:`),
                    ...rows.map(({ s, above }) =>
                        h(
                            "span",
                            "chart-detail-item",
                            detailDot(s.color),
                            `${s.id}: `,
                            h("strong", undefined, `${above.toFixed(1)}%`),
                        )
                    ),
                ]
            }
        }
        if (spec.detailMode === "scaling" && spec.edges && spec.counts) {
            const edgeLo = spec.edges[i]
            const edgeHi = spec.edges[i + 1]
            const count = spec.counts[i]
            const baseSeries = spec.series[0]
            if (edgeLo != null && edgeHi != null && count != null && baseSeries) {
                const isThru = view.y.format === "throughput"
                const baseVal = view.data[baseSeries.id]?.[i] ?? 0
                const rows = spec.series.map((s) => {
                    const val = view.data[s.id]?.[i] ?? 0
                    const rel = scalingRelative(val, baseVal, isThru)
                    return { s, val, rel }
                }).sort((a, b) => isThru ? b.val - a.val : a.val - b.val)
                return [
                    h(
                        "span",
                        "chart-detail-head",
                        `${fmtBytes(edgeLo)}–${fmtBytes(edgeHi)} (n=${count.toLocaleString()})`,
                    ),
                    ...rows.map(({ s, val, rel }) => {
                        const primary = isThru ? fmtThru(val) : fmtTime(val)
                        const parts: (Node | string)[] = [
                            detailDot(s.color),
                            `${s.id}: `,
                            h("strong", undefined, primary),
                        ]
                        if (s.id !== baseSeries.id && rel != null) {
                            parts.push(" ", h("span", "chart-detail-rel", `(${rel.toFixed(1)}×)`))
                        }
                        return h("span", "chart-detail-item", ...parts)
                    }),
                ]
            }
        }
    }

    if (focus && view.summary?.[focus]) {
        const sMeta = spec.series.find((x) => x.id === focus)
        const sum = view.summary[focus]
        if (sMeta && sum) {
            return [
                h("span", "chart-detail-head", detailDot(sMeta.color), focus),
                detailItem("znkr faster: ", `${sum.faster.toFixed(2)}%`),
                detailItem("znkr slower: ", `${sum.slower.toFixed(2)}%`),
                detailItem("p10: ", `${sum.p10.toFixed(2)}×`),
                detailItem("median: ", `${sum.p50.toFixed(2)}×`),
                detailItem("p90: ", `${sum.p90.toFixed(2)}×`),
            ]
        }
    }

    return [h("span", "chart-detail-hint", view.hint || "")]
}

// renderLines mounts a tabbed interactive SVG line chart card inside fig.
export function renderLines(fig: HTMLElement, spec: LineChartSpec): void {
    const ui = createCard(fig, spec.title)
    let hoverIdx = -1
    let hoverVar: string | null = null
    let pinnedVar: string | null = null
    let cancelTween: (() => void) | null = null
    let cancelEntrance: (() => void) | null = null
    let refRaf = 0

    const state: Record<string, string> = Object.fromEntries(
        spec.tabGroups.map((g) => [g.key, g.options[0]?.id ?? ""]),
    )

    function getView(): LineView {
        const key = spec.tabGroups.map((g) => state[g.key] ?? "").join(":")
        const view = spec.views[key] ?? Object.values(spec.views)[0]
        if (!view) {
            throw new Error("LineChartSpec requires at least one view")
        }
        return view
    }

    const chipsWrap = h("div", "chart-chips")
    chipsWrap.role = "group"
    chipsWrap.setAttribute("aria-label", "Highlight engine")
    let chipClearTimer = 0
    const setHoverVar = (id: string | null) => {
        clearTimeout(chipClearTimer)
        if (hoverVar === id) return
        hoverVar = id
        syncFocus()
        updateDetail()
    }
    const scheduleChipClear = () => {
        clearTimeout(chipClearTimer)
        chipClearTimer = setTimeout(() => setHoverVar(null), 80)
    }
    chipsWrap.addEventListener("pointerleave", scheduleChipClear)
    const chips = spec.series.map((s) => {
        const swatch = h("span", s.dash ? "chart-chip-swatch dashed" : "chart-chip-swatch")
        const c = colorOf(s.color)
        if (s.dash) {
            swatch.style.color = c
        } else {
            swatch.style.background = c
        }
        const btn = h("button", "chart-chip", swatch, s.id)
        btn.type = "button"
        btn.setAttribute("aria-pressed", "false")
        btn.addEventListener("pointerenter", () => setHoverVar(s.id))
        btn.addEventListener("focus", () => setHoverVar(s.id))
        btn.addEventListener("blur", scheduleChipClear)
        btn.addEventListener("click", () => {
            pinnedVar = pinnedVar === s.id ? null : s.id
            syncFocus()
            updateDetail()
        })
        chipsWrap.appendChild(btn)
        return { id: s.id, btn }
    })
    ui.body.appendChild(chipsWrap)

    const W = spec.width ?? 740
    const H = spec.height ?? 325
    const PAD = spec.pad ?? { top: 14, right: 18, bottom: 54, left: 78 }
    const PW = W - PAD.left - PAD.right
    const PH = H - PAD.top - PAD.bottom

    const svg = svgEl("svg", {
        class: "chart-svg",
        viewBox: `0 0 ${W} ${H}`,
        role: "img",
        "aria-label": spec.ariaLabel || spec.title,
    })
    ui.body.appendChild(svg)

    const gBg = svgEl("g")
    const gGrid = svgEl("g")
    const gRef = svgEl("g", { class: "ref-layer is-hidden" })
    const gAxes = svgEl("g")
    const gYAxis = svgEl("g")
    const gSeries = svgEl("g")
    const gRefLabels = svgEl("g", { class: "ref-layer is-hidden" })
    const crosshair = svgEl("line", { class: "crosshair", y1: PAD.top, y2: PAD.top + PH })
    const hitRect = svgEl("rect", {
        x: PAD.left,
        y: PAD.top,
        width: PW,
        height: PH,
        fill: "transparent",
        style: "cursor: crosshair",
    })
    gAxes.appendChild(gYAxis)
    svg.append(gBg, gGrid, gRef, gAxes, crosshair, gSeries, gRefLabels, hitRect)

    function xPos(v: number): number {
        const t = (Math.log10(v) - Math.log10(spec.x.min)) /
            (Math.log10(spec.x.max) - Math.log10(spec.x.min))
        return PAD.left + Math.max(0, Math.min(1, t)) * PW
    }

    function yPosFor(view: LineView, v: number): number {
        return PAD.top + (1 - yNorm(v, view.y)) * PH
    }

    if (spec.slowerRegion) {
        const x1 = xPos(1.0)
        gBg.appendChild(svgEl("rect", {
            class: "slower-region",
            x: PAD.left,
            y: PAD.top,
            width: x1 - PAD.left,
            height: PH,
        }))
        const lbl = svgEl("text", {
            class: "region-label",
            x: (PAD.left + x1) / 2,
            y: PAD.top + 16,
            "text-anchor": "middle",
        })
        lbl.textContent = spec.slowerRegion
        gBg.appendChild(lbl)
    }

    gAxes.appendChild(
        svgEl("line", {
            class: "axis-line",
            x1: PAD.left,
            x2: PAD.left + PW,
            y1: PAD.top + PH,
            y2: PAD.top + PH,
        }),
    )
    gAxes.appendChild(
        svgEl("line", {
            class: "axis-line",
            x1: PAD.left,
            x2: PAD.left,
            y1: PAD.top,
            y2: PAD.top + PH,
        }),
    )

    const xMajorVals = spec.x.ticks.map((tk) => (typeof tk === "object" ? tk.v : tk))
    for (const mv of logMinorTicks(spec.x.min, spec.x.max, xMajorVals)) {
        const x = xPos(mv)
        gAxes.appendChild(svgEl("line", {
            class: "minor-tick",
            x1: x,
            x2: x,
            y1: PAD.top + PH,
            y2: PAD.top + PH + 3,
        }))
    }

    for (const tk of spec.x.ticks) {
        const val = typeof tk === "object" ? tk.v : tk
        const text = typeof tk === "object" ? tk.label : fmtAxisVal(val, spec.x.format)
        const isBase = spec.x.baseline != null && val === spec.x.baseline
        const x = xPos(val)
        gGrid.appendChild(svgEl("line", {
            class: isBase ? "baseline-line" : "grid-line",
            x1: x,
            x2: x,
            y1: PAD.top,
            y2: PAD.top + PH,
        }))
        gAxes.appendChild(
            svgEl("line", {
                class: "axis-line",
                x1: x,
                x2: x,
                y1: PAD.top + PH,
                y2: PAD.top + PH + 5,
            }),
        )
        const t = svgEl("text", {
            class: "axis-label" + (isBase ? " baseline" : ""),
            x,
            y: PAD.top + PH + 18,
            "text-anchor": "middle",
        })
        t.textContent = text
        gAxes.appendChild(t)
    }

    const xTitle = svgEl("text", {
        class: "axis-title",
        x: PAD.left + PW / 2,
        y: H - 8,
        "text-anchor": "middle",
    })
    xTitle.textContent = spec.x.label
    gAxes.appendChild(xTitle)

    const yTitle = svgEl("text", {
        class: "axis-title",
        x: 14,
        y: PAD.top + PH / 2,
        "text-anchor": "middle",
        transform: `rotate(-90 14 ${PAD.top + PH / 2})`,
    })
    gAxes.appendChild(yTitle)

    const showDots = spec.dots !== false
    const seriesEls = spec.series.map((s) => {
        const c = colorOf(s.color)
        const g = svgEl("g", { class: "series-group" })
        const path = svgEl("path", {
            class: "series-line",
            stroke: c,
            ...(s.dash ? { "stroke-dasharray": s.dash } : {}),
        })
        g.appendChild(path)

        let dots: SVGCircleElement[] | null = null
        let hoverDot: SVGCircleElement | null = null
        if (showDots) {
            dots = spec.xs.map(() => {
                const d = svgEl("circle", { class: "series-dot", r: 3.3, fill: c })
                g.appendChild(d)
                return d
            })
        } else {
            hoverDot = svgEl("circle", { class: "hover-dot", r: 4.5, fill: c })
            g.appendChild(hoverDot)
        }

        gSeries.appendChild(g)
        return { s, g, path, dots, hoverDot, pts: null as PlotPoint[] | null }
    })

    function syncFocus(): void {
        const focus = hoverVar || pinnedVar
        for (const it of seriesEls) {
            it.g.classList.toggle("is-focus", focus === it.s.id)
            it.g.classList.toggle("is-dim", focus != null && focus !== it.s.id)
        }
        for (const c of chips) {
            const pinned = pinnedVar === c.id
            c.btn.classList.toggle("is-pinned", pinned)
            c.btn.setAttribute("aria-pressed", String(pinned))
            c.btn.classList.toggle("is-dim", focus != null && focus !== c.id)
        }
    }

    function updateDetail(): void {
        ui.detail.replaceChildren(
            ...formatLineDetail(spec, getView(), hoverIdx, hoverVar || pinnedVar),
        )
    }

    function drawYAxis(view: LineView, animate: boolean): void {
        const yCfg = view.y
        gYAxis.replaceChildren()
        yTitle.textContent = yCfg.label

        if (yCfg.scale === "log") {
            const yMin = yCfg.min ?? 1
            for (const mv of logMinorTicks(yMin, yCfg.max, yCfg.ticks)) {
                const y = yPosFor(view, mv)
                gYAxis.appendChild(svgEl("line", {
                    class: "minor-tick",
                    x1: PAD.left - 3,
                    x2: PAD.left,
                    y1: y,
                    y2: y,
                }))
            }
        }

        for (const tk of yCfg.ticks) {
            const y = yPosFor(view, tk)
            const cls = yCfg.medianLine === tk ? "median-line" : "grid-line"
            gYAxis.appendChild(
                svgEl("line", { class: cls, x1: PAD.left, x2: PAD.left + PW, y1: y, y2: y }),
            )
            gYAxis.appendChild(
                svgEl("line", {
                    class: "axis-line",
                    x1: PAD.left - 5,
                    x2: PAD.left,
                    y1: y,
                    y2: y,
                }),
            )
            const lbl = svgEl("text", {
                class: "axis-label",
                x: PAD.left - 10,
                y: y + 3.5,
                "text-anchor": "end",
            })
            lbl.textContent = fmtAxisVal(tk, yCfg.format)
            gYAxis.appendChild(lbl)
        }

        cancelAnimationFrame(refRaf)
        const refs = view.diagonalRefs || []
        const doAnim = animate && !reducedMotion()
        if (refs.length === 0) {
            gRef.classList.add("is-hidden")
            gRefLabels.classList.add("is-hidden")
            if (!doAnim) {
                gRef.replaceChildren()
                gRefLabels.replaceChildren()
            }
            return
        }

        const wasHidden = gRef.classList.contains("is-hidden")
        gRef.replaceChildren()
        gRefLabels.replaceChildren()
        for (const r of refs) {
            const yMin = yCfg.min ?? 0.25
            const xbMin = Math.max(spec.x.min, yMin * r.rate)
            const xbMax = Math.min(spec.x.max, yCfg.max * r.rate)
            if (xbMax <= xbMin * 1.1) continue
            const p1x = xPos(xbMin)
            const p1y = yPosFor(view, xbMin / r.rate)
            const p2x = xPos(xbMax)
            const p2y = yPosFor(view, xbMax / r.rate)
            gRef.appendChild(
                svgEl("line", { class: "ref-line", x1: p1x, y1: p1y, x2: p2x, y2: p2y }),
            )

            const angle = (Math.atan2(p2y - p1y, p2x - p1x) * 180) / Math.PI
            const lx = p1x + (p2x - p1x) * r.t
            const ly = p1y + (p2y - p1y) * r.t
            const t = svgEl("text", {
                class: "ref-label",
                x: lx.toFixed(1),
                y: ly.toFixed(1),
                dy: String(r.dy),
                "text-anchor": "end",
                transform: `rotate(${angle.toFixed(2)} ${lx.toFixed(1)} ${ly.toFixed(1)})`,
            })
            t.textContent = r.label
            gRefLabels.appendChild(t)
        }
        if (doAnim && wasHidden) {
            refRaf = requestAnimationFrame(() => {
                gRef.classList.remove("is-hidden")
                gRefLabels.classList.remove("is-hidden")
            })
        } else {
            gRef.classList.remove("is-hidden")
            gRefLabels.classList.remove("is-hidden")
        }
    }

    function applyPoints(allPts: PlotPoint[][]): void {
        for (let si = 0; si < seriesEls.length; si++) {
            const item = seriesEls[si]
            const pts = allPts[si]
            if (!item || !pts) continue
            item.pts = pts
            for (let i = 0; i < pts.length; i++) {
                const pt = pts[i]
                const dot = item.dots?.[i]
                if (pt && dot) {
                    dot.style.display = pt.active ? "" : "none"
                    if (pt.active) {
                        dot.setAttribute("cx", pt.x.toFixed(1))
                        dot.setAttribute("cy", pt.y.toFixed(1))
                        dot.setAttribute("r", hoverIdx === i ? "5.2" : "3.3")
                    }
                }
            }
            item.path.setAttribute("d", buildPathD(pts))
            const hovered = hoverIdx >= 0 ? pts[hoverIdx] : undefined
            if (item.hoverDot && hovered?.active) {
                item.hoverDot.setAttribute("cx", hovered.x.toFixed(1))
                item.hoverDot.setAttribute("cy", hovered.y.toFixed(1))
            }
        }
    }

    function render(animate: boolean): void {
        cancelEntrance?.()
        cancelEntrance = null
        const view = getView()
        ui.subtitle.textContent = view.subtitle || ""
        ui.setScale(lineScaleBadge(view.y.scale))

        drawYAxis(view, animate)
        const target: PlotPoint[][] = spec.series.map((s) =>
            spec.xs.map((x, i) => {
                const yv = view.data[s.id]?.[i]
                return {
                    active: yv != null,
                    x: xPos(x),
                    y: yv != null ? yPosFor(view, yv) : PAD.top + PH,
                }
            })
        )

        const prev = seriesEls.map((it) => it.pts)
        cancelTween?.()
        if (!animate || reducedMotion() || prev.some((p) => p == null)) {
            applyPoints(target)
        } else {
            const from = prev.map((pts) => (pts ?? []).map((p) => ({ ...p })))
            cancelTween = tween(320, (e) => {
                const cur = target.map((tPts, si) =>
                    tPts.map((tp, bi) => {
                        const fp = from[si]?.[bi]
                        const y = fp?.active ? fp.y + (tp.y - fp.y) * e : tp.y
                        return { active: tp.active, x: tp.x, y }
                    })
                )
                applyPoints(cur)
            })
        }

        updateDetail()
    }

    let hoverClearTimer = 0

    function handlePointer(e: PointerEvent): void {
        clearTimeout(hoverClearTimer)
        const rect = svg.getBoundingClientRect()
        if (rect.width <= 0) return
        const mx = ((e.clientX - rect.left) / rect.width) * W
        const best = nearestIndex(spec.xs, mx, xPos)
        if (best >= 0 && best !== hoverIdx) {
            const bestX = spec.xs[best]
            if (bestX == null) return
            hoverIdx = best
            const x = xPos(bestX).toFixed(1)
            crosshair.setAttribute("x1", x)
            crosshair.setAttribute("x2", x)
            crosshair.classList.add("visible")
            seriesEls.forEach((it) => it.hoverDot?.classList.add("visible"))
            const prev = seriesEls.map((s) => s.pts)
            if (prev.every((p): p is PlotPoint[] => p != null)) applyPoints(prev)
            updateDetail()
        }
    }

    hitRect.addEventListener("pointermove", handlePointer)
    hitRect.addEventListener("pointerdown", handlePointer)
    hitRect.addEventListener("pointerleave", (e) => {
        if (e.pointerType !== "mouse") return
        clearTimeout(hoverClearTimer)
        hoverClearTimer = setTimeout(() => {
            hoverIdx = -1
            crosshair.classList.remove("visible")
            seriesEls.forEach((it) => it.hoverDot?.classList.remove("visible"))
            const prev = seriesEls.map((s) => s.pts)
            if (prev.every((p): p is PlotPoint[] => p != null)) applyPoints(prev)
            updateDetail()
        }, 80)
    })

    for (const g of spec.tabGroups) {
        ui.controls.appendChild(
            makeTabs(g.options, g.label, state[g.key] ?? "", (val) => {
                state[g.key] = val
                render(true)
            }),
        )
    }

    render(false)
    onReveal(ui.card, () => {
        cancelEntrance = drawStrokeEntrance(
            seriesEls.map((it) => ({ el: it.path, dashed: Boolean(it.s.dash) })),
        )
    })
}
