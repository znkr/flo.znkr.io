import { formatHunkHeader, scoreIndent } from "./diff.ts"

function assertEq<T>(got: T, want: T, msg?: string): void {
    if (got !== want) {
        throw new Error(
            `${msg ? msg + ": " : ""}got ${JSON.stringify(got)}, want ${JSON.stringify(want)}`,
        )
    }
}

Deno.test("scoreIndent counts leading spaces and tabs", () => {
    assertEq(scoreIndent("func main() {"), 0)
    assertEq(scoreIndent("  x := 1"), 2)
    assertEq(scoreIndent("\tx := 1"), 4)
    assertEq(scoreIndent("\t  x := 1"), 6)
    assertEq(scoreIndent("\t\treturn"), 8)
})

Deno.test("scoreIndent treats blank and whitespace-only lines as infinite", () => {
    assertEq(scoreIndent(""), Number.MAX_SAFE_INTEGER)
    assertEq(scoreIndent("   \t  \r\n"), Number.MAX_SAFE_INTEGER)
    assertEq(scoreIndent("\n"), Number.MAX_SAFE_INTEGER)
})

Deno.test("formatHunkHeader formats unified diff header", () => {
    assertEq(
        formatHunkHeader(10, 5, 12, 7, "func Diff() {"),
        "@@ -10,5 +12,7 @@ func Diff() {",
    )
    assertEq(
        formatHunkHeader(1, 3, 1, 3, ""),
        "@@ -1,3 +1,3 @@ ",
    )
})
