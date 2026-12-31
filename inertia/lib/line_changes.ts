export interface LineChange {
  line: string
  change: 'same' | 'added' | 'removed'
}

const linesOf = (text: string) => text.split(/\r?\n/).filter((line) => line.trim())

/** What to take out of `before` and put into it to get `after`, line by line. */
export function lineChanges(before: string, after: string): LineChange[] {
  const [a, b] = [linesOf(before), linesOf(after)]
  /** `common[i][j]`: the most lines that `a` from i and `b` from j share in order. */
  const common = Array.from({ length: a.length + 1 }, () => new Array<number>(b.length + 1).fill(0))
  for (let i = a.length - 1; i >= 0; i -= 1) {
    for (let j = b.length - 1; j >= 0; j -= 1) {
      common[i][j] =
        a[i] === b[j] ? common[i + 1][j + 1] + 1 : Math.max(common[i + 1][j], common[i][j + 1])
    }
  }
  const changes: LineChange[] = []
  let [i, j] = [0, 0]
  while (i < a.length || j < b.length) {
    if (i < a.length && j < b.length && a[i] === b[j]) {
      changes.push({ line: a[i], change: 'same' })
      i += 1
      j += 1
    } else if (j === b.length || (i < a.length && common[i + 1][j] >= common[i][j + 1])) {
      changes.push({ line: a[i], change: 'removed' })
      i += 1
    } else {
      changes.push({ line: b[j], change: 'added' })
      j += 1
    }
  }
  return changes
}
