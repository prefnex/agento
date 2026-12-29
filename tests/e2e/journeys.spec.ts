import { createHash, randomBytes, randomUUID } from 'node:crypto'
import { test } from '@japa/runner'
import { TOTP } from 'otpauth'
import limiter from '@adonisjs/limiter/services/main'
import ActivityEntry from '#models/activity_log'
import { textPdfBytes } from '#tests/unit/files/file_fixtures'
import { AppClient } from './app_client.js'
import { address, admin, person, PASSWORD } from './people.js'
import { Stack, until } from './stack.js'

const stack = new Stack()

const signup = (email: string) => ({
  fullName: 'New Person',
  email,
  password: PASSWORD,
  passwordConfirmation: PASSWORD,
  ageConfirmed: true,
  locale: 'en',
  timezone: 'Africa/Cairo',
})

/** Signs up, follows the emailed link and signs in, as a new person does. */
async function newAccount(email: string): Promise<AppClient> {
  const client = new AppClient(stack.url)
  const created = await client.ok('post', '/auth/signup', signup(email))
  if (created.status !== 'verification_required') throw new Error('the email was not asked for')
  const link = await stack.mailbox.linkFor(
    email,
    /http:\/\/[^\s"<]+\/verify-email\/confirm\/[^\s"<]+/
  )
  const confirmed = await fetch(link, { redirect: 'manual' })
  if (confirmed.status !== 302) throw new Error(`the link answered ${confirmed.status}`)
  return client.useToken(await client.ok('post', '/auth/login', { email, password: PASSWORD }))
}

/** A browser as far as these pages need one: cookies, and the CSRF token from them. */
class Browser {
  private cookies = new Map<string, string>()

  async visit(path: string, form?: Record<string, string>): Promise<Response> {
    const response = await fetch(new URL(path, stack.url), {
      method: form ? 'POST' : 'GET',
      redirect: 'manual',
      headers: {
        'cookie': [...this.cookies].map(([name, value]) => `${name}=${value}`).join('; '),
        'x-inertia': 'true',
        'x-xsrf-token': decodeURIComponent(this.cookies.get('XSRF-TOKEN') ?? ''),
      },
      body: form && new URLSearchParams(form),
    })
    for (const cookie of response.headers.getSetCookie()) {
      const [, name, value] = /^([^=]+)=([^;]*)/.exec(cookie)!
      this.cookies.set(name, value)
    }
    return response
  }
}

