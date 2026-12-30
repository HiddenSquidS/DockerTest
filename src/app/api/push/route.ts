import type { z } from 'zod'
import { pushSchema } from '@/features/me/schemas'
import { removePush, savePush } from '@/features/me/service'
import { toAppError } from '@/lib/errors'
import { forOwnPages } from '@/lib/own-pages'
import type { Member } from '@/lib/permissions'
import { currentMember } from '@/lib/session'

const handler = <S extends z.ZodType>(schema: S, run: (member: Member, input: z.output<S>) => Promise<void>) =>
  forOwnPages(async (request) => {
    const member = await currentMember()
    if (!member) return new Response(null, { status: 401 })
    const input = schema.safeParse(await request.json().catch(() => null))
    if (!input.success) return new Response(null, { status: 400 })
    try {
      await run(member, input.data)
    } catch (error) {
      const { code } = toAppError(error)
      if (code !== 'not_signed_in' && code !== 'invalid') throw error
      return new Response(null, { status: code === 'invalid' ? 400 : 401 })
    }
    return new Response(null, { status: 204 })
  })

export const POST = handler(pushSchema, savePush)
export const DELETE = handler(pushSchema.pick({ endpoint: true }), (member, { endpoint }) => removePush(member, endpoint))
