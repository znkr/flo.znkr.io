import { computePinnedTop, flipTransform } from "./zoom.ts"

function assertEq<T>(got: T, want: T, msg?: string): void {
    if (got !== want) {
        throw new Error(
            `${msg ? msg + ": " : ""}got ${JSON.stringify(got)}, want ${JSON.stringify(want)}`,
        )
    }
}

Deno.test("flipTransform computes translation and scale", () => {
    assertEq(
        flipTransform(
            { left: 100, top: 100, width: 400, height: 200 },
            { left: 200, top: 150, width: 200, height: 100 },
            "translateX(-50%) ",
        ),
        "translateX(-50%) translate(0px, 0px) scale(0.5, 0.5)",
    )
    assertEq(
        flipTransform(
            { left: 200, top: 150, width: 200, height: 100 },
            { left: 100, top: 100, width: 400, height: 200 },
        ),
        "translate(0px, 0px) scale(2, 2)",
    )
    // Scale clamps at 0.2.
    assertEq(
        flipTransform(
            { left: 0, top: 0, width: 1000, height: 1000 },
            { left: 0, top: 0, width: 50, height: 50 },
        ),
        "translate(-475px, -475px) scale(0.2, 0.2)",
    )
    // Zero-sized source rect avoids division by zero.
    assertEq(
        flipTransform(
            { left: 0, top: 0, width: 0, height: 0 },
            { left: 10, top: 20, width: 100, height: 50 },
        ),
        "translate(60px, 45px) scale(1, 1)",
    )
})

Deno.test("computePinnedTop centers overlay and enforces 20px minimum", () => {
    assertEq(computePinnedTop(1000, 600), 200)
    assertEq(computePinnedTop(500, 600), 20)
    assertEq(computePinnedTop(420, 400), 20)
})
