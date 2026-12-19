import { test } from '@japa/runner'
import SecretTextDetector from '#services/secrets/secret_text_detector'
import {
  scrubCredentialText,
  scrubSecretText,
  scrubSecretsInValue,
} from '#services/secrets/secret_patterns'
import { normalizeSecretHost } from '#services/secrets/user_secret_service'

const SK_SECRET = 'sk-proj-abcdefghijklmnopqrstuvwx'

test.group('SecretTextDetector (K041, SCR-06)', () => {
  test('detects and redacts an sk- provider key in prose', ({ assert }) => {
    const detector = new SecretTextDetector()
    const result = detector.redact(`Here is my key ${SK_SECRET} for the assistant`)

    assert.isTrue(result.detected)
    assert.notInclude(result.redactedText, SK_SECRET)
    assert.include(result.redactedText, '[redacted]')
    assert.include(result.redactedText, 'Here is my key')
  })

  test('detects bearer tokens and credential assignments', ({ assert }) => {
    const detector = new SecretTextDetector()

    const bearer = detector.redact('Authorization: Bearer abcdef0123456789token')
    assert.isTrue(bearer.detected)
    assert.equal(bearer.redactedText, 'Authorization: [redacted] [redacted]')

    const bareBearer = detector.redact('header was Bearer abcdef0123456789token ok')
    assert.equal(bareBearer.redactedText, 'header was Bearer [redacted] ok')

    const assignment = detector.redact('api_key = mysupersecretvalue123')
    assert.isTrue(assignment.detected)
    assert.equal(assignment.redactedText, 'api_key = [redacted]')

    const password = detector.redact('password: hunter2-is-great')
    assert.isTrue(password.detected)
    assert.notInclude(password.redactedText, 'hunter2')
  })

  test('detects known token shapes (JWT, GitHub, AWS, Google, Slack)', ({ assert }) => {
    const detector = new SecretTextDetector()
    const shapes = [
      'eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.SflKxwRJSMeKKF2QT4fwpMeJf36POk6yJV_adQssw5c',
      'ghp_1234567890abcdefghij1234567890abcd',
      'AKIAIOSFODNN7EXAMPLE',
      'AIzaSyA1234567890abcdefghijklmnopqrstu',
      'xoxb-123456789012-abcdefghijkl',
    ]

    for (const shape of shapes) {
      const result = detector.redact(`value: ${shape}`)
      assert.isTrue(result.detected, `expected detection for ${shape.slice(0, 12)}…`)
      assert.notInclude(result.redactedText, shape)
    }
  })

  test('normal text is untouched: prose, long Arabic sentences and URLs', ({ assert }) => {
    const detector = new SecretTextDetector()
    const samples = [
      'Please summarize the meeting notes from yesterday and remind me tomorrow at nine.',
      'اجمع لي كل النقاط المهمة من الاجتماع اللي حصل امبارح وجهزلي ملخص مرتب بالعربي علشان ابعته للفريق قبل بكرة الصبح بدري',
      'Open https://api.openai.com/v1/chat/completions and check the docs there',
      'The token budget for this task is roughly four thousand tokens', // no assignment value
      'I need a password manager recommendation, not an actual password', // keyword as noun
    ]

    for (const sample of samples) {
      const result = detector.redact(sample)
      assert.isFalse(result.detected, `false positive: ${sample.slice(0, 40)}…`)
      assert.equal(result.redactedText, sample)
    }
  })

  test('scrubCredentialText keeps the K039 step-redactor semantics', ({ assert }) => {
    assert.equal(scrubCredentialText(`Bearer ${SK_SECRET}`), 'Bearer [redacted]')
    assert.equal(scrubCredentialText(`key ${SK_SECRET} end`), 'key [redacted] end')
    assert.equal(scrubCredentialText('token=abc123 rest'), 'token=[redacted] rest')
    assert.equal(scrubCredentialText('plain text'), 'plain text')
  })

  test('scrubSecretsInValue redacts credential keys at any depth and strings anywhere', ({
    assert,
  }) => {
    const scrubbed = scrubSecretsInValue({
      userId: 'u1',
      apiKey: 'whatever-value',
      nested: { password: 'hunter2-is-great', note: `used ${SK_SECRET} here` },
      list: [`Bearer ${SK_SECRET}`, 'fine'],
      count: 3,
    }) as Record<string, unknown>

    assert.equal(scrubbed.userId, 'u1')
    assert.equal(scrubbed.apiKey, '[redacted]')
    const nested = scrubbed.nested as Record<string, unknown>
    assert.equal(nested.password, '[redacted]')
    assert.notInclude(String(nested.note), SK_SECRET)
    const list = scrubbed.list as string[]
    assert.equal(list[0], 'Bearer [redacted]')
    assert.equal(list[1], 'fine')
    assert.equal(scrubbed.count, 3)
  })

  test('scrubSecretsInValue scrubs Error message and stack', ({ assert }) => {
    const error = new Error(`call failed with ${SK_SECRET}`)
    const scrubbed = scrubSecretsInValue({ err: error }) as { err: Error }

    assert.instanceOf(scrubbed.err, Error)
    assert.notInclude(scrubbed.err.message, SK_SECRET)
    assert.notInclude(scrubbed.err.stack ?? '', SK_SECRET)
  })

  test('K041-R3: depth-capped values are replaced, not passed through unscrubbed', ({ assert }) => {
    let deep: Record<string, unknown> = { secret: 'sk-deep-value-0123456789' }
    for (let index = 0; index < 15; index += 1) {
      deep = { level: deep }
    }
    const scrubbed = scrubSecretsInValue(deep)
    const serialized = JSON.stringify(scrubbed)
    assert.notInclude(serialized, 'sk-deep-value')
    assert.include(serialized, '[redacted-depth]')
  })

  test('K041-R3: non-plain instances are rebuilt from scrubbed own props; bytes under credential keys get the bytes marker', ({
    assert,
  }) => {
    class Row {
      label = 'kept'
      ciphertext = Buffer.from('cipher-bytes')
      handler = () => 'skipped'
    }
    const scrubbed = scrubSecretsInValue({ row: new Row() }) as {
      row: Record<string, unknown>
    }
    assert.equal(scrubbed.row.label, 'kept')
    assert.equal(scrubbed.row.ciphertext, '[redacted-bytes]')
    assert.notProperty(scrubbed.row, 'handler')
  })

  test('K041-R3: extended credential keys (nonce, wrappedKey, cookie) lose their values', ({
    assert,
  }) => {
    const scrubbed = scrubSecretsInValue({
      nonce: Buffer.from('nonce-bytes'),
      wrappedKey: Buffer.from('wrapped-bytes'),
      cookie: 'session=abc123',
      setCookie: 'session=abc123',
      note: 'fine',
    }) as Record<string, unknown>
    assert.equal(scrubbed.nonce, '[redacted-bytes]')
    assert.equal(scrubbed.wrappedKey, '[redacted-bytes]')
    assert.equal(scrubbed.cookie, '[redacted]')
    assert.equal(scrubbed.setCookie, '[redacted]')
    assert.equal(scrubbed.note, 'fine')
  })

  test('K041-R3: Error custom props and cause survive scrubbed', ({ assert }) => {
    const cause = new Error(`root cause ${SK_SECRET}`)
    const error = new Error('wrapper failed') as Error & Record<string, unknown>
    error.providerId = 'p-1'
    error.apiKey = 'sk-custom-prop-value-01234'
    error.cause = cause

    const scrubbed = scrubSecretsInValue({ err: error }) as { err: Error & Record<string, unknown> }
    assert.equal(scrubbed.err.providerId, 'p-1')
    assert.equal(scrubbed.err.apiKey, '[redacted]')
    const scrubbedCause = scrubbed.err.cause as Error
    assert.instanceOf(scrubbedCause, Error)
    assert.notInclude(scrubbedCause.message, SK_SECRET)
  })

  test('scrubSecretText leaves ordinary long base64-ish ids without credential shape alone', ({
    assert,
  }) => {
    // Documented limit (SCR-05): a bare high-entropy string with no
    // credential shape is not judged a secret.
    const sample = 'session_9f8e7d6c5b4a39281706fedcba98765432'
    assert.equal(scrubSecretText(sample), sample)
  })
})

