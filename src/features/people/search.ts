import { formatPhone } from '@/lib/phone'
import type { PersonRow } from './queries'

const digits = (text: string) => text.replace(/\D/g, '')

/** By part of the name, email or phone, however the phone number is written: "070 2" finds +38970200001. */
export function matches(person: Pick<PersonRow, 'name' | 'email' | 'phone'>, query: string): boolean {
  const q = query.trim().toLowerCase()
  if (`${person.name}\n${person.email ?? ''}\n${person.phone ? formatPhone(person.phone) : ''}`.toLowerCase().includes(q)) return true
  if (!person.phone || !/^[\d\s+()/.-]{2,}$/.test(q)) return false
  return person.phone.includes(digits(q).replace(/^0+/, ''))
}
