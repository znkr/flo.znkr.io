// JSON specification types consumed by the chart renderers in charts/.
// Each #chart(src) figure fetches src as JSON decoded to a ChartSpec,
// discriminated by its top-level "type" field:
//   - "bars": horizontal logarithmic bar chart with confidence intervals
//   - "lines": interactive SVG line chart (single view or tabbed views)
//   - "tabs": multi-panel card switching between stacked-bar and line panels
//
// Color fields accept either a token name defined in charts/tokens.css (such as
// "blue" or "band1", resolved to var(--chart-<name>)) or a literal hex/var(...)
// value.

export type AxisFormat = "x" | "pct" | "bytes" | "time" | "throughput"
export type YScale = "log" | "linear"

export interface TabOption {
    id: string
    label: string
}

export interface TabGroup {
    key: string
    label: string
    options: TabOption[]
}

export interface BarMetric {
    val: number
    // Lower and upper bounds of the 95% confidence interval.
    lo: number
    hi: number
    // Relative half-width of the confidence interval in percent.
    hw: number
    // Untrimmed raw factor, shown as a diamond marker when BarView.showRaw is true.
    raw?: number
}

export interface BarRow {
    name: string
    color: string
    p995Total: string
    values: {
        p995: BarMetric & { raw: number }
        gm: BarMetric
        [key: string]: BarMetric
    }
}

export interface BarView {
    id: string
    label: string
    subtitle: string
    caption: string
    hint: string
    showRaw?: boolean
}

export interface BarChartSpec {
    type: "bars"
    title: string
    domain: {
        min: number
        max: number
    }
    ticks: number[]
    views: BarView[]
    rows: BarRow[]
}

export interface Padding {
    top: number
    right: number
    bottom: number
    left: number
}

export type XTick = number | { v: number; label: string }

export interface XAxisConfig {
    min: number
    max: number
    ticks: XTick[]
    format?: AxisFormat
    baseline?: number
    label: string
}

export interface YAxisConfig {
    scale: YScale
    min?: number
    max: number
    ticks: number[]
    format?: AxisFormat
    // Optional tick value highlighted with a dashed median reference line.
    medianLine?: number
    label: string
}

// DiagonalRef draws a constant-rate reference line y = x / rate across a
// log-log plot, labeled at fraction t along the visible segment with vertical
// text offset dy (in SVG user units).
export interface DiagonalRef {
    rate: number
    label: string
    t: number
    dy: number
}

export interface SeriesMeta {
    id: string
    color: string
    // Optional SVG stroke-dasharray (for example "5 3").
    dash?: string
}

export interface SeriesSummary {
    faster: number
    slower: number
    p10: number
    p50: number
    p90: number
}

export interface LineView {
    subtitle?: string
    hint?: string
    y: YAxisConfig
    diagonalRefs?: DiagonalRef[]
    // Series values keyed by SeriesMeta.id, parallel to LineChartSpec.xs.
    // Null entries create gaps in the line.
    data: Record<string, (number | null)[]>
    // Per-series hover summaries shown when a legend chip is focused or pinned.
    summary?: Record<string, SeriesSummary>
}

export interface LineChartSpec {
    type: "lines"
    title: string
    ariaLabel?: string
    // Selects the footer detail formatter:
    //   - "cdf": share of files faster than the hovered x threshold
    //   - "scaling": bin range, count, throughput/runtime, and ratio vs series[0]
    detailMode: "cdf" | "scaling"
    // Whether to draw point markers on every sample (defaults to true).
    dots?: boolean
    width?: number
    height?: number
    pad?: Padding
    // When set, shades x < 1 with this label.
    slowerRegion?: string
    xs: number[]
    // Bin edges (length xs.length + 1) used by detailMode "scaling".
    edges?: number[]
    // Sample counts per x bin, parallel to xs.
    counts?: number[]
    x: XAxisConfig
    series: SeriesMeta[]
    // Views are keyed by selected tabGroups option IDs joined with ":".
    tabGroups: TabGroup[]
    views: Record<string, LineView>
}

export interface StackedBand {
    label: string
    color: string
}

export interface StackedRow {
    id: string
    color: string
    // Percentage of inputs with minimal output (non-minimal is 100 - minimal).
    minimal: number
    // Percentage share for each band in StackedPanelSpec.bands.
    bands: number[]
    // Input counts in five buckets: [minimal, <1%, 1-5%, 5-10%, >=10%].
    counts: [number, number, number, number, number]
    agg: number
    p99: number
    max: number
}

export interface StackedPanelSpec {
    type: "stacked-bars"
    id: string
    label: string
    subtitle: string
    caption: string
    hint: string
    max: number
    ticks: number[]
    bands: StackedBand[]
    rows: StackedRow[]
}

export interface LogBarRow {
    id: string
    color: string
    // Primary bar value (aggregate excess percentage).
    val: number
    // Optional upper marker (worst-case file excess percentage), drawn as a diamond.
    max?: number
    // Optional secondary stats shown in the hover detail strip.
    p99?: number
    minimal?: number
    nonMinCount?: number
}

export interface LogBarsPanelSpec {
    type: "log-bars"
    id: string
    label: string
    subtitle: string
    caption: string
    hint: string
    domain: {
        min: number
        max: number
    }
    ticks: number[]
    barLegend: string
    markerLegend?: string
    rows: LogBarRow[]
}

export type TabPanelSpec = StackedPanelSpec | LogBarsPanelSpec

export interface TabbedChartSpec {
    type: "tabs"
    title: string
    tabsLabel?: string
    panels: TabPanelSpec[]
}

export type ChartSpec = BarChartSpec | LineChartSpec | TabbedChartSpec

// PanelController is the interface shared by panels hosted inside a tabbed
// chart card.
export interface PanelController {
    updateDetail: () => void
    scaleBadge?: string
}
