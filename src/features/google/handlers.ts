import { headers } from 'next/headers'
import { z } from 'zod'
import { action } from '@/lib/action'
import * as service from './service'

export const disconnectGoogle = action(z.object({}), async (member) => service.disconnectGoogle(member, await headers()))
