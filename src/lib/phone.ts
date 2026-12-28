import { parsePhoneNumberFromString, type CountryCode } from 'libphonenumber-js'
import { AppError } from './errors'

/** "070 123 456" or "+389 70 123 456" to "+38970123456". Empty gives null; anything that is no phone number is refused. */
export function normalizePhone(input: string | null | undefined, country: string): string | null {
  const text = input?.trim()
  if (!text) return null
  const phone = parsePhoneNumberFromString(text, country as CountryCode)
  if (!phone?.isValid()) throw new AppError('phone_invalid')
  return phone.number
}

/** "+389 70 123 456", for screens */
export const formatPhone = (e164: string) => parsePhoneNumberFromString(e164)?.formatInternational() ?? e164
