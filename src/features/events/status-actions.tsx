'use client'
import { useRouter } from 'next/navigation'
import { useTranslations } from 'next-intl'
import { useRef, useState, type ReactNode } from 'react'
import { DateTimeInput } from '@/components/date-time-input'
import { useLeaveQuestion } from '@/components/leave'
import { Button } from '@/components/ui/button'
import { Actions, ConfirmDialog, Dialog } from '@/components/ui/dialog'
import { Notice } from '@/components/ui/feedback'
import { Field, Textarea } from '@/components/ui/form'
import { useAction } from '@/components/use-action'
import { useIntoView } from '@/components/use-into-view'
import { OverlapList } from '@/features/event-crew/overlap-list'
import type { Overlap } from '@/features/event-crew/overlaps'
import { ClashList } from '@/features/event-gear/clash-text'
import { groupClashes } from '@/features/event-gear/groups'
import { compareLabels } from '@/features/inventory/labels'
import type { ActionResult } from '@/lib/action'
import { loaded } from '@/lib/send-action'
import { formatDateTime } from '@/lib/time'
import { callOffAction, cancelEventAction, confirmEventAction, restoreEventAction, saveNotesAction, tryCancelAction, tryConfirmAction } from './actions'
import { useDetailError } from './form-parts'
import type { CancelPreview, ConfirmPreview } from './service'
import { TellNames } from './tell-names'

export type EventRef = { id: string; version: number; name: string; status: 'tentative' | 'confirmed' | 'cancelled'; timeZone: string; closesAt: Date; calledOff: boolean; pieces: number }
const refOf = (e: EventRef) => ({ eventId: e.id, version: e.version })

/** Asks the server what an action would do, each time its dialog opens. */
function useLook<T>(run: () => Promise<ActionResult<T>>) {
  const [open, setOpen] = useState(false)
  const [seen, setSeen] = useState<ActionResult<T> | null>(null)
  const latest = useRef(0)
  const change = (next: boolean) => {
    setOpen(next)
    const mine = ++latest.current
    if (!next) return
    setSeen(null)
    void loaded(run()).then((result) => {
      if (mine === latest.current) setSeen(result)
    })
  }
  return { open, change, seen, look: seen?.ok ? seen.data : null, error: seen && !seen.ok ? seen.error : null }
}

const Looking = ({ children }: { children: ReactNode }) => <p role="status" className="py-4 text-soft">{children}</p>

export function ConfirmEvent({ event, blocked: likely }: { event: EventRef; blocked: boolean }) {
  const t = useTranslations('events')
  const common = useTranslations('common')
  const errors = useTranslations('errors')
  const view = useLook<ConfirmPreview>(() => tryConfirmAction(refOf(event)))
  const router = useRouter()
  const [late, setLate] = useState<Overlap[] | null>(null) // appeared between looking and confirming
  const save = useAction(confirmEventAction, {
    done: ({ told }) => t('confirm.done', { count: told }),
    onDone: () => view.change(false),
    onFail: ({ error }) => {
      if (error === 'gear_conflicts') router.refresh() // the page behind still says that it is ready
    },
  })
  // Gear that another event has: found while looking, or taken since then
  const taken = save.failure?.error === 'gear_conflicts' ? (save.failure.details?.clashes as ConfirmPreview['clashes']) : null
  const clashes = taken ?? view.look?.clashes ?? []
  const overlaps = late ?? view.look?.overlaps ?? []
  const blocked = clashes.length > 0
  const submit = () => save.submit({ ...refOf(event), allowed: overlaps.map((o) => o.key) })
  // A refusal with new overlaps shows them; the next press goes ahead with exactly those.
  const refused = save.failure?.error === 'overlap_needs_confirmation' ? (save.failure.details?.overlaps as Overlap[]) : null
  if (refused && refused !== late) setLate(refused)

  return (
    <>
      <Button className="shrink-0" variant={likely ? 'secondary' : 'primary'} onClick={() => { setLate(null); save.clear(); view.change(true) }}>{t('confirm.button')}</Button>
      <Dialog open={view.open} onOpenChange={view.change} title={t('confirm.title', { name: event.name })}>
        {!view.seen && <Looking>{t('told.looking')}</Looking>}
        {view.error && <Notice tone="error">{errors(view.error)}</Notice>}
        {view.look && blocked && (
          <div>
            <Notice tone="error" title={t('confirm.blockedTitle')}>{t('confirm.blockedText')}</Notice>
            <ClashList clashes={groupClashes(clashes)} event={{ ...event, confirmed: false }} className="mt-2" />
          </div>
        )}
        {view.look && !blocked && (
          <div className="grid gap-4">
            <p>{t('confirm.gear', { count: event.pieces })}</p>
            <TellNames told={view.look.told} summary={(count) => t('confirm.asked', { count })} />
            {overlaps.length > 0 && (
              <div>
                <Notice tone="warn" title={t('confirm.overlapsTitle', { count: new Set(overlaps.map((o) => o.employeeId)).size })} />
                <OverlapList overlaps={overlaps} />
              </div>
            )}
            <p className="text-soft">{t('confirm.noWayBack')}</p>
          </div>
        )}
        {save.message && !refused && !taken && <Notice tone="error" className="mt-4">{save.message}</Notice>}
        {view.look && !blocked && (
          <Actions>
            <Button busy={save.busy} onClick={submit}>{t(overlaps.length ? 'confirm.anyway' : 'confirm.button')}</Button>
            <Button variant="quiet" onClick={() => view.change(false)}>{common('keep')}</Button>
          </Actions>
        )}
      </Dialog>
    </>
  )
}

