/** Small notes on this device. A phone may refuse to store them (full, or blocked): the app then works on without. */
export const stored = {
  get(key: string): string | null {
    try {
      return localStorage.getItem(key)
    } catch {
      return null
    }
  },
  set(key: string, value: string) {
    try {
      localStorage.setItem(key, value)
    } catch {}
  },
  remove(key: string) {
    try {
      localStorage.removeItem(key)
    } catch {}
  },
}
