import { z } from 'zod'

// Messages are keys of inventory.problems in messages/en.

export const itemGroups = ['musical', 'miscellaneous'] as const
export const trackings = ['individual', 'bulk'] as const
export const conditions = ['good', 'worn', 'damaged'] as const
export const unitStatuses = ['in_service', 'out_of_service', 'retired'] as const
export type Condition = (typeof conditions)[number]
export type UnitStatus = (typeof unitStatuses)[number]

const required = (max: number, missing: string) => z.string().trim().min(1, missing).max(max, 'tooLong')
const optional = (max: number) => z.string().trim().max(max, 'tooLong').transform((v) => v || null)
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

export const newItemSchema = z.discriminatedUnion('tracking', [
  itemDetails.extend({ tracking: z.literal('individual') }),
  itemDetails.extend({ tracking: z.literal('bulk'), quantity: count }),
])
export const editItemSchema = itemDetails.extend(idSchema.shape)
export const setCountSchema = idSchema.extend({ quantity: count })
export const changeTrackingSchema = z.discriminatedUnion('tracking', [
  idSchema.extend({ tracking: z.literal('individual') }),
  idSchema.extend({ tracking: z.literal('bulk'), quantity: count }),
])

export const MAX_NEW_UNITS = 500
const assetLabel = required(100, 'labelMissing')
export const addUnitsSchema = z.object({
  itemId: z.uuid(),
  units: z.array(z.object({ assetLabel, serialNumber: optional(200) })).min(1, 'noLabels').max(MAX_NEW_UNITS, 'tooManyLabels'),
})
export const editUnitSchema = idSchema.extend({ assetLabel, serialNumber: optional(200), condition: z.enum(conditions), notes: optional(5000) })
export const outOfServiceSchema = idSchema.extend({ condition: z.enum(conditions), notes: required(5000, 'noteMissing') })
export const returnToServiceSchema = idSchema.extend({ condition: z.enum(conditions), notes: optional(5000) })

export const newCategorySchema = z.object({ name: required(100, 'categoryMissing') })
export const renameCategorySchema = newCategorySchema.extend(idSchema.shape)

/** The filters of the list, as they stand in the address. Anything unknown counts as not set. */
export const itemFilterSchema = z.object({
  q: z.string().trim().max(200).catch(''),
  group: z.enum(itemGroups).optional().catch(undefined),
  category: z.uuid().optional().catch(undefined),
  status: z.enum(unitStatuses).optional().catch(undefined),
  archived: z.literal('1').optional().catch(undefined),
  page: z.coerce.number().int().min(1).max(100_000).catch(1),
})
export type ItemFilter = z.output<typeof itemFilterSchema>
