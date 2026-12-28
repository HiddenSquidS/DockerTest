'use client'
import { useEffect } from 'react'
import { forgetCopy } from './saved-copy'

/** On the pages for signed-out people: whoever used this device before, their shifts are erased before the next sign-in. */
export function ForgetDevice() {
  useEffect(() => void forgetCopy(), [])
  return null
}
