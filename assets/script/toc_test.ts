import { clamp, computeRamp, locateInBounds, readingLine, scrollPositionFor } from "./toc.ts"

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

Deno.test("clamp restricts values to [0, 1]", () => {
    assertEq(clamp(-0.5), 0)
    assertEq(clamp(0), 0)
    assertEq(clamp(0.42), 0.42)
    assertEq(clamp(1), 1)
    assertEq(clamp(3.2), 1)
})

Deno.test("locateInBounds maps line positions to stretches", () => {
    const bounds = [100, 300, 600, 1000]

    assertEq(locateInBounds(50, bounds).index, -1)
    assertEq(locateInBounds(50, bounds).share, 0)

    const p0 = locateInBounds(200, bounds)
    assertEq(p0.index, 0)
    assertClose(p0.share, 0.5)

    const p1 = locateInBounds(300, bounds)
    assertEq(p1.index, 1)
    assertClose(p1.share, 0)

    const p2 = locateInBounds(1200, bounds)
    assertEq(p2.index, 2)
    assertClose(p2.share, 1)
})

Deno.test("locateInBounds handles zero-span bounds without NaN", () => {
    const p = locateInBounds(300, [100, 300, 300, 600])
    assertEq(p.index, 2)
    assertEq(p.share, 0)
})

Deno.test("computeRamp finds last reachable heading", () => {
    const r = computeRamp([100, 400, 900, 1400], 1000)
    assertEq(r.max, 1000)
    assertEq(r.from, 900)
    assertEq(r.span, 100)

    // Short document where no heading is <= max.
    const short = computeRamp([200, 500], 50)
    assertEq(short.from, 200)
    assertEq(short.span, -150)
})

Deno.test("readingLine and scrollPositionFor are inverses", () => {
    const ramp = computeRamp([100, 400, 900, 1400], 1000)
    const readingHeight = 600

    // Before ramp.from, reading line equals scroll position.
    assertClose(readingLine(350, ramp, readingHeight), 350)
    assertClose(scrollPositionFor(350, ramp, readingHeight), 350)

    // At ramp.max, reading line reaches bottom of viewport.
    assertClose(readingLine(1000, ramp, readingHeight), 1600)

    // Round-trip inside the ramp.
    for (const target of [900, 1050, 1250, 1599]) {
        const y = scrollPositionFor(target, ramp, readingHeight)
        assertClose(readingLine(y, ramp, readingHeight), target)
    }

    // Zero-span ramp clamps to max.
    const flat = { max: 500, from: 500, span: 0 }
    assertEq(scrollPositionFor(700, flat, readingHeight), 500)
    assertEq(readingLine(500, flat, readingHeight), 1100)
    assertEq(readingLine(499, flat, readingHeight), 499)
})
