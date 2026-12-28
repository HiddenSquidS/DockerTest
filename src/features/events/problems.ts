/** One gear line and what is wrong with it, as app.gear_clashes() judges it (schema, query 5.3). */
export type Clash = {
  line_id: string
  item_name: string
  asset_label: string | null
  problem: 'booked' | 'too_few' | 'not_in_service' | 'also_tentative'
  needed: number | null
  stock: number | null
  other_event_id: string | null
  other_event_name: string | null
  other_out_at: Date | null
  other_back_at: Date | null
}

/** Problems that stop confirming. A moved event may keep a unit that is out of service (BR-6). */
export const stopsConfirming = (c: Clash) => c.problem !== 'also_tentative'
export const stopsMoving = (c: Clash) => c.problem === 'booked' || c.problem === 'too_few'

/** One person on two shifts at once (BR-11): `shift` is on this event, `other` on any. */
export type Overlap = {
  /** Person, both shifts and their times: a manager who goes ahead agrees to exactly this */
  key: string
  employee_id: string
  person: string
  shift_id: string
  shift: string
  from: Date
  to: Date
  other_shift_id: string
  other_shift: string
  other_from: Date
  other_to: Date
  other_event_id: string
  other_event: string
  other_tentative: boolean
  /** A manager has agreed to this pair at these times before */
  agreed: boolean
}
