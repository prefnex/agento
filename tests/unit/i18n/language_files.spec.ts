import { test } from '@japa/runner'
import { readdir, readFile } from 'node:fs/promises'
import app from '@adonisjs/core/services/app'

function flattenKeys(value: unknown, prefix = ''): string[] {
  if (typeof value !== 'object' || value === null) {
    return prefix ? [prefix] : []
  }
  return Object.entries(value).flatMap(([key, nested]) =>
    flattenKeys(nested, prefix ? `${prefix}.${key}` : key)
  )
}

function keyDifferences(
  first: string[],
  second: string[]
): { onlyInFirst: string[]; onlyInSecond: string[] } {
  const firstSet = new Set(first)
  const secondSet = new Set(second)
  return {
    onlyInFirst: first.filter((key) => !secondSet.has(key)),
    onlyInSecond: second.filter((key) => !firstSet.has(key)),
  }
}

async function keysForLocale(locale: string): Promise<string[]> {
  const directory = app.makePath(`resources/lang/${locale}`)
  const entries = await readdir(directory)
  const files = entries.filter((file) => file.endsWith('.json')).sort()
  const keys: string[] = []
  for (const file of files) {
    const namespace = file.replace(/\.json$/, '')
    const content = JSON.parse(await readFile(`${directory}/${file}`, 'utf8')) as unknown
    keys.push(...flattenKeys(content).map((key) => `${namespace}.${key}`))
  }
  return keys.sort()
}

test('AC6: the key comparison helper reports mismatched key sets', ({ assert }) => {
  const differences = keyDifferences(
    ['common.title', 'common.onlyInFirst'],
    ['common.title', 'common.onlyInSecond']
  )

  assert.deepEqual(differences.onlyInFirst, ['common.onlyInFirst'])
  assert.deepEqual(differences.onlyInSecond, ['common.onlyInSecond'])
  assert.deepEqual(keyDifferences(['common.title'], ['common.title']), {
    onlyInFirst: [],
    onlyInSecond: [],
  })
})

test('AC6: ar and en language files have the same keys', async ({ assert }) => {
  const englishKeys = await keysForLocale('en')
  const arabicKeys = await keysForLocale('ar')

  assert.isNotEmpty(englishKeys)
  assert.deepEqual(keyDifferences(englishKeys, arabicKeys), {
    onlyInFirst: [],
    onlyInSecond: [],
  })
})
