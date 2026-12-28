import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { actionsOf, forgetUnanswered, KEY_HEADER, loaded } from './send-action'

type Answers = { save: (input: { n: number }, key: string) => Promise<{ ok: true; data: string; repeated?: boolean }> }
const { save } = actionsOf<Answers>('test')

const ask = vi.fn<(path: string, init: RequestInit) => Promise<Response>>()
const key = (call: number) => (ask.mock.calls[call]![1].headers as Record<string, string>)[KEY_HEADER]
const says = (result: unknown, status = 200) => () => Promise.resolve(new Response(JSON.stringify(result), { status }))
const breaks = () => Promise.reject(new TypeError('Failed to fetch'))
const done = says({ ok: true, data: 'done' })

beforeEach(() => {
  vi.stubGlobal('fetch', ask)
  vi.stubGlobal('navigator', { onLine: true })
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
  ask.mockImplementationOnce(breaks).mockImplementationOnce(says({ ok: false, error: 'invalid' })).mockImplementation(done)
  for (const n of [1, 2, 2, 1]) await save({ n })
  expect(new Set([key(0), key(1), key(2)]).size).toBe(3)
  expect(key(3)).toBe(key(0))
})

test('accept without an answer, decline, accept: the second yes is a new one', async () => {
  ask.mockImplementationOnce(breaks).mockImplementation(done)
  await save({ n: 1 })
  if ((await save({ n: 2 })).ok) forgetUnanswered() // as useAction() does
  await save({ n: 1 })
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
