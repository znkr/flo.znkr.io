interface MatchGroup {
    first: HTMLTableRowElement
    last: HTMLTableRowElement
    prev: MatchGroup | null
    next: MatchGroup | null
    ctrl: HTMLTableRowElement | null
    isStart: boolean
    isEnd: boolean
}

// scoreIndent returns the leading indentation width of s (spaces = 1, tabs = 4),
// or Number.MAX_SAFE_INTEGER for blank or whitespace-only lines.
export function scoreIndent(s: string): number {
    let score = 0
    for (const c of s) {
        switch (c) {
            case " ":
                score++
                break
            case "\t":
                score += 4
                break
            case "\n":
            case "\r":
                break
            default:
                return score
        }
    }
    return Number.MAX_SAFE_INTEGER
}

// formatHunkHeader formats a unified-diff hunk header line with an optional
// enclosing block leader.
export function formatHunkHeader(
    xLineno: number,
    xLines: number,
    yLineno: number,
    yLines: number,
    leader: string,
): string {
    return `@@ -${xLineno},${xLines} +${yLineno},${yLines} @@ ${leader}`
}

// DiffTable folds runs of unchanged lines in a rendered diff table, leaving
// surrounding context rows visible and inserting controls to unfold hidden
// lines in chunks with unified-diff hunk headers.
export class DiffTable {
    static #maxContext = 3
    static #maxUnfold = 20

    #table: HTMLTableElement

    constructor(table: HTMLTableElement) {
        this.#table = table

        let prev = 0
        for (let i = 0; i < table.rows.length; i++) {
            const row = table.rows[i]
            const code = row?.querySelector<HTMLElement>(".code code")
            if (code == null) {
                continue
            }
            const ident = scoreIndent(code.textContent ?? "")
            const prevRow = i > 0 ? table.rows[i - 1] : undefined
            if (ident === Number.MAX_SAFE_INTEGER && prev === 0 && prevRow) {
                prevRow.setAttribute("data-block-end", "")
            } else if (ident > prev && prev === 0 && prevRow) {
                prevRow.setAttribute("data-block-start", "")
            }
            prev = ident
        }

        for (const group of DiffTable.#groupMatches(table)) {
            let maxContextTotal = 0
            if (!group.isStart) {
                maxContextTotal += DiffTable.#maxContext
            }
            if (!group.isEnd) {
                maxContextTotal += DiffTable.#maxContext
            }
            if (group.last.rowIndex - group.first.rowIndex < maxContextTotal + 1) {
                // Don't hide if the number of hidden rows is smaller than context rows plus 1 row
                // for the control surface.
                this.#dropGroup(group)
                continue
            }

            // Don't hide the context if there is a previous or next edit. There's generally no previous
            // or next edit if both diffed files start or end with the same rows. In those cases, we
            // don't want context and instead hide all matches.
            if (!group.isStart) {
                for (let i = 0; i < DiffTable.#maxContext; i++) {
                    group.first = group.first.nextElementSibling as HTMLTableRowElement
                }
            }
            if (!group.isEnd) {
                for (let i = 0; i < DiffTable.#maxContext; i++) {
                    group.last = group.last.previousElementSibling as HTMLTableRowElement
                }
            }
            this.#hideGroup(group)
            this.#updateGroupCtrl(group)
            this.#notify(group)
        }
    }

    static #groupMatches(table: HTMLTableElement): MatchGroup[] {
        const groups: MatchGroup[] = []
        let first: HTMLTableRowElement | null = null
        let prev: MatchGroup | null = null
        let isStart = true

        for (let i = 0; i < table.rows.length; i++) {
            const row = table.rows[i]
            if (!row) continue
            switch (row.dataset.op) {
                case "match":
                    if (first == null) {
                        first = row
                    }
                    break
                case "delete":
                case "insert":
                    if (first != null) {
                        const last = table.rows[i - 1]
                        if (last) {
                            const group: MatchGroup = {
                                first,
                                last,
                                prev,
                                next: null,
                                ctrl: null,
                                isStart,
                                isEnd: false,
                            }
                            if (prev != null) {
                                prev.next = group
                            }
                            prev = group
                            groups.push(group)
                        }
                        first = null
                    }
                    isStart = false
                    break
                default:
                    break
            }
        }

