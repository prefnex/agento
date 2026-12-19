import { request as httpRequest } from 'node:http'
import type { ExecutorConfig } from './config.js'
import type { ExecRequest } from './protocol.js'

/**
 * Ephemeral-container execution (EX-13): every request runs in a
 * one-shot Docker container created through the Docker API, with
 * CPU/memory limits, no privileges, a read-only root filesystem, and
 * network restricted per the request allowlist (EX-14). The container
 * is force-removed when the run ends — nothing survives between
 * requests.
 *
 * The request payload reaches the container as the
 * `EXEC_REQUEST_JSON` env var (arguments are not secrets, EX-18 — a
 * credential rides only as its reference id) and the container's
 * tool script prints one JSON line: `{ result }` or `{ error }`.
 *
 * When Docker is unavailable the runner returns the typed
 * `unavailable` outcome and the executor refuses the work — it NEVER
 * degrades to in-process execution (EX-11/EX-13).
 */

export interface ContainerRunOutcome {
  status: 'succeeded' | 'failed' | 'unavailable'
  result?: unknown
  error?: string
}

export interface ContainerRunner {
  run(request: ExecRequest): Promise<ContainerRunOutcome>
}

const UNAVAILABLE: ContainerRunOutcome = { status: 'unavailable', error: 'executor_unavailable' }

interface DockerRequestOptions {
  method: 'GET' | 'POST' | 'DELETE'
  path: string
  body?: unknown
  timeoutMs: number
}

const MAX_RESPONSE_BYTES = 1_000_000

export class DockerContainerRunner implements ContainerRunner {
  constructor(
    private config: Pick<
      ExecutorConfig,
      | 'toolImage'
      | 'dockerSocketPath'
      | 'dockerNetwork'
      | 'containerCpuNanos'
      | 'containerMemoryBytes'
    >
  ) {}

  async run(request: ExecRequest): Promise<ContainerRunOutcome> {
    let containerId: string | undefined
    try {
      const version = await this.docker({ method: 'GET', path: '/version', timeoutMs: 2_000 })
      if (version.status !== 200) {
        return UNAVAILABLE
      }

      const networkMode =
        request.networkAllowlist.length > 0 && this.config.dockerNetwork
          ? this.config.dockerNetwork
          : 'none'

      const created = await this.docker({
        method: 'POST',
        path: '/containers/create',
        timeoutMs: 10_000,
        body: {
          Image: this.config.toolImage,
          Cmd: ['node', '/executor-tool/run.mjs'],
          Env: [`EXEC_REQUEST_JSON=${JSON.stringify(request)}`],
          AttachStdout: true,
          AttachStderr: true,
          OpenStdin: false,
          StdinOnce: false,
          HostConfig: {
            Memory: this.config.containerMemoryBytes,
            NanoCpus: this.config.containerCpuNanos,
            NetworkMode: networkMode,
            Privileged: false,
            CapDrop: ['ALL'],
            ReadonlyRootfs: true,
            AutoRemove: false,
          },
        },
      })
      if (created.status < 200 || created.status >= 300) {
        return UNAVAILABLE
      }
      const createdBody: unknown = JSON.parse(created.body)
      containerId =
        createdBody !== null &&
        typeof createdBody === 'object' &&
        'Id' in createdBody &&
        typeof createdBody.Id === 'string'
          ? createdBody.Id
          : undefined
      if (!containerId) {
        return UNAVAILABLE
      }

      const started = await this.docker({
        method: 'POST',
        path: `/containers/${containerId}/start`,
        timeoutMs: 10_000,
      })
      if (started.status < 200 || started.status >= 300) {
        return UNAVAILABLE
      }

      const waited = await this.docker({
        method: 'POST',
        path: `/containers/${containerId}/wait`,
        timeoutMs: request.deadlineMs,
      })
      if (waited.timedOut) {
        return { status: 'failed', error: 'exec_deadline_exceeded' }
      }
      if (waited.status < 200 || waited.status >= 300) {
        return { status: 'failed', error: 'exec_container_failed' }
      }

      const logs = await this.docker({
        method: 'GET',
        path: `/containers/${containerId}/logs?stdout=1&stderr=0`,
        timeoutMs: 10_000,
      })
      if (logs.status !== 200) {
        return { status: 'failed', error: 'exec_container_failed' }
      }
      return parseToolOutput(this.decodeDockerFrames(logs.raw))
    } catch {
      // Socket/transport failure: Docker is unreachable — typed
      // unavailable, never an in-process fallback.
      return UNAVAILABLE
    } finally {
      if (containerId) {
        try {
          await this.docker({
            method: 'DELETE',
            path: `/containers/${containerId}?force=1`,
            timeoutMs: 5_000,
          })
        } catch {
          // Best effort: the container is ephemeral and its name is
          // unique per run; a missed remove leaks one stopped
          // container, never execution state.
        }
      }
    }
  }

