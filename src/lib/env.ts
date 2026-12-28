/** Settings from the environment, read when used: images are built without them. */
export function env(name: string): string {
  const value = process.env[name]
  if (!value) throw new Error(`Missing setting ${name}`)
  return value
}
/** Public address without a slash at the end */
export const appUrl = () => env('APP_URL').replace(/\/+$/, '')
