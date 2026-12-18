import { mkdir, rename, stat, unlink, writeFile } from 'node:fs/promises'
import { dirname } from 'node:path'
import { promisify } from 'node:util'
import { gunzip } from 'node:zlib'
import maxmind from 'maxmind'
import app from '@adonisjs/core/services/app'
import logger from '@adonisjs/core/services/logger'
import env from '#start/env'
import GeoipLocator from '#contracts/geoip_locator'

interface DbipReader {
  get(ipAddress: string): unknown
}

interface DbipLookupResult {
  city?: { names?: { en?: string } } | null
  country?: { names?: { en?: string } } | null
}

const DOWNLOAD_BASE_URL = 'https://download.db-ip.com/free'

/**
 * Local DB-IP Lite City lookup (IAM-16): reads the MMDB file from disk and
 * answers "City, Country" without ever calling an external GeoIP service.
 * A missing file or an unmapped/private IP resolves to null so sign-in
 * never fails because of geolocation.
 *
 * Cross-process refresh (K022-R5): the monthly refresh job swaps the file
 * in the worker process, so web processes cannot be told to reload. Instead,
 * every lookup (sign-in path only) stats the file and re-opens it when its
 * stamp (mtime:size:ctime) changed — a replaced database takes effect on
 * the next lookup without a restart. A failed open keeps the previous
 * reader (stale-database fallback) and is not retried until the file
 * changes again.
 */
export default class DbipLocator extends GeoipLocator {
  private reader: DbipReader | null = null
  private loadedStamp: string | null = null
  private failedStamp: string | null = null
  private pinnedReader = false
  private pathOverride: string | null = null

  private resolvePath(): string {
    return (
      this.pathOverride ??
      env.get('DBIP_MMDB_PATH') ??
      app.makePath('storage/geoip/dbip-city-lite.mmdb')
    )
  }

  private async ensureLoaded(): Promise<void> {
    if (this.pinnedReader) {
      return
    }
    let stamp: string
    try {
      const info = await stat(this.resolvePath())
      stamp = `${info.mtimeMs}:${info.size}:${info.ctimeMs}`
    } catch {
      // File absent or unreadable: keep the current reader (possibly null)
      // and retry on the next lookup, so a database installed later by the
      // refresh job is picked up without a restart.
      return
    }
    if (stamp === this.loadedStamp || stamp === this.failedStamp) {
      return
    }
    try {
      const opened = await maxmind.open(this.resolvePath())
      this.reader = opened as unknown as DbipReader
      this.loadedStamp = stamp
      this.failedStamp = null
    } catch {
      // Corrupt replacement: keep serving the previously loaded database
      // and do not retry this exact file again.
      this.failedStamp = stamp
    }
  }

  async lookup(ip: string): Promise<string | null> {
    await this.ensureLoaded()
    if (!this.reader) {
      return null
    }
    try {
      const result = this.reader.get(ip) as DbipLookupResult | null
      const city = result?.city?.names?.en
      const country = result?.country?.names?.en
      const parts = [city, country].filter(
        (part): part is string => typeof part === 'string' && part.length > 0
      )
      return parts.length > 0 ? parts.join(', ') : null
    } catch {
      return null
    }
  }

  async reload(): Promise<void> {
    this.reader = null
    this.loadedStamp = null
    this.failedStamp = null
    this.pinnedReader = false
    await this.ensureLoaded()
  }

  async refresh(): Promise<boolean> {
    let tempPath: string | null = null
    try {
      const now = new Date()
      const month = String(now.getUTCMonth() + 1).padStart(2, '0')
      const url = `${DOWNLOAD_BASE_URL}/dbip-city-lite-${now.getUTCFullYear()}-${month}.mmdb.gz`
      const response = await fetch(url)
      if (!response.ok) {
        throw new Error(`DB-IP download failed (${response.status})`)
      }
      const database = await promisify(gunzip)(Buffer.from(await response.arrayBuffer()))

      const targetPath = this.resolvePath()
      await mkdir(dirname(targetPath), { recursive: true })
      tempPath = `${targetPath}.tmp-${process.pid}-${Date.now()}`
      await writeFile(tempPath, database)
      // Opening the temp file validates the MMDB metadata/header before
      // the swap, so a corrupt download never replaces a good database.
      await maxmind.open(tempPath)
      await rename(tempPath, targetPath)
      tempPath = null
      await this.reload()
      return true
    } catch (error) {
      logger.warn({ err: error }, 'DB-IP database refresh failed; keeping the existing database')
      return false
    } finally {
      if (tempPath) {
        await unlink(tempPath).catch(() => undefined)
      }
    }
  }

  setReaderForTesting(reader: DbipReader | null): () => void {
    const previousReader = this.reader
    const previousLoadedStamp = this.loadedStamp
    const previousFailedStamp = this.failedStamp
    const previousPinned = this.pinnedReader
    this.reader = reader
    this.pinnedReader = true
    return () => {
      this.reader = previousReader
      this.loadedStamp = previousLoadedStamp
      this.failedStamp = previousFailedStamp
      this.pinnedReader = previousPinned
    }
  }

  setPathForTesting(path: string): () => void {
    const previous = this.pathOverride
    this.pathOverride = path
    this.reader = null
    this.loadedStamp = null
    this.failedStamp = null
    this.pinnedReader = false
    return () => {
      this.pathOverride = previous
      this.reader = null
      this.loadedStamp = null
      this.failedStamp = null
      this.pinnedReader = false
    }
  }
}

let locator: DbipLocator | null = null

/** The process-wide locator singleton (bound in the container by GeoipProvider). */
export function getDbipLocator(): DbipLocator {
  locator ??= new DbipLocator()
  return locator
}
