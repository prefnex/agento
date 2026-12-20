import { readFile } from 'node:fs/promises'
import app from '@adonisjs/core/services/app'
import env from '#start/env'
import redis from '@adonisjs/redis/services/main'

export type UpdateCheckChannel = 'auto' | 'stable' | 'beta'

export interface UpdateReleaseItem {
  tag_name: string
  html_url: string
  prerelease: boolean
  draft?: boolean
  published_at?: string | null
}

export type UpdateCheckResult = {
  currentVersion: string
  latestVersion: string
  releaseUrl: string
  publishedAt: string | null
  isPrerelease: boolean
  updateAvailable: boolean
  checkedAt: string
}

export type AvailableUpdateSummary = {
  currentVersion: string
  latestVersion: string
  releaseUrl: string
  isPrerelease: boolean
}

export interface UpdateCheckDeps {
  readCurrentVersion(): Promise<string>
  fetchReleases(): Promise<UpdateReleaseItem[]>
  readCache(): Promise<UpdateCheckResult | null>
  writeCache(result: UpdateCheckResult): Promise<void>
  isEnabled(): boolean
  getChannel(): UpdateCheckChannel
  now(): Date
}

const CACHE_KEY = 'agento:system:update-check:v1'
const CACHE_TTL_SECONDS = 24 * 60 * 60
const FETCH_TIMEOUT_MS = 5_000
const RELEASES_API_URL = 'https://api.github.com/repos/prefnex/agento/releases?per_page=20'
const SEMVER_RE =
  /^v?(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-([0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*))?$/

interface ParsedSemver {
  major: number
  minor: number
  patch: number
  prerelease: string[]
}

export function parseSemver(raw: string): ParsedSemver | null {
  const match = raw.trim().match(SEMVER_RE)
  if (!match) return null
  return {
    major: Number(match[1]),
    minor: Number(match[2]),
    patch: Number(match[3]),
    prerelease: match[4] ? match[4].split('.') : [],
  }
}

export function normalizeVersion(raw: string): string {
  return raw.trim().replace(/^v/, '')
}

/**
 * Compare two SemVer strings (`-1` if a < b, `0` if equal, `1` if a > b).
 * Returns `null` if either string is not valid SemVer.
 */
export function compareSemver(aRaw: string, bRaw: string): number | null {
  const a = parseSemver(aRaw)
  const b = parseSemver(bRaw)
  if (!a || !b) return null

  if (a.major !== b.major) return a.major > b.major ? 1 : -1
  if (a.minor !== b.minor) return a.minor > b.minor ? 1 : -1
  if (a.patch !== b.patch) return a.patch > b.patch ? 1 : -1

  const aPre = a.prerelease
  const bPre = b.prerelease
  if (aPre.length === 0 && bPre.length === 0) return 0
  if (aPre.length === 0) return 1
  if (bPre.length === 0) return -1

  const maxLen = Math.max(aPre.length, bPre.length)
  for (let i = 0; i < maxLen; i++) {
    const ai = aPre[i]
    const bi = bPre[i]
    if (ai === undefined) return -1
    if (bi === undefined) return 1
    if (ai === bi) continue
    const aNum = /^\d+$/.test(ai)
    const bNum = /^\d+$/.test(bi)
    if (aNum && bNum) {
      return Number(ai) > Number(bi) ? 1 : -1
    }
    if (aNum !== bNum) {
      return aNum ? -1 : 1
    }
    return ai > bi ? 1 : -1
  }
  return 0
}

/**
 * Pick the highest eligible release for the current version and channel:
 * - `stable`: ignores prereleases.
 * - `beta`: considers prereleases and stable releases.
 * - `auto`: prerelease installs track newer prereleases + stable; stable
 *   installs ignore prereleases.
 */
export function selectLatestRelease(
  currentVersion: string,
  releases: UpdateReleaseItem[],
  channel: UpdateCheckChannel
): UpdateReleaseItem | null {
  const currentParsed = parseSemver(currentVersion)
  const includePrereleases =
    channel === 'beta' || (channel === 'auto' && Boolean(currentParsed?.prerelease.length))

  let best: UpdateReleaseItem | null = null
  for (const rel of releases) {
    if (rel.draft) continue
    const parsed = parseSemver(rel.tag_name)
    if (!parsed) continue
    const isPre = rel.prerelease || parsed.prerelease.length > 0
    if (isPre && !includePrereleases) continue

    if (!best) {
      best = rel
      continue
    }
    const cmp = compareSemver(rel.tag_name, best.tag_name)
    if (cmp !== null && cmp > 0) {
      best = rel
    }
  }
  return best
}

const defaultDeps: UpdateCheckDeps = {
  async readCurrentVersion() {
    const pkgPath = app.makePath('package.json')
    const raw = await readFile(pkgPath, 'utf8')
    const pkg = JSON.parse(raw) as { version?: string }
    return typeof pkg.version === 'string' ? pkg.version : '0.0.0'
  },
  async fetchReleases() {
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS)
    timer.unref?.()
    try {
      // P011: zero telemetry — no instance ID, domain, user count, or cookies.
      const res = await fetch(RELEASES_API_URL, {
        headers: {
          'Accept': 'application/vnd.github+json',
          'User-Agent': 'Agento',
        },
        signal: controller.signal,
      })
      if (!res.ok) {
        throw new Error(`GitHub releases request failed with status ${res.status}`)
      }
      const data = (await res.json()) as unknown
      return Array.isArray(data) ? (data as UpdateReleaseItem[]) : []
    } finally {
      clearTimeout(timer)
    }
  },
  async readCache() {
    const raw = await redis.connection().ioConnection.get(CACHE_KEY)
    if (!raw) return null
    return JSON.parse(raw) as UpdateCheckResult
  },
  async writeCache(result) {
    await redis
      .connection()
      .ioConnection.set(CACHE_KEY, JSON.stringify(result), 'EX', CACHE_TTL_SECONDS)
  },
  isEnabled() {
    return env.get('UPDATE_CHECK_ENABLED') ?? true
  },
  getChannel() {
    return env.get('UPDATE_CHECK_CHANNEL') ?? 'auto'
  },
  now() {
    return new Date()
  },
}

