import { test } from '@japa/runner'
import { computeProviderCostUsd } from '#integrations/ai/provider_cost'

test.group('AI provider cost (K037)', () => {
  test('prices cached tokens at the cache rate when one is set', ({ assert }) => {
    const cost = computeProviderCostUsd(
      { costInputPerMtok: '2', costOutputPerMtok: '10', costCachePerMtok: '0.5' },
      { inputTokens: 1000, outputTokens: 500, cachedTokens: 200 }
    )
    // 800 * 2 + 200 * 0.5 + 500 * 10 = 6700 per 1M tokens.
    assert.equal(cost, 0.0067)
  })

  test('prices cached tokens at the input rate when no cache rate is set', ({ assert }) => {
    const cost = computeProviderCostUsd(
      { costInputPerMtok: '2', costOutputPerMtok: '10', costCachePerMtok: null },
      { inputTokens: 1000, outputTokens: 500, cachedTokens: 200 }
    )
    // 1000 * 2 + 500 * 10 = 7000 per 1M tokens.
    assert.equal(cost, 0.007)
  })

  test('zero usage costs zero and tiny usage rounds to 6dp', ({ assert }) => {
    assert.equal(
      computeProviderCostUsd(
        { costInputPerMtok: '2', costOutputPerMtok: '10', costCachePerMtok: '0.5' },
        { inputTokens: 0, outputTokens: 0, cachedTokens: 0 }
      ),
      0
    )
    assert.equal(
      computeProviderCostUsd(
        { costInputPerMtok: '1', costOutputPerMtok: '1', costCachePerMtok: null },
        { inputTokens: 1, outputTokens: 1, cachedTokens: 0 }
      ),
      0.000002
    )
  })
})