export function CancelEvent({ event }: { event: EventRef }) {
  const t = useTranslations('events')
  const errors = useTranslations('errors')
  const common = useTranslations('common')
  const view = useLook<CancelPreview>(() => tryCancelAction(refOf(event)))
  const cancelled = useAction(cancelEventAction, {
    done: ({ told }) => t('cancel.done', { count: told }),
    onDone: () => view.change(false),
  })
  const refusal = useIntoView(cancelled.failure)
  const cancel = (gearIsHere: boolean) => cancelled.submit({ ...refOf(event), gearIsHere })
  const look = view.look
  const waits = event.calledOff && look?.out.length !== 0
  const told = look && <TellNames told={look.told} summary={(count) => (event.status === 'tentative' ? t('cancel.tentative') : t('cancel.told', { count }))} />
  const callOff = look && <CallOff event={event} gearBack={look.gearBack} onDone={() => view.change(false)} />
  return (
    <>
      <Button variant="danger" onClick={() => { cancelled.clear(); view.change(true) }}>{t('page.cancel')}</Button>
      <Dialog
        open={view.open} onOpenChange={view.change} className={look?.out.length ? 'sm:w-[min(52rem,calc(100vw-2rem))]' : undefined}
        title={waits ? t('cancel.backTitle') : t('cancel.title', { name: event.name })} description={waits && event.name}
      >
        {!view.seen && <Looking>{t('told.looking')}</Looking>}
        {view.error && <Notice tone="error">{errors(view.error)}</Notice>}
        {cancelled.message && <div ref={refusal} className="mb-4 scroll-my-4"><Notice tone="error">{cancelled.message}</Notice></div>}
        {look && !look.out.length && (
          <>
            <div className="grid gap-3">
              {told}
              <p>{t('cancel.gear')} {!event.calledOff && t('cancel.restorable', { closes: formatDateTime(event.closesAt, event.timeZone) })}</p>
            </div>
            <Actions>
              <Button variant="danger" busy={cancelled.busy} onClick={() => cancel(false)}>{t('cancel.submit')}</Button>
              <Button variant="quiet" onClick={() => view.change(false)}>{common('keep')}</Button>
            </Actions>
          </>
        )}
        {look && look.out.length > 0 && (
          <div className="grid gap-4">
            {!event.calledOff && <Notice tone="warn" title={t('cancel.outTitle')}>{t('cancel.outText')}</Notice>}
            <OutList out={look.out} />
            {!event.calledOff && told}
            <div className="grid gap-4 sm:grid-cols-2 sm:gap-6">
              {!event.calledOff && callOff}
              <div className="grid content-start gap-3 border-t border-line pt-4 sm:justify-items-start">
                <h3>{t(event.calledOff ? 'cancel.back' : 'cancel.here')}</h3>
                <p className="text-soft">{t(event.calledOff ? 'cancel.backText' : 'cancel.hereText')}</p>
                <Button variant="danger" busy={cancelled.busy} onClick={() => cancel(true)}>{t('cancel.submit')}</Button>
              </div>
              {event.calledOff && callOff}
            </div>
          </div>
        )}
      </Dialog>
    </>
  )
}

const SHOWN = 6
const LABELS = 4

