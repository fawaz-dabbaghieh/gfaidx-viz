import { describe, expect, it } from 'vitest'
import { NameMap, nameNumber } from './nameMap'

describe('NameMap', () => {
  it('reads plain numbers only', () => {
    expect(nameNumber('0')).toBe(0)
    expect(nameNumber('123')).toBe(123)
    expect(nameNumber('007')).toBe(-1)
    expect(nameNumber('-1')).toBe(-1)
    expect(nameNumber('12a')).toBe(-1)
    expect(nameNumber('')).toBe(-1)
    expect(nameNumber('1234567890')).toBe(-1)
    expect(nameNumber('x>42<y', 2, 4)).toBe(42)
  })

  it('keeps numbered and other names apart', () => {
    const map = new NameMap<string>()
    map.set('7', 'seven')
    map.set('007', 'bond')
    map.set('s7', 'segment')
    expect(map.get('7')).toBe('seven')
    expect(map.get('007')).toBe('bond')
    expect(map.get('s7')).toBe('segment')
    expect(map.get('8')).toBeUndefined()
    expect(map.getIn('>7<s7', 1, 2)).toBe('seven')
    expect(map.getIn('>7<s7', 3, 5)).toBe('segment')
  })
})
