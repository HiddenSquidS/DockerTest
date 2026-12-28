'use client'
import { useRouter } from 'next/navigation'
import { useState } from 'react'

/** Open state of a dialog. Closing it reads the page again, so that after a refused save the latest version shows. */
export function useDialog() {
  const router = useRouter()
  const [open, setOpen] = useState(false)
  const change = (next: boolean) => {
    setOpen(next)
    if (!next) router.refresh()
  }
  return { open, onOpenChange: change, close: () => change(false) }
}
