/**
 * Offline IP geolocation contract (IAM-16, ARC-21).
 *
 * Resolves an IP address to an approximate "City, Country" label from a
 * local DB-IP Lite MMDB file — never a network call. This abstract class
 * is the container token: providers bind it to the implementation.
 */
export default abstract class GeoipLocator {
  /** Returns "City, Country" (either part may be missing) or null. Never throws. */
  abstract lookup(ip: string): Promise<string | null>

  /** Drops the cached reader so the next lookup re-reads the file. */
  abstract reload(): Promise<void>

  /**
   * Downloads the current month's DB-IP Lite database, validates it, and
   * atomically swaps it into place. Any failure leaves the existing file
   * untouched. Returns true when a new database was installed.
   */
  abstract refresh(): Promise<boolean>

  /**
   * Test seam: points the locator at another file and resets the reader.
   * Returns a function that restores the previous path.
   */
  abstract setPathForTesting(path: string): () => void

  /**
   * Test seam: installs a fake reader and stops file loading until restored.
   * Returns a function that restores the previous reader state.
   */
  abstract setReaderForTesting(reader: { get(ipAddress: string): unknown } | null): () => void
}
