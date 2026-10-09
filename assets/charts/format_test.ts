import {
    colorOf,
    fmtAxisVal,
    fmtBytes,
    fmtPct,
    fmtThru,
    fmtTime,
    logMinorTicks,
    logPct,
    yNorm,
} from "./format.ts"

function assertEq<T>(got: T, want: T, msg?: string): void {
    if (got !== want) {
        throw new Error(
            `${msg ? msg + ": " : ""}got ${JSON.stringify(got)}, want ${JSON.stringify(want)}`,
        )
    }
}

function assertClose(got: number, want: number, eps = 1e-6): void {
    if (Math.abs(got - want) > eps) {
        throw new Error(`got ${got}, want ${want} (±${eps})`)
    }
}

Deno.test("colorOf maps short names to CSS variables", () => {
    assertEq(colorOf("blue"), "var(--chart-blue)")
    assertEq(colorOf("amber-dark"), "var(--chart-amber-dark)")
    assertEq(colorOf("#fff"), "#fff")
    assertEq(colorOf("var(--custom)"), "var(--custom)")
    assertEq(colorOf("foo#bar"), "var(--chart-foo#bar)")
})

Deno.test("fmtBytes formats B, KiB, and MiB", () => {
    assertEq(fmtBytes(142.1), "142 B")
    assertEq(fmtBytes(1024), "1.0 KiB")
    assertEq(fmtBytes(16384), "16 KiB")
    assertEq(fmtBytes(1048576), "1.0 MiB")
    assertEq(fmtBytes(10485760), "10 MiB")
})

Deno.test("fmtTime formats µs and ms", () => {
    assertEq(fmtTime(0.375), "0.38µs")
    assertEq(fmtTime(12.375), "12.4µs")
    assertEq(fmtTime(376.6), "377µs")
    assertEq(fmtTime(1170), "1.17ms")
    assertEq(fmtTime(14539), "14.5ms")
})

Deno.test("fmtThru formats MB/s and GB/s", () => {
    assertEq(fmtThru(78.3), "78.3 MB/s")
    assertEq(fmtThru(384), "384 MB/s")
    assertEq(fmtThru(1465), "1.47 GB/s")
    assertEq(fmtThru(68905), "68.9 GB/s")
})

Deno.test("fmtPct and fmtAxisVal", () => {
    assertEq(fmtPct(0.05), "0.05%")
    assertEq(fmtPct(15.7), "15.7%")
    assertEq(fmtPct(401.2), "401%")
    assertEq(fmtAxisVal(10, "x"), "10×")
    assertEq(fmtAxisVal(50, "pct"), "50%")
    assertEq(fmtAxisVal(1024, "bytes"), "1.0 KiB")
    assertEq(fmtAxisVal(1000, "time"), "1.00ms")
    assertEq(fmtAxisVal(1000, "throughput"), "1.00 GB/s")
    assertEq(fmtAxisVal(42), "42")
})

Deno.test("logPct and yNorm", () => {
    assertClose(logPct(1, 1, 100), 0)
    assertClose(logPct(10, 1, 100), 50)
    assertClose(logPct(100, 1, 100), 100)
    assertClose(logPct(0, 1, 100), 0)
    assertClose(logPct(10, 10, 10), 0)

    assertClose(yNorm(50, { scale: "linear", min: 0, max: 100, ticks: [], label: "" }), 0.5)
    assertClose(yNorm(50, { scale: "linear", min: 100, max: 100, ticks: [], label: "" }), 0)
    assertClose(yNorm(10, { scale: "log", min: 1, max: 100, ticks: [], label: "" }), 0.5)
    assertClose(yNorm(0, { scale: "log", min: 1, max: 100, ticks: [], label: "" }), 0)
})

Deno.test("logMinorTicks emits decade subdivisions and skips major ticks", () => {
    assertEq(JSON.stringify(logMinorTicks(1, 10, [1, 2, 5, 10])), "[3,4,6,7,8,9]")
    assertEq(
        JSON.stringify(logMinorTicks(100, 1024, [100, 1024])),
        "[200,300,400,500,600,700,800,900]",
    )
    assertEq(JSON.stringify(logMinorTicks(0, 10, [])), "[]")
    assertEq(JSON.stringify(logMinorTicks(10, 10, [])), "[]")
})
