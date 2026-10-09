import { buildPathD, nearestIndex, scalingRelative } from "./lines.ts"

function assertEq<T>(got: T, want: T, msg?: string): void {
    if (got !== want) {
        throw new Error(
            `${msg ? msg + ": " : ""}got ${JSON.stringify(got)}, want ${JSON.stringify(want)}`,
        )
    }
}

Deno.test("buildPathD connects active points and breaks across inactive points", () => {
    assertEq(buildPathD([]), "")
    assertEq(
        buildPathD([
            { active: true, x: 10, y: 20 },
            { active: true, x: 30, y: 40 },
        ]),
        "M 10.0 20.0 L 30.0 40.0",
    )
    assertEq(
        buildPathD([
            { active: true, x: 10, y: 20 },
            { active: false, x: 20, y: 30 },
            { active: true, x: 30, y: 40 },
            { active: true, x: 40, y: 50 },
        ]),
        "M 10.0 20.0 M 30.0 40.0 L 40.0 50.0",
    )
    assertEq(
        buildPathD([
            { active: false, x: 10, y: 20 },
            { active: false, x: 20, y: 30 },
        ]),
        "",
    )
})

Deno.test("nearestIndex selects closest point", () => {
    const xs = [10, 20, 30, 40]
    const id = (v: number) => v * 2

    assertEq(nearestIndex(xs, 42, id), 1)
    assertEq(nearestIndex(xs, 75, id), 3)
    assertEq(nearestIndex([], 42, id), -1)
})

Deno.test("scalingRelative computes ratios and guards zero denominators", () => {
    assertEq(scalingRelative(50, 100, true), 2)
    assertEq(scalingRelative(0, 100, true), null)
    assertEq(scalingRelative(200, 100, false), 2)
    assertEq(scalingRelative(200, 0, false), null)
})
