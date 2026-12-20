import { test } from '@japa/runner'
import UpdateCheckService, {
  compareSemver,
  selectLatestRelease,
  type UpdateCheckResult,
  type UpdateReleaseItem,
} from '#services/system/update_check_service'

function makeReleases(): UpdateReleaseItem[] {
  return [
    {
      tag_name: 'v0.1.0-beta.1',
      html_url: 'https://github.com/prefnex/agento/releases/tag/v0.1.0-beta.1',
      prerelease: true,
    },
    {
      tag_name: 'v0.1.0-beta.2',
      html_url: 'https://github.com/prefnex/agento/releases/tag/v0.1.0-beta.2',
      prerelease: true,
    },
    {
      tag_name: 'v0.1.0',
      html_url: 'https://github.com/prefnex/agento/releases/tag/v0.1.0',
      prerelease: false,
    },
    {
      tag_name: 'v0.2.0-beta.1',
      html_url: 'https://github.com/prefnex/agento/releases/tag/v0.2.0-beta.1',
      prerelease: true,
    },
    {
      tag_name: 'v9.9.9',
      html_url: 'https://github.com/prefnex/agento/releases/tag/v9.9.9',
      prerelease: false,
      draft: true,
    },
  ]
}

test.group('UpdateCheckService (K075, OSS-10, P011)', () => {
  test('compareSemver orders prerelease and stable versions strictly', ({ assert }) => {
    assert.equal(compareSemver('0.1.0-beta.1', '0.1.0-beta.2'), -1)
    assert.equal(compareSemver('0.1.0-beta.2', '0.1.0'), -1)
    assert.equal(compareSemver('0.1.0', '0.1.0'), 0)
    assert.equal(compareSemver('v0.2.0-beta.1', '0.1.0'), 1)
    assert.isNull(compareSemver('invalid', '0.1.0'))
  })

  test('auto channel tracks betas/stable from a beta install and skips drafts', ({ assert }) => {
    const latest = selectLatestRelease('0.1.0-beta.1', makeReleases(), 'auto')
    assert.equal(latest?.tag_name, 'v0.2.0-beta.1')
  })

  test('auto and stable channels ignore prereleases from a stable install', ({ assert }) => {
    assert.equal(selectLatestRelease('0.1.0', makeReleases(), 'auto')?.tag_name, 'v0.1.0')
    assert.equal(selectLatestRelease('0.1.0', makeReleases(), 'stable')?.tag_name, 'v0.1.0')
  })

  test('checkNow skips network calls completely when disabled', async ({ assert }) => {
    let fetched = false
    const service = new UpdateCheckService({
      readCurrentVersion: async () => '0.1.0-beta.1',
      fetchReleases: async () => {
        fetched = true
        return makeReleases()
      },
      readCache: async () => null,
      writeCache: async () => {},
      isEnabled: () => false,
      getChannel: () => 'auto',
      now: () => new Date('2026-12-20T00:00:00Z'),
    })

    assert.isNull(await service.checkNow())
    assert.isNull(await service.getCachedUpdate())
    assert.isFalse(fetched)
  })

  test('checkNow caches update result and exposes summary only when newer', async ({ assert }) => {
    let stored: UpdateCheckResult | null = null
    const service = new UpdateCheckService({
      readCurrentVersion: async () => '0.1.0-beta.1',
      fetchReleases: async () => [
        {
          tag_name: 'v0.1.0-beta.2',
          html_url: 'https://github.com/prefnex/agento/releases/tag/v0.1.0-beta.2',
          prerelease: true,
        },
      ],
      readCache: async () => stored,
      writeCache: async (result) => {
        stored = result
      },
      isEnabled: () => true,
      getChannel: () => 'auto',
      now: () => new Date('2026-12-20T12:00:00Z'),
    })

    const checked = await service.checkNow()
    assert.isTrue(checked?.updateAvailable)
    assert.equal(checked?.latestVersion, '0.1.0-beta.2')

    const summary = await service.getAvailableUpdateSummary()
    assert.deepEqual(summary, {
      currentVersion: '0.1.0-beta.1',
      latestVersion: '0.1.0-beta.2',
      releaseUrl: 'https://github.com/prefnex/agento/releases/tag/v0.1.0-beta.2',
      isPrerelease: true,
    })
  })
})