test.group('E2E journeys (K103)', (group) => {
  group.setup(async () => {
    await admin()
    await stack.start()
    return () => stack.close()
  })

  test('sign-up to reply: email link, sign-in, stream, growing text, history', async ({
    assert,
  }) => {
    const app = await newAccount(address('journey'))
    await app.connect()
    const chat = await app.mainConversation()
    await app.send(chat, 'count slowly')
    const reply = await app.reply(chat, 'n20')

    const drafts = app.drafts(chat).filter(Boolean)
    assert.isAbove(new Set(drafts).size, 2)
    for (const [index, draft] of drafts.entries()) {
      if (index > 0) assert.isTrue(draft.startsWith(drafts[index - 1]), 'the text only grows')
    }
    assert.isTrue(reply.content.startsWith(drafts.at(-1)!.trim()))
    await until('the change event', () => {
      return app.events.some(({ type }) => type === 'conversation.changed')
    })
    const messages = await app.messages(chat)
    assert.deepEqual(
      messages.map(({ role }) => role),
      ['user', 'assistant']
    )
  })

  test('2FA set up in the app is asked for at the next sign-in', async ({ assert }) => {
    const email = address('two-factor')
    const app = await person(stack, 'two-factor')
    const early = await app.request('post', '/settings/security/2fa/setup')
    assert.equal(early.code, 'REAUTH_REQUIRED')
    await app.ok('post', '/auth/reauth', { password: PASSWORD })
    const { manualSecret } = await app.ok('post', '/settings/security/2fa/setup')
    const code = () => TOTP.generate({ secret: manualSecret })
    const { recoveryCodes } = await app.ok('post', '/settings/security/2fa/confirm', {
      code: code(),
    })
    await app.ok('post', '/auth/logout')
    const signedOut = await app.request('get', '/me')
    assert.equal(signedOut.status, 401)

    const again = new AppClient(stack.url)
    const step = await again.ok('post', '/auth/login', { email, password: PASSWORD })
    assert.equal(step.status, 'two_factor_required')
    await again.useToken(
      await again.ok('post', '/auth/login/2fa', {
        challenge: step.challenge,
        code: recoveryCodes[0],
      })
    )
    const me = await again.ok('get', '/me')
    assert.equal(me.user.email, email)
  })

  test('sign-in through the browser gives the app its own token', async ({ assert }) => {
    const email = address('browser')
    await person(stack, 'browser')
    const verifier = randomBytes(32).toString('base64url')
    const query = {
      state: randomUUID(),
      code_challenge: createHash('sha256').update(verifier).digest('base64url'),
      code_challenge_method: 'S256',
    }
    const authorize = `/app/authorize?${new URLSearchParams(query)}`
    const browser = new Browser()
    const turnedAway = await browser.visit(authorize)
    assert.match(turnedAway.headers.get('location')!, /\/login/)
    await browser.visit('/login')
    await browser.visit('/login', { email, password: PASSWORD })
    await browser.visit('/app/authorize', query)
    const page = await browser.visit(authorize)
    const { props } = (await page.json()) as { props: { callbackUrl: string } }
    const callback = new URL(props.callbackUrl)
    assert.equal(callback.protocol, 'agento:')
    assert.equal(callback.searchParams.get('state'), query.state)

    const app = new AppClient(stack.url)
    await app.useToken(
      await app.ok('post', '/auth/browser/exchange', {
        code: callback.searchParams.get('code'),
        codeVerifier: verifier,
      })
    )
    const me = await app.ok('get', '/me')
    assert.equal(me.user.email, email)
  })

  test('a PDF is answered from its content', async ({ assert }) => {
    const app = await person(stack, 'files')
    const chat = await app.mainConversation()
    const form = new FormData()
    const pdf = new Uint8Array(
      textPdfBytes('The secret word of this short letter is FILE-CODE-7421 today')
    )
    form.set('file', new File([pdf], 'word.pdf', { type: 'application/pdf' }))
    form.set('caption', 'what is in the file')
    form.set('clientMessageId', randomUUID())
    await app.ok('post', `/conversations/${chat}/files`, form)
    const reply = await app.reply(chat, 'FILE-CODE-7421', 40_000)
    assert.equal(reply.role, 'assistant')
  })

  test('a sensitive step waits, the app approves, and the work finishes', async ({ assert }) => {
    const app = await person(stack, 'approval')
    await app.connect()
    const chat = await app.mainConversation()
    await app.send(chat, 'send the parcel')
    const card = await until('the approval card', async () => {
      const messages = await app.messages(chat)
      return messages.find((message) => message.card?.type === 'approval')?.card
    })
    assert.equal(card.status, 'pending')
    const stranger = await person(stack, 'approval-stranger')
    const foreign = await stranger.request('post', `/approvals/${card.id}/decide`, {
      decision: 'approve',
    })
    assert.equal(foreign.code, 'APPROVAL_NOT_FOUND')

    await app.ok('post', `/approvals/${card.id}/decide`, { decision: 'approve' })
    await app.reply(chat, 'The tool has finished.')
    const twice = await app.request('post', `/approvals/${card.id}/decide`, { decision: 'reject' })
    assert.equal(twice.code, 'APPROVAL_CLOSED')
    const entries = await ActivityEntry.query().where('userId', app.userId)
    assert.isTrue(entries.some(({ action }) => action.startsWith('approval.')))
  })

  test('a question is answered while a long task is still working (OVR-43)', async ({ assert }) => {
    const app = await person(stack, 'long-task')
    const chat = await app.mainConversation()
    await app.send(chat, 'plan the long job')
    await until('the task to run', async () => {
      const { tasks } = await app.ok('get', '/tasks')
      return JSON.stringify(tasks).includes('"running"')
    })
    await app.send(chat, 'say quick')
    await app.reply(chat, 'You asked me to say quick', 10_000)
    const { tasks } = await app.ok('get', '/tasks')
    assert.include(JSON.stringify(tasks), '"running"', 'the answer came before the end')
    await until(
      'the task to end',
      async () => {
        const after = await app.ok('get', '/tasks')
        return JSON.stringify(after).includes('"completed"')
      },
      30_000
    )
  }).timeout(90_000)

  test("an instance's own rules refuse a sign-up, in the user's language (EXT-03)", async ({
    assert,
  }) => {
    const app = new AppClient(stack.url)
    const refused = await app.request('post', '/auth/signup', signup(address('refused')))
    assert.equal(refused.code, 'REGISTRATION_CLOSED')
    const waiting = await app.request('post', '/auth/signup', signup(address('waiting')))
    assert.equal(waiting.code, 'REGISTRATION_WAITLISTED')
    app.language = 'ar'
    const arabic = await app.request('post', '/auth/signup', signup(address('refused')))
    assert.match(arabic.message!, /[\u0600-\u06FF]/)
    assert.notMatch(refused.message!, /[\u0600-\u06FF]/)
  })

  test('the processes print no password, token, code or message', async ({ assert }) => {
    const email = address('quiet')
    await limiter.clear()
    const app = await newAccount(email)
    const link = await stack.mailbox.linkFor(email, /confirm\/[^\s"<]+/)
    const chat = await app.mainConversation()
    await app.send(chat, 'say PRIVATE-WORDS')
    await app.reply(chat, 'PRIVATE-WORDS')
    for (const secret of [app.token, PASSWORD, link.split('/')[1], 'PRIVATE-WORDS']) {
      assert.notInclude(stack.output, secret)
    }
  })
})
