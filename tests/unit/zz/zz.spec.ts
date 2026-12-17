import { test } from '@japa/runner'

test('throwaway failing test', ({ assert }) => {
  assert.equal(1, 2)
})
