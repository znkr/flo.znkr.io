// ThemeToggle switches between light and dark themes and keeps the button's
// accessible label in sync with the active mode. When the chosen mode matches
// the system preference, the override is cleared so future system changes
// take effect automatically.
export class ThemeToggle {
    #button: HTMLButtonElement
    #media: MediaQueryList

    constructor(button: HTMLButtonElement) {
        this.#button = button
        this.#media = window.matchMedia("(prefers-color-scheme: dark)")
        this.#sync()
        this.#button.addEventListener("click", () => this.#toggle())
        this.#media.addEventListener("change", () => this.#sync())
    }

    get #current(): "light" | "dark" {
        const saved = document.documentElement.dataset.theme
        if (saved === "light" || saved === "dark") {
            return saved
        }
        return this.#media.matches ? "dark" : "light"
    }

    #toggle(): void {
        const next = this.#current === "dark" ? "light" : "dark"
        const system = this.#media.matches ? "dark" : "light"
        if (next === system) {
            delete document.documentElement.dataset.theme
            try {
                localStorage.removeItem("theme")
            } catch {
                // ignore storage failures
            }
        } else {
            document.documentElement.dataset.theme = next
            try {
                localStorage.setItem("theme", next)
            } catch {
                // ignore storage failures
            }
        }
        this.#sync()
    }

    #sync(): void {
        const current = this.#current
        const next = current === "dark" ? "light" : "dark"
        const label = `Color theme: ${current}. Switch to ${next} mode`
        this.#button.setAttribute("aria-label", label)
        this.#button.setAttribute("title", label)
    }
}
