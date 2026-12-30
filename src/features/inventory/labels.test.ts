import { expect, test } from 'vitest'
import { nextNumber, numberedLabels, pastedUnits, repeatedLabels } from './labels'

test('numbered labels keep the width of the start number', () => {
  expect(numberedLabels('MIC-', '08', '3')).toEqual(['MIC-08', 'MIC-09', 'MIC-10'])
  expect(numberedLabels('Amp ', '9', ' 2 ')).toEqual(['Amp 9', 'Amp 10'])
  expect(numberedLabels('MIC-', '', '3')).toEqual([])
  for (const count of ['1.5', '1,5', '1e2', '-1', '0', '', 'three']) expect(numberedLabels('MIC-', '1', count)).toEqual([])
})

test('the next number follows the highest label, not the last one by alphabet', () => {
  expect(nextNumber(['MIC-9', 'MIC-10', 'MIC-2'])).toEqual({ prefix: 'MIC-', start: '11' })
  expect(nextNumber(['LED-01', 'LED-02', 'spare'])).toEqual({ prefix: 'LED-', start: '03' })
  expect(nextNumber([])).toEqual({ prefix: '', start: '1' })
})

test('a pasted list: lines, commas, and a second column with serial numbers', () => {
  expect(pastedUnits('A-1\n\n  A-2, A-3 \r\nA-4\tSN 77\r\n')).toEqual([
    { assetLabel: 'A-1', serialNumber: '' }, { assetLabel: 'A-2', serialNumber: '' }, { assetLabel: 'A-3', serialNumber: '' }, { assetLabel: 'A-4', serialNumber: 'SN 77' },
  ])
  expect(pastedUnits('\u200B\nA-5\u0007, \u200B')).toEqual([{ assetLabel: 'A-5', serialNumber: '' }]) // nothing that cannot be seen
  expect(repeatedLabels(['A-1', 'a-1', 'A-2', 'A-1'])).toEqual(['A-1'])
})
