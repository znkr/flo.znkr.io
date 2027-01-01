// Footnote opens a note while the pointer rests on its mark and closes it once
// the pointer has left. The mark is a button with a popovertarget, so tap,
// keyboard, Escape and dismiss are the browser's; a click made with the pointer
// is not, because on a device that hovers the note is open already.
export class Footnote {
    static #openDelay = 120
    static #closeDelay = 250

    #note: HTMLElement
    #timer: number | undefined
    #byHover = false

    constructor(mark: HTMLElement, note: HTMLElement) {
        this.#note = note
        this.#watch(mark)
        this.#watch(note)
        mark.addEventListener("click", (e) => this.#clicked(e))
        note.addEventListener("toggle", (e) => {
            if ((e as ToggleEvent).newState === "closed") {
                clearTimeout(this.#timer)
                this.#byHover = false
            }
        })
    }

    // watch opens the note while the mouse pointer is over el. The delays let
    // the pointer cross the gap between a mark and its note without closing it.
    #watch(el: HTMLElement): void {
        el.addEventListener("pointerenter", (e) => {
            if (e.pointerType !== "mouse") return
            this.#schedule(true, Footnote.#openDelay)
        })
        el.addEventListener("pointerleave", (e) => {
            if (e.pointerType !== "mouse") return
            this.#schedule(false, Footnote.#closeDelay)
        })
    }

    #schedule(show: boolean, delay: number): void {
        clearTimeout(this.#timer)
        if (!show && !this.#byHover) {
            return
        }
        this.#timer = setTimeout(() => this.#toggle(show), delay)
    }

    // toggle opens or closes the note and records whether hover opened it. A
    // note that is open already was opened from the keyboard, and closing that
    // one is the reader's to do.
    #toggle(show: boolean): void {
        if (show && this.#note.matches(":popover-open")) {
            return
        }
        this.#byHover = show
        this.#note.togglePopover(show)
    }

    // clicked drops a pointer click only when hover is already holding the
    // popover open; taps, fast clicks, and keyboard activations pass through.
    #clicked(e: MouseEvent): void {
        if (e.detail > 0 && this.#byHover && this.#note.matches(":popover-open")) {
            e.preventDefault()
        }
    }
}
