import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { actionsOf, BUILD_HEADER, forgetUnanswered, isUpdated, KEY_HEADER, loaded } from './send-action'

type Answer = Promise<{ ok: true; data: string; repeated?: boolean }>
type Answers = { save: (input: { n: number }, key: string) => Answer; saveFor: (input: { id: string; answer: string; asOf?: Date; allowed?: string[] }, key: string) => Answer }
const { save, saveFor } = actionsOf<Answers>('test')

const ask = vi.fn<(path: string, init: RequestInit) => Promise<Response>>()
const key = (call: number) => (ask.mock.calls[call]![1].headers as Record<string, string>)[KEY_HEADER]
const says = (result: unknown, status = 200) => () => Promise.resolve(new Response(JSON.stringify(result), { status }))
const breaks = () => Promise.reject(new TypeError('Failed to fetch'))
const done = says({ ok: true, data: 'done' })

beforeEach(() => {
  vi.stubGlobal('fetch', ask)
  vi.stubGlobal('navigator', { onLine: true })
  vi.stubGlobal('document', { activeElement: null })
})
afterEach(() => {
  forgetUnanswered()
  ask.mockReset()
  vi.unstubAllGlobals()
})

test('a new press has a new key; only one that nobody answered is sent with the same key', async () => {
  ask.mockImplementationOnce(done).mockImplementationOnce(breaks).mockImplementationOnce(says('busy', 502)).mockImplementationOnce(says('<h1>Hotel</h1>')).mockImplementationOnce(done).mockImplementationOnce(done)
  for (const error of [undefined, 'no_answer', 'no_answer', 'no_answer', undefined, undefined])
    expect(await save({ n: 1 })).toMatchObject(error ? { ok: false, error } : { ok: true, data: 'done' })
  const [first, second, third, fourth, fifth, sixth] = [0, 1, 2, 3, 4, 5].map(key)
  expect([third, fourth, fifth]).toEqual([second, second, second])
  expect(new Set([first, second, sixth]).size).toBe(3)
})

test('other input is another press, and a refusal is an answer', async () => {
  ask.mockImplementationOnce(breaks).mockImplementationOnce(breaks).mockImplementationOnce(says({ ok: false, error: 'invalid' })).mockImplementation(done)
  for (const n of [1, 2, 2, 2]) await save({ n })
  expect(key(2)).toBe(key(1))
  expect(new Set([key(0), key(1), key(3)]).size).toBe(3)
})

const [one, two] = ['5e0c5a3e-0c1c-4f6e-9a55-000000000001', '5e0c5a3e-0c1c-4f6e-9a55-000000000002']

test('yes, no and yes again to one shift, all without an answer: the second yes is a new one', async () => {
  ask.mockImplementation(breaks)
  for (const answer of ['yes', 'no', 'yes']) await saveFor({ id: one, answer })
  expect(new Set([0, 1, 2].map(key)).size).toBe(3)
})

test('what the page has learned between two presses does not make the second a new one, and is sent', async () => {
  ask.mockImplementationOnce(breaks).mockImplementationOnce(done)
  await saveFor({ id: one, answer: 'yes', asOf: new Date(1) })
  await saveFor({ id: one, answer: 'yes', asOf: new Date(2), allowed: [`${one} ${two}`] })
  expect(key(1)).toBe(key(0))
  expect(ask.mock.calls[1]![1].body).toBe(JSON.stringify({ id: one, answer: 'yes', asOf: { $date: 2 }, allowed: [`${one} ${two}`] }))
})

test('after something else was saved, only a button that is still there sends the same key', async () => {
  const button = { isConnected: true }
  ask.mockImplementationOnce(breaks).mockImplementationOnce(done).mockImplementationOnce(breaks).mockImplementationOnce(done).mockImplementationOnce(done)
  const press = async (id: string) => {
    vi.stubGlobal('document', { activeElement: button })
    if ((await saveFor({ id, answer: 'yes' })).ok) forgetUnanswered() // as useAction() does
  }
  for (const id of [one, two, one]) await press(id)
  expect(key(2)).toBe(key(0))
  button.isConnected = false
  for (const id of [two, one]) await press(id)
  expect(key(4)).not.toBe(key(2))
})

test('on Safari where clicking a button leaves focus on document.body, saving something else forgets old unanswered keys', async () => {
  const body = { isConnected: true }
  ask.mockImplementationOnce(breaks).mockImplementationOnce(done).mockImplementationOnce(done)
  vi.stubGlobal('document', { activeElement: body, body })
  await saveFor({ id: one, answer: 'yes' })
  if ((await saveFor({ id: two, answer: 'yes' })).ok) forgetUnanswered()
  await saveFor({ id: one, answer: 'yes' })
  expect(key(2)).not.toBe(key(0))
})

test('says that something was saved before only if the person pressed again', async () => {
  const repeated = says({ ok: true, data: 'done', repeated: true })
  ask.mockImplementationOnce(repeated).mockImplementationOnce(breaks).mockImplementationOnce(repeated)
  expect(await save({ n: 1 })).toMatchObject({ repeated: false }) // the browser repeated it by itself
  await save({ n: 1 })
  expect(await save({ n: 1 })).toMatchObject({ repeated: true })
})

test('"nothing was saved" only if that is certain', async () => {
  ask.mockImplementation(breaks)
  vi.stubGlobal('navigator', { onLine: false })
  expect(await save({ n: 1 })).toEqual({ ok: false, error: 'offline' })
  vi.stubGlobal('navigator', { onLine: true })
  expect(await save({ n: 1 })).toEqual({ ok: false, error: 'no_answer' })
  vi.stubGlobal('navigator', { onLine: false })
  expect(await save({ n: 1 })).toEqual({ ok: false, error: 'no_answer' }) // the try before may have arrived
})

test('texts about saving are not for what is only looked up', async () => {
  ask.mockImplementationOnce(breaks).mockImplementationOnce(says({ ok: false, error: 'forbidden' }))
  expect(await loaded(save({ n: 1 }))).toEqual({ ok: false, error: 'not_loaded' })
  expect(await loaded(save({ n: 1 }))).toEqual({ ok: false, error: 'forbidden' })
})

test('an answer tells whether the server has another build by now; one without a word about it does not', async () => {
  vi.stubEnv('BUILD', 'one')
  const from = (build: string) => () => Promise.resolve(new Response(JSON.stringify({ ok: true, data: 'done' }), { headers: { [BUILD_HEADER]: build } }))
  for (const [answer, updated] of [[done, false], [from('one'), false], [from('two'), true], [done, true], [from('one'), false]] as const) {
    ask.mockImplementationOnce(answer)
    await save({ n: 1 })
    expect(isUpdated()).toBe(updated)
  }
  vi.unstubAllEnvs()
})
