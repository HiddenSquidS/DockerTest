import { z } from 'zod'
import { action } from '@/lib/action'
import * as service from './service'

export const disconnectGoogle = action(z.object({}), service.disconnectGoogle)
