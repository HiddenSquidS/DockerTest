// JSON between browser and server in which a Date stays a Date.

export const toJson = (value: unknown) =>
  JSON.stringify(value, function (this: Record<string, unknown>, key, written) {
    const at = this[key] // JSON has already made `written` a text
    return at instanceof Date ? { $date: at.getTime() } : written
  })

export const fromJson = (text: string): unknown =>
  JSON.parse(text, (_, value) => (value !== null && typeof value === 'object' && '$date' in value ? new Date(value.$date ?? NaN) : value))
