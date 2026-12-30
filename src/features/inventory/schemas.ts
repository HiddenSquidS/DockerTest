import { z } from 'zod'
import { text } from '@/lib/text'

// Messages are keys of inventory.problems in messages/en, for readProblem().

export const itemGroups = ['musical', 'miscellaneous'] as const
export const trackings = ['individual', 'bulk'] as const
export const conditions = ['good', 'worn', 'damaged'] as const
export const unitStatuses = ['in_service', 'out_of_service', 'retired'] as const
export type Condition = (typeof conditions)[number]

const required = (max: number, missing: string) => text(max).min(1, missing)
const optional = (max: number) => text(max).transform((v) => v || null)
/** In `was`, what a form was opened with (src/lib/unchanged.ts), a text is as it is saved. */
const saved = z.string().nullable()
/** As typed. The upper limit only catches typing errors (FR-INV-4). */
const count = z.string().trim().regex(/^\d{1,9}$/, 'count').transform(Number).refine((n) => n <= 100_000, 'count')

export const idSchema = z.object({ id: z.uuid() })

const itemDetails = z.object({
  name: required(200, 'nameMissing'),
  itemGroup: z.enum(itemGroups),
  categoryId: z.union([z.literal('').transform(() => null), z.uuid()]),
  newCategory: optional(100), // goes before categoryId
  brand: optional(200),
  model: optional(200),
  notes: optional(5000),
})
export type ItemDetailsInput = z.input<typeof itemDetails>

export const MAX_NEW_UNITS = 500
const assetLabel = required(100, 'labelMissing')
const newUnits = z.array(z.object({ assetLabel, serialNumber: optional(200) })).max(MAX_NEW_UNITS, 'tooManyLabels')

/** Yes, a second item with a name that is in the inventory already. */
const sameName = z.boolean().optional()

export const newItemSchema = z.discriminatedUnion('tracking', [
  itemDetails.extend({ tracking: z.literal('individual'), units: newUnits.optional(), sameName }),
  itemDetails.extend({ tracking: z.literal('bulk'), quantity: count, sameName }),
])
export const editItemSchema = itemDetails.extend({
  ...idSchema.shape,
  was: z.object({ name: z.string(), itemGroup: z.enum(itemGroups), categoryId: saved, brand: saved, model: saved, notes: saved }),
})
export const setCountSchema = idSchema.extend({ quantity: count, oldQuantity: z.number().int().min(0).max(100_000) })
export const changeTrackingSchema = z.discriminatedUnion('tracking', [
  idSchema.extend({ tracking: z.literal('individual') }),
  idSchema.extend({ tracking: z.literal('bulk'), quantity: count }),
])

const condition = z.enum(conditions)
export const addUnitsSchema = z.object({ itemId: z.uuid(), units: newUnits.min(1, 'noLabels') })
export const editUnitSchema = idSchema.extend({
  assetLabel, serialNumber: optional(200), condition, notes: optional(5000),
  was: z.object({ assetLabel: z.string(), serialNumber: saved, condition, notes: saved }),
})
const service = idSchema.extend({ condition, was: z.object({ status: z.enum(unitStatuses), condition, notes: saved }) })
export const outOfServiceSchema = service.extend({ notes: required(5000, 'noteMissing') })
export const returnToServiceSchema = service.extend({ notes: optional(5000) })

export const newCategorySchema = z.object({ name: required(100, 'categoryMissing') })
export const renameCategorySchema = newCategorySchema.extend(idSchema.shape)

/** The filters of the list, as they stand in the address. Anything unknown counts as not set. */
export const itemFilterSchema = z.object({
  q: text(200).catch(''),
  group: z.enum(itemGroups).optional().catch(undefined),
  category: z.uuid().optional().catch(undefined),
  status: z.enum(unitStatuses).optional().catch(undefined),
  archived: z.literal('1').optional().catch(undefined),
  page: z.coerce.number().int().min(1).max(100_000).catch(1),
})
export type ItemFilter = z.output<typeof itemFilterSchema>
