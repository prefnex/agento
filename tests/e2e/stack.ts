import { spawn, type ChildProcess } from 'node:child_process'
import { createServer, type AddressInfo, type Socket } from 'node:net'
import { writeFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import redis from '@adonisjs/redis/services/main'

const ROOT = fileURLToPath(new URL('../../', import.meta.url))
const EXTENSION = new URL('../fixtures/e2e_extension/index.ts', import.meta.url).href

export async function until<T>(
  what: string,
  read: () => T | Promise<T>,
  timeoutMs = 15_000
): Promise<NonNullable<T>> {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    const value = await read()
    if (value) return value
    await new Promise((resolve) => setTimeout(resolve, 50))
  }
  throw new Error(`Timed out waiting for ${what}`)
}

async function freePort(): Promise<number> {
  const server = createServer()
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  const { port } = server.address() as AddressInfo
  await new Promise((resolve) => server.close(resolve))
  return port
}

/** Accepts every email and keeps it. Nothing leaves the machine. */
class Mailbox {
  readonly messages: string[] = []
  private server = createServer((socket) => this.receive(socket))

  async listen(): Promise<number> {
    await new Promise<void>((resolve) => this.server.listen(0, '127.0.0.1', resolve))
    return (this.server.address() as AddressInfo).port
  }

  close(): void {
    this.server.close()
  }

  private receive(socket: Socket): void {
    let pending = ''
    let inBody = false
    socket.setEncoding('utf8')
    socket.on('error', () => {})
    socket.write('220 e2e ESMTP\r\n')
    socket.on('data', (chunk: string) => {
      pending += chunk
      for (;;) {
        const end = pending.indexOf(inBody ? '\r\n.\r\n' : '\r\n')
        if (end === -1) return
        const part = pending.slice(0, end)
        pending = pending.slice(end + (inBody ? 5 : 2))
        if (inBody) {
          // Quoted-printable: joined lines and `=3D` in links.
          this.messages.push(part.replaceAll('=\r\n', '').replaceAll('=3D', '='))
          inBody = false
          socket.write('250 stored\r\n')
        } else if (part === 'DATA') {
          inBody = true
          socket.write('354 go on\r\n')
        } else {
          socket.write(part === 'QUIT' ? '221 bye\r\n' : '250 ok\r\n')
        }
      }
    })
  }

  /** The address in the newest email to that person which matches. */
  linkFor(email: string, pattern: RegExp): Promise<string> {
    return until(`an email to ${email}`, () => {
      const message = this.messages.findLast((text) => text.includes(email) && pattern.test(text))
      return message && pattern.exec(message)![0].replaceAll('&amp;', '&')
    })
  }
}

/** One web and one worker process, as in production, with a scripted model. */
export class Stack {
  readonly mailbox = new Mailbox()
  /** Everything both processes printed. */
  output = ''
  url = ''
  private env: NodeJS.ProcessEnv = {}
  private running = new Map<'web' | 'worker', ChildProcess>()

  async start(): Promise<void> {
    // The dedicated test database number (`REDIS_DB` in .env.test).
    await redis.flushdb()
    const port = await freePort()
    this.url = `http://127.0.0.1:${port}`
    this.env = {
      ...process.env,
      NODE_ENV: 'test',
      HOST: '127.0.0.1',
      PORT: String(port),
      APP_URL: this.url,
      LOG_LEVEL: 'info',
      EXTENSIONS: EXTENSION,
      UPDATE_CHECK_ENABLED: 'false',
      MAIL_TRANSPORT: 'smtp',
      MAIL_FROM_NAME: 'Agento',
      MAIL_FROM_ADDRESS: 'no-reply@agento.test',
      MAIL_HOST: '127.0.0.1',
      MAIL_PORT: String(await this.mailbox.listen()),
      MAIL_SECURE: 'false',
    }
    await Promise.all([this.startWeb(), this.startWorker()])
  }

  async startWeb(): Promise<void> {
    this.run('web', 'bin/server.ts')
    await until(
      'the web process',
      () =>
        fetch(`${this.url}/api/v1/instance`).then(
          (response) => response.ok,
          () => false
        ),
      60_000
    )
  }

  async startWorker(): Promise<void> {
    const from = this.output.length
    this.run('worker', 'bin/worker.ts')
    await until(
      'the worker process',
      () => this.output.slice(from).includes('Worker serving queues'),
      60_000
    )
  }

  private run(name: 'web' | 'worker', file: string): void {
    const child = spawn(process.execPath, ['--import=@poppinss/ts-exec', file], {
      cwd: ROOT,
      env: this.env,
      stdio: ['ignore', 'pipe', 'pipe'],
    })
    for (const stream of [child.stdout, child.stderr]) {
      stream.setEncoding('utf8').on('data', (text: string) => (this.output += text))
    }
    this.running.set(name, child)
    // A test run that ends early must not leave its processes behind.
    process.once('exit', () => child.kill('SIGKILL'))
  }

  async stop(name: 'web' | 'worker', signal: NodeJS.Signals = 'SIGTERM'): Promise<void> {
    const child = this.running.get(name)
    this.running.delete(name)
    if (!child || child.exitCode !== null || child.signalCode !== null) return
    const exited = new Promise((resolve) => child.once('exit', resolve))
    child.kill(signal)
    // A process that ignores the signal must not outlive the suite.
    const force = setTimeout(() => child.kill('SIGKILL'), 20_000)
    await exited
    clearTimeout(force)
  }

  async close(): Promise<void> {
    await Promise.all([this.stop('web'), this.stop('worker')])
    this.mailbox.close()
    if (process.env.E2E_LOG) writeFileSync(process.env.E2E_LOG, this.output)
  }
}
