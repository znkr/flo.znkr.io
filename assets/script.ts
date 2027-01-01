// Entry point for /_assets/script.js. Wires up the theme toggle, table of
// contents scroll tracker, hover footnote popovers, and foldable diff tables.

import { DiffTable } from "./script/diff.ts"
import { Footnote } from "./script/footnote.ts"
import { ThemeToggle } from "./script/theme.ts"
import { Scroller } from "./script/toc.ts"

document.addEventListener("DOMContentLoaded", main)

function main(): void {
    const toggle = document.querySelector<HTMLButtonElement>(".theme-toggle")
    if (toggle != null) {
        new ThemeToggle(toggle)
    }
    Scroller.mount()
    if (window.matchMedia("(hover: hover)").matches) {
        for (const mark of document.querySelectorAll<HTMLButtonElement>(".footnote-mark")) {
            const note = mark.popoverTargetElement
            if (note instanceof HTMLElement) {
                new Footnote(mark, note)
            }
        }
    }
    for (const table of document.querySelectorAll<HTMLTableElement>("table.code-snippet.diff")) {
        new DiffTable(table)
    }
}
