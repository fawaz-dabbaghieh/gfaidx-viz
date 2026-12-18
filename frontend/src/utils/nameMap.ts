// A map from segment names that keeps names spelling a plain number (most
// graphs' segments) in an array by that number rather than in a Map. In
// Chrome, a Map holding a million such strings as keys makes hashing every
// string made afterwards about 70 times slower (5 µs instead of 70 ns,
// Chrome 156), which made indexing a large graph's nodes take most of its
// loading time.

// The number text spells from start to end, or -1 when it isn't a plain
// number (leading zeros, a sign, letters, or over 9 digits).
export function nameNumber(text: string, start = 0, end = text.length): number {
  if (end <= start || end - start > 9) return -1
  if (text.charCodeAt(start) === 48 && end - start > 1) return -1
  let number = 0
  for (let i = start; i < end; i++) {
    const digit = text.charCodeAt(i) - 48
    if (digit < 0 || digit > 9) return -1
    number = number * 10 + digit
  }
  return number
}

export class NameMap<T> {
  private readonly byName = new Map<string, T>()
  private readonly byNumber: (T | undefined)[] = []

  get(name: string): T | undefined {
    const number = nameNumber(name)
    return number >= 0 ? this.byNumber[number] : this.byName.get(name)
  }

  // The value for the name text spells from start to end, without cutting
  // the name out when it is a number.
  getIn(text: string, start: number, end: number): T | undefined {
    const number = nameNumber(text, start, end)
    return number >= 0
      ? this.byNumber[number]
      : this.byName.get(text.slice(start, end))
  }

  set(name: string, value: T): void {
    const number = nameNumber(name)
    if (number >= 0) this.byNumber[number] = value
    else this.byName.set(name, value)
  }
}