/** What is out, one line per item. All of it, with every label, is on the page behind the dialog. */
function OutList({ out }: { out: CancelPreview['out'] }) {
  const t = useTranslations('events.cancel')
  const items = [...new Set(out.map((o) => o.name))].map((name) => {
    const lines = out.filter((o) => o.name === name)
    const labels = lines.flatMap((o) => o.label ?? []).sort(compareLabels)
    return labels.length && labels.length <= LABELS ? `${name}: ${labels.join(', ')}` : `${name} × ${lines.reduce((sum, o) => sum + o.quantity, 0)}`
  })
  return (
    <ul className="gap-x-6 sm:columns-2">
      {items.slice(0, SHOWN).map((item) => <li key={item} className="break-inside-avoid wrap-anywhere">{item}</li>)}
      {items.length > SHOWN && <li>{t('moreOut', { count: items.length - SHOWN })}</li>}
    </ul>
  )
}

/** Calls the event off; once that is done, changes when its gear is back. */
function CallOff({ event, gearBack, onDone }: { event: EventRef; gearBack: CancelPreview['gearBack']; onDone: () => void }) {
  const t = useTranslations('events')
  const [back, setBack] = useState(gearBack)
  const { submit, busy, failure, message } = useAction(callOffAction, {
    done: ({ told }) => (event.calledOff ? t('cancel.laterDone') : t('cancel.callOffDone', { count: told })),
    onDone,
  })
  useLeaveQuestion(back, busy)
  const clashes = failure?.error === 'gear_conflicts' ? (failure.details?.clashes as ConfirmPreview['clashes']) : null
  const refusal = useIntoView(failure)
  return (
    <form className="grid content-start gap-3 border-t border-line pt-4" onSubmit={(e) => { e.preventDefault(); submit({ ...refOf(event), gearBack: back }) }}>
      <h3>{t(event.calledOff ? 'cancel.later' : 'cancel.callOff')}</h3>
      <p className="text-soft">{t(event.calledOff ? 'cancel.laterText' : 'cancel.callOffText')}</p>
      <DateTimeInput label={t('cancel.backAt')} value={back} onChange={setBack} timeZone={event.timeZone} />
      {message && (
        <div ref={refusal} className="scroll-my-4">
          <Notice tone="error">{message}</Notice>
          {clashes && <ClashList clashes={groupClashes(clashes)} event={{ ...event, confirmed: true }} />}
        </div>
      )}
      <Button type="submit" variant={event.calledOff ? 'secondary' : 'danger'} busy={busy} className="sm:justify-self-start">{t(event.calledOff ? 'cancel.laterSubmit' : 'cancel.callOffSubmit')}</Button>
    </form>
  )
}

export function RestoreEvent({ event }: { event: EventRef }) {
  const t = useTranslations('events.restore')
  const [open, setOpen] = useState(false)
  const { submit, busy, message } = useAction(restoreEventAction, { done: t('done'), onDone: () => setOpen(false) })
  return (
    <>
      <Button variant="secondary" onClick={() => setOpen(true)}>{t('button')}</Button>
      <ConfirmDialog open={open} onOpenChange={setOpen} title={t('title', { name: event.name })} confirm={t('button')} danger={false} busy={busy} onConfirm={() => submit(refOf(event))}>
        <p>{t('text')}</p>
        {message && <Notice tone="error" className="mt-4">{message}</Notice>}
      </ConfirmDialog>
    </>
  )
}

export function EditNotes({ event, notes }: { event: EventRef; notes: string | null }) {
  const t = useTranslations('events')
  const [open, setOpen] = useState(false)
  const title = t(notes ? 'page.editNotes' : 'page.addNotes')
  return (
    <Dialog open={open} onOpenChange={setOpen} title={title} trigger={<Button variant="secondary" size="small">{title}</Button>}>
      <NotesForm event={event} notes={notes ?? ''} onClose={() => setOpen(false)} />
    </Dialog>
  )
}

function NotesForm({ event, notes, onClose }: { event: EventRef; notes: string; onClose: () => void }) {
  const t = useTranslations('events')
  const common = useTranslations('common')
  const problem = useDetailError()
  const [text, setText] = useState(notes)
  const { submit, busy, failure, message } = useAction(saveNotesAction, { done: t('page.notesSaved'), onDone: onClose })
  useLeaveQuestion(text, busy)
  return (
    <form onSubmit={(e) => { e.preventDefault(); submit({ ...refOf(event), notes: text }) }}>
      <Field label={t('fields.notes')} hint={t('fields.notesHint')} error={problem(failure?.fields?.notes)}>
        {(p) => <Textarea {...p} rows={6} value={text} onChange={(e) => setText(e.target.value)} />}
      </Field>
      {message && <Notice tone="error" className="mt-4">{message}</Notice>}
      <Actions>
        <Button type="submit" busy={busy}>{common('save')}</Button>
        <Button variant="quiet" onClick={onClose}>{common('keep')}</Button>
      </Actions>
    </form>
  )
}
