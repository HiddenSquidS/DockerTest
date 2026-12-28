import { describe, expect, it } from 'vitest'
import { groupClashes } from './groups'
import type { Clash } from './queries'

const at = (hour: number) => new Date(Date.UTC(2027, 2, 12, hour))
const none = { assetLabel: null, state: 'in_service' as const, planned: null, left: null, stock: null, otherEventId: null, otherEventName: null, otherOutAt: null, otherBackAt: null, otherQuantity: null }
const jazz = { otherEventId: 'jazz', otherEventName: 'Jazz', otherOutAt: at(8), otherBackAt: at(20) }
const unit = (n: number, rest: Partial<Clash>): Clash => ({ ...none, lineId: `line-${n}`, itemName: 'Mic', assetLabel: `MIC-0${n}`, problem: 'booked', ...rest })
const short = (rest: Partial<Clash>): Clash => ({ ...none, lineId: 'cable', itemName: 'Cable', problem: 'too_few', planned: 30, left: 20, stock: 60, ...jazz, otherQuantity: 40, ...rest })

describe('what is wrong with gear, each thing once', () => {
  it('puts units with the same problem together', () => {
    expect(groupClashes([unit(1, jazz), unit(2, jazz), unit(3, { problem: 'not_in_service' })])).toMatchObject([
      { problem: 'booked', labels: ['MIC-01', 'MIC-02'], others: [{ id: 'jazz' }] },
      { problem: 'not_in_service', labels: ['MIC-03'], others: [] },
    ])
  })
  it('leaves out the other plans for a unit that is out of service, but not an event that has it', () => {
    const broken = unit(1, { problem: 'not_in_service' })
    expect(groupClashes([unit(1, { problem: 'also_tentative', ...jazz }), broken]).map((c) => c.problem)).toEqual(['not_in_service'])
    expect(groupClashes([unit(1, jazz), broken]).map((c) => c.problem)).toEqual(['booked', 'not_in_service'])
  })
  it('has one entry for the pieces of an item, with everyone who has some, at the busiest moment', () => {
    const fair = { otherEventId: 'fair', otherEventName: 'Fair', otherQuantity: 25 }
    expect(groupClashes([short({}), short(fair), short({ lineId: 'more', planned: 40, left: 10 })])).toMatchObject([
      { itemName: 'Cable', planned: 40, left: 10, stock: 60, others: [{ name: 'Jazz', quantity: 40 }, { name: 'Fair', quantity: 25 }] },
    ])
  })
})
