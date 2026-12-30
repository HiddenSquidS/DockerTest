'use client'
import { useEffect, useRef, useState } from 'react'
import { cleanText } from '@/lib/text'

const WAIT = 250

/**
 * A search whose text lives in the address (`shown`): while typing, `search` puts it there a moment later. Otherwise the
 * field follows the address. `stop` takes back what still waits, for a choice that brings the text along.
 */
export function useTypedSearch(shown: string, search: (text: string) => void) {
  const [typed, setTyped] = useState('')
  const [typing, setTyping] = useState(false)
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined)
  const latest = useRef(search) // another filter may have changed while it waits
  useEffect(() => {
    latest.current = search
  })
  useEffect(() => () => clearTimeout(timer.current), [])
  const stop = () => {
    clearTimeout(timer.current)
    setTyping(false)
  }
  const type = (value: string) => {
    setTyped(value)
    setTyping(true)
    clearTimeout(timer.current)
    timer.current = setTimeout(() => {
      setTyping(false)
      latest.current(cleanText(value))
    }, WAIT)
  }
  return { text: typing || cleanText(typed) === shown ? typed : shown, type, stop }
}