        const lastRow = table.rows[table.rows.length - 1]
        if (first != null && lastRow) {
            const group: MatchGroup = {
                first,
                last: lastRow,
                prev,
                next: null,
                ctrl: null,
                isStart,
                isEnd: true,
            }
            if (prev != null) {
                prev.next = group
            }
            groups.push(group)
        }
        return groups
    }

    #hideGroup(group: MatchGroup): void {
        let c: HTMLTableRowElement | null = group.first
        while (c != null) {
            c.style.display = "none"
            if (c === group.last) {
                break
            }
            c = c.nextElementSibling as HTMLTableRowElement | null
        }
    }

    #dropGroup(group: MatchGroup): void {
        if (group.prev != null) {
            group.prev.next = group.next
        }
        if (group.next != null) {
            group.next.prev = group.prev
        }
        if (group.ctrl != null) {
            this.#table.deleteRow(group.ctrl.rowIndex)
        }
    }

    #updateGroupCtrl(group: MatchGroup): void {
        if (group.ctrl != null) {
            this.#table.deleteRow(group.ctrl.rowIndex)
        }
        const ctrl = this.#table.insertRow(group.first.rowIndex)
        ctrl.classList.add("ctrl")
        group.ctrl = ctrl

        if (
            !group.isEnd && !group.isStart &&
            group.last.rowIndex - group.first.rowIndex <= DiffTable.#maxUnfold
        ) {
            this.#addUnfoldCell(ctrl, "unfold", "Unfold", () => this.#unfoldDown(group), 2)
        } else if (group.isStart && !group.isEnd) {
            this.#addUnfoldCell(ctrl, "unfold-up", "Unfold Up", () => this.#unfoldUp(group), 2)
        } else if (!group.isStart && group.isEnd) {
            this.#addUnfoldCell(
                ctrl,
                "unfold-down",
                "Unfold Down",
                () => this.#unfoldDown(group),
                2,
            )
        } else {
            this.#addUnfoldCell(
                ctrl,
                "unfold-down",
                "Unfold Down",
                () => this.#unfoldDown(group),
                1,
            )
            this.#addUnfoldCell(ctrl, "unfold-up", "Unfold Up", () => this.#unfoldUp(group), 1)
        }

        ctrl.insertCell()
        const code = ctrl.insertCell()
        code.classList.add("hunk-desc")
        this.#updateGroupCtrlDesc(group)
    }

    #addUnfoldCell(
        ctrl: HTMLTableRowElement,
        icon: string,
        title: string,
        onclick: () => void,
        colSpan: number,
    ): void {
        const button = document.createElement("button")
        button.type = "button"
        button.setAttribute("title", title)
        button.setAttribute("aria-label", title)
        button.classList.add("fold-button", icon)
        button.addEventListener("click", onclick)

        const cell = ctrl.insertCell()
        cell.classList.add("fold-ctrl")
        cell.colSpan = colSpan
        cell.appendChild(button)
    }

    #restoreFocus(group: MatchGroup, preferredIcon: string): void {
        const target = group.ctrl?.querySelector<HTMLButtonElement>(`.${preferredIcon}`) ??
            group.ctrl?.querySelector<HTMLButtonElement>(".fold-button") ??
            group.next?.ctrl?.querySelector<HTMLButtonElement>(".fold-button") ??
            group.prev?.ctrl?.querySelector<HTMLButtonElement>(".fold-button")
        target?.focus()
    }

    #unfoldDown(group: MatchGroup): void {
        let c: HTMLTableRowElement = group.first
        for (let i = 0; i < DiffTable.#maxUnfold; i++) {
            c.style.display = ""
            if (c === group.last) {
                break
            }
            c = c.nextElementSibling as HTMLTableRowElement
        }
        if (c === group.last) {
            c.style.display = ""
            this.#dropGroup(group)
            group.ctrl = null
        } else {
            group.first = c
            this.#updateGroupCtrl(group)
        }
        this.#notify(group)
        this.#restoreFocus(group, "unfold-down")
    }

    #unfoldUp(group: MatchGroup): void {
        let c: HTMLTableRowElement = group.last
        for (let i = 0; i < DiffTable.#maxUnfold; i++) {
            c.style.display = ""
            if (c === group.first) {
                break
            }
            c = c.previousElementSibling as HTMLTableRowElement
        }
        if (c === group.first) {
            c.style.display = ""
            this.#dropGroup(group)
            group.ctrl = null
        } else {
            group.last = c
            this.#updateGroupCtrl(group)
        }
        this.#notify(group)
        this.#restoreFocus(group, "unfold-up")
    }

    #updateGroupCtrlDesc(group: MatchGroup): void {
        let yLineno = -1
        let xLineno = -1
        let xLines = 0
        let yLines = 0

        const end = group.next?.first ?? null
        for (
            let c = group.last.nextElementSibling as HTMLTableRowElement | null;
            c != null && c !== end;
            c = c.nextElementSibling as HTMLTableRowElement | null
        ) {
            const x = Number(c.dataset.xLineno)
            if (x > 0) {
                if (xLineno < 0) xLineno = x
                xLines++
            }
            const y = Number(c.dataset.yLineno)
            if (y > 0) {
                if (yLineno < 0) yLineno = y
                yLines++
            }
        }

        let leader = ""
        for (
            let c: HTMLTableRowElement | null = group.last;
            c != null;
            c = c.previousElementSibling as HTMLTableRowElement | null
        ) {
            if (c.dataset.blockStart != null) {
                leader = c.querySelector<HTMLElement>(".code code")?.textContent ?? ""
                break
            }
            if (c.dataset.blockEnd != null) {
                break
            }
        }

        if (xLineno > 0 && yLineno > 0 && group.ctrl != null) {
            const desc = group.ctrl.getElementsByClassName("hunk-desc")[0]
            if (desc != null) {
                desc.textContent = formatHunkHeader(xLineno, xLines, yLineno, yLines, leader)
            }
        }
    }

    #notify(group: MatchGroup): void {
        if (group.prev != null) {
            this.#updateGroupCtrlDesc(group.prev)
        }
    }
}
