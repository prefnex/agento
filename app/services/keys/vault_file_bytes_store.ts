import { randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { createReadStream, createWriteStream } from 'node:fs'
import { mkdir, open, rename, unlink } from 'node:fs/promises'
import { dirname, join } from 'node:path'

/**
 * Where one encrypted vault object lives (K048-R3): the per-file
 * backend chosen at upload time (FS-09) plus the opaque storage key
 * on it. `backendId` is `null` only until K049 adds the column; the
 * repository then selects it when present.
 */
export interface VaultFileAddress {
  /** Per-file storage backend (FS-09); null for pre-K049 rows. */
  backendId: string | null
  /**
   * Per-file external location (K050): when set, the bytes live on
   * that location (e.g. Google Drive) instead of a managed backend.
   */
  locationId?: string | null
  storageKey: string
}

/**
 * The minimal file-bytes seam for vault-key rotation (K048, ENC-21).
 *
 * No storage layer exists yet — K049's `VaultService`/`StorageBackend`
 * (FS-01) lands with the vault tables and will adopt this interface:
 * the rotation job only ever reads or replaces whole encrypted objects
 * by address, streams them chunk by chunk (a vault file is never held
 * whole in memory, FS-05), and deletes superseded objects after the
 * row has been re-pointed. Implementations must treat `storageKey` as
 * one opaque path segment (no separators), which the local
 * implementation enforces.
 *
 * FS-09 note: once K049 lands, a non-local `backendId` must resolve to
 * its own backend (managed disk, S3, …) — never to this local store.
 * The local implementation below IS the managed-local backend, so it
 * ignores `backendId` by construction; K049 binds per-backend stores
 * behind this same interface and this class becomes the local arm.
 */
export interface VaultFileBytesStore {
  read(address: VaultFileAddress): AsyncIterable<Uint8Array>
  write(address: VaultFileAddress, chunks: AsyncIterable<Uint8Array>): Promise<void>
  delete(address: VaultFileAddress): Promise<void>
}

const SAFE_STORAGE_KEY = /^[A-Za-z0-9][A-Za-z0-9._-]*$/

function assertSafeStorageKey(storageKey: string): void {
  if (!SAFE_STORAGE_KEY.test(storageKey) || storageKey.includes('..')) {
    throw new Error('Invalid vault storage key.')
  }
}

/**
 * The managed-local backend (production default binding for the
 * pre-K049 seam): one flat directory, each object written through a
 * temporary sibling, fsynced, then renamed into place so a crashed
 * write never leaves a torn object at the final key. `backendId` is
 * ignored — this store is the local managed disk itself (FS-09).
 */
export class LocalVaultFileBytesStore implements VaultFileBytesStore {
  constructor(private root: string) {}

  private pathFor(address: VaultFileAddress): string {
    assertSafeStorageKey(address.storageKey)
    return join(this.root, address.storageKey)
  }

  async *read(address: VaultFileAddress): AsyncIterable<Uint8Array> {
    const stream = createReadStream(this.pathFor(address))
    for await (const chunk of stream) {
      yield chunk as Uint8Array
    }
  }

  async write(address: VaultFileAddress, chunks: AsyncIterable<Uint8Array>): Promise<void> {
    const finalPath = this.pathFor(address)
    await mkdir(dirname(finalPath), { recursive: true })
    const tempPath = join(dirname(finalPath), `${address.storageKey}.tmp-${randomUUID()}`)
    const stream = createWriteStream(tempPath)

    // K048-R7: the finish/error listeners are attached BEFORE the
    // write loop, and every drain wait races completion (events.once
    // also rejects on 'error'), so a mid-write failure rejects here
    // instead of hanging or surfacing as an unhandled stream error
    // after the rename. The catch branch only keeps an early
    // rejection from reading as unhandled before the terminal await.
    const finished = new Promise<void>((resolve, reject) => {
      stream.once('finish', resolve)
      stream.once('error', reject)
    })
    finished.catch(() => undefined)

    try {
      for await (const chunk of chunks) {
        if (!stream.write(chunk)) {
          await Promise.race([once(stream, 'drain'), finished])
        }
      }
      stream.end()
      await finished

      // K048-R4: durability before the rename — the bytes must be on
      // disk before any row can point at this object. ('r+': fsync on
      // a read-only handle is EPERM on Windows.)
      const handle = await open(tempPath, 'r+')
      try {
        await handle.sync()
      } finally {
        await handle.close()
      }
      await rename(tempPath, finalPath)
    } catch (error) {
      stream.destroy()
      await unlink(tempPath).catch(() => undefined)
      throw error
    }
  }

  async delete(address: VaultFileAddress): Promise<void> {
    const path = this.pathFor(address)
    try {
      await unlink(path)
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') {
        throw error
      }
    }
  }
}