/**
 * Zero-telemetry background release checker (K075, P021 OSS-10, P011).
 * HTTP requests only call `getCachedUpdate()` so page renders never block
 * on GitHub API calls.
 */
export default class UpdateCheckService {
  constructor(private deps: UpdateCheckDeps = defaultDeps) {}

  async getCurrentVersion(): Promise<string> {
    try {
      return await this.deps.readCurrentVersion()
    } catch {
      return '0.0.0'
    }
  }

  async getCachedUpdate(): Promise<UpdateCheckResult | null> {
    if (!this.deps.isEnabled()) {
      return null
    }
    try {
      return await this.deps.readCache()
    } catch {
      return null
    }
  }

  async getAvailableUpdateSummary(): Promise<AvailableUpdateSummary | null> {
    const cached = await this.getCachedUpdate()
    if (!cached || !cached.updateAvailable) {
      return null
    }
    return {
      currentVersion: cached.currentVersion,
      latestVersion: cached.latestVersion,
      releaseUrl: cached.releaseUrl,
      isPrerelease: cached.isPrerelease,
    }
  }

  async checkNow(): Promise<UpdateCheckResult | null> {
    if (!this.deps.isEnabled()) {
      return null
    }

    const currentVersion = normalizeVersion(await this.deps.readCurrentVersion())
    const channel = this.deps.getChannel()
    const releases = await this.deps.fetchReleases()
    const best = selectLatestRelease(currentVersion, releases, channel)
    if (!best) {
      return null
    }

    const latestVersion = normalizeVersion(best.tag_name)
    const cmp = compareSemver(latestVersion, currentVersion)
    const parsedBest = parseSemver(latestVersion)
    const result: UpdateCheckResult = {
      currentVersion,
      latestVersion,
      releaseUrl: best.html_url,
      publishedAt: best.published_at ?? null,
      isPrerelease: best.prerelease || Boolean(parsedBest?.prerelease.length),
      updateAvailable: cmp !== null && cmp > 0,
      checkedAt: this.deps.now().toISOString(),
    }

    try {
      await this.deps.writeCache(result)
    } catch {
      // Cache write failure should not crash the maintenance job.
    }

    return result
  }
}