test.group('normalizeSecretHost (SCR-04)', () => {
  test('normalizes bare hosts, ports and URLs to the bare hostname', ({ assert }) => {
    assert.equal(normalizeSecretHost('API.OpenAI.COM'), 'api.openai.com')
    assert.equal(normalizeSecretHost('api.openai.com:443'), 'api.openai.com')
    assert.equal(normalizeSecretHost('https://api.openai.com/v1/models'), 'api.openai.com')
    assert.equal(normalizeSecretHost(' api.anthropic.com. '), 'api.anthropic.com')
  })

  test('rejects non-hosts', ({ assert }) => {
    assert.isNull(normalizeSecretHost(''))
    assert.isNull(normalizeSecretHost('not a host'))
    assert.isNull(normalizeSecretHost('https://'))
    assert.isNull(normalizeSecretHost('-bad-.example.com'))
    assert.isNull(normalizeSecretHost('exam ple.com'))
  })

  test('K041-R4: the port segment must be numeric and in range', ({ assert }) => {
    assert.equal(normalizeSecretHost('api.openai.com:443'), 'api.openai.com')
    assert.equal(normalizeSecretHost('api.openai.com:65535'), 'api.openai.com')
    assert.isNull(normalizeSecretHost('api.openai.com:anything'))
    assert.isNull(normalizeSecretHost('api.openai.com:443@evil.example.com'))
    assert.isNull(normalizeSecretHost('api.openai.com:0'))
    assert.isNull(normalizeSecretHost('api.openai.com:65536'))
    assert.isNull(normalizeSecretHost('api.openai.com:443:22'))
  })
})