  private docker(options: DockerRequestOptions): Promise<{
    status: number
    body: string
    raw: Buffer
    timedOut: boolean
  }> {
    const { promise, resolve, reject } = Promise.withResolvers<{
      status: number
      body: string
      raw: Buffer
      timedOut: boolean
    }>()
    const payload = options.body !== undefined ? JSON.stringify(options.body) : undefined
    const req = httpRequest(
      {
        socketPath: this.config.dockerSocketPath,
        path: options.path,
        method: options.method,
        headers: payload
          ? { 'content-type': 'application/json', 'content-length': Buffer.byteLength(payload) }
          : {},
      },
      (res) => {
        const chunks: Buffer[] = []
        let size = 0
        res.on('data', (chunk: Buffer) => {
          size += chunk.length
          if (size > MAX_RESPONSE_BYTES) {
            req.destroy(new Error('docker response too large'))
            return
          }
          chunks.push(chunk)
        })
        res.on('end', () => {
          const raw = Buffer.concat(chunks)
          resolve({ status: res.statusCode ?? 0, body: raw.toString('utf8'), raw, timedOut: false })
        })
      }
    )
    req.setTimeout(options.timeoutMs, () => {
      req.destroy()
      resolve({ status: 0, body: '', raw: Buffer.alloc(0), timedOut: true })
    })
    req.on('error', reject)
    if (payload) {
      req.write(payload)
    }
    req.end()
    return promise
  }

  /** Decodes Docker's multiplexed stdout framing (8-byte header per frame). */
  private decodeDockerFrames(buffer: Buffer): string {
    const parts: string[] = []
    let offset = 0
    while (offset + 8 <= buffer.length) {
      const length = buffer.readUInt32BE(offset + 4)
      const start = offset + 8
      if (start + length > buffer.length) {
        parts.push(buffer.subarray(start).toString('utf8'))
        break
      }
      parts.push(buffer.subarray(start, start + length).toString('utf8'))
      offset = start + length
    }
    if (offset === 0 && buffer.length > 0) {
      parts.push(buffer.toString('utf8'))
    }
    return parts.join('')
  }
}

/** Parses the tool container's single JSON output line into an outcome. */
export function parseToolOutput(stdout: string): ContainerRunOutcome {
  const lines = stdout
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line.length > 0)
  const last = lines[lines.length - 1]
  if (!last) {
    return { status: 'failed', error: 'invalid_tool_output' }
  }
  let parsed: unknown
  try {
    parsed = JSON.parse(last)
  } catch {
    return { status: 'failed', error: 'invalid_tool_output' }
  }
  if (parsed === null || typeof parsed !== 'object') {
    return { status: 'failed', error: 'invalid_tool_output' }
  }
  if ('error' in parsed && typeof parsed.error === 'string') {
    return { status: 'failed', error: parsed.error }
  }
  if ('result' in parsed) {
    return { status: 'succeeded', result: parsed.result }
  }
  return { status: 'failed', error: 'invalid_tool_output' }
}
