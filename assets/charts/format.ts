// Formatting and coordinate-scaling helpers for chart axes, labels, and details.

import type { AxisFormat, YAxisConfig } from "./types.ts"

// colorOf resolves a chart color token (such as "blue") to its CSS variable,
// leaving raw hex colors and var(...) expressions unchanged.
export function colorOf(c: string): string {
    return /^(?:var\(|#)/.test(c) ? c : `var(--chart-${c})`
}

// fmtBytes formats a byte count in B, KiB, or MiB.
export function fmtBytes(b: number): string {
    if (b >= 1048576) {
        return `${(b / 1048576).toFixed(b >= 10485760 ? 0 : 1)} MiB`
    }
    if (b >= 1024) {
        return `${(b / 1024).toFixed(b >= 10240 ? 0 : 1)} KiB`
    }
    return `${Math.round(b)} B`
}

// fmtTime formats a duration in microseconds as µs or ms.
export function fmtTime(us: number): string {
    if (us >= 1000) {
        return `${(us / 1000).toFixed(us >= 10000 ? 1 : 2)}ms`
    }
    const digits = us >= 100 ? 0 : us >= 10 ? 1 : 2
    return `${us.toFixed(digits)}µs`
}

// fmtThru formats a throughput in MB/s as MB/s or GB/s.
export function fmtThru(mbs: number): string {
    if (mbs >= 1000) {
        return `${(mbs / 1000).toFixed(mbs >= 10000 ? 1 : 2)} GB/s`
    }
    return `${mbs.toFixed(mbs >= 100 ? 0 : 1)} MB/s`
}

// fmtPct formats a percentage with precision scaled to its magnitude.
export function fmtPct(v: number): string {
    if (v >= 100) return `${Math.round(v).toLocaleString("en-US")}%`
    if (v >= 10) return `${v.toFixed(1)}%`
    return `${v.toFixed(2)}%`
}

// fmtAxisVal formats a tick value according to fmt.
export function fmtAxisVal(v: number, fmt?: AxisFormat): string {
    switch (fmt) {
        case "x":
            return `${v}×`
        case "pct":
            return `${v}%`
        case "bytes":
            return fmtBytes(v)
        case "time":
            return fmtTime(v)
        case "throughput":
            return fmtThru(v)
        default:
            return String(v)
    }
}

// logPct maps v into [0, 100] on a logarithmic scale between min and max.
export function logPct(v: number, min: number, max: number): number {
    if (v <= 0 || min <= 0 || max <= min) return 0
    const lo = Math.log(min)
    const hi = Math.log(max)
    return Math.max(0, Math.min(100, ((Math.log(v) - lo) / (hi - lo)) * 100))
}

// logMinorTicks returns the logarithmic subdivision ticks (1..9 per decade)
// strictly inside (min, max), omitting any value within 6% of a major tick.
export function logMinorTicks(
    min: number,
    max: number,
    majorTicks: readonly number[],
): number[] {
    if (min <= 0 || max <= min) return []
    const loExp = Math.floor(Math.log10(min))
    const hiExp = Math.ceil(Math.log10(max))
    const out: number[] = []
    for (let exp = loExp; exp <= hiExp; exp++) {
        const base = 10 ** exp
        for (let m = 1; m <= 9; m++) {
            const v = m * base
            if (v <= min || v >= max) continue
            if (majorTicks.some((mt) => mt > 0 && Math.abs(v - mt) / v < 0.06)) continue
            out.push(v)
        }
    }
    return out
}

// yNorm maps v into [0, 1] according to cfg's scale (linear or log).
export function yNorm(v: number, cfg: YAxisConfig): number {
    if (cfg.scale === "linear") {
        const min = cfg.min ?? 0
        if (cfg.max <= min) return 0
        return Math.max(0, Math.min(1, (v - min) / (cfg.max - min)))
    }
    const min = cfg.min ?? 1
    if (v <= 0 || min <= 0 || cfg.max <= min) return 0
    const t = (Math.log10(v) - Math.log10(min)) / (Math.log10(cfg.max) - Math.log10(min))
    return Math.max(0, Math.min(1, t))
}
