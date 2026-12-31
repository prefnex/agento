# Agento app API

The JSON API behind the Agento app. [`openapi.yaml`](openapi.yaml) is the
contract: the tests check every answer against it. This page says how the parts
work together.

Base address: `https://<your instance>/api/v1`.

## Every request

```
Authorization: Bearer <token>
X-Agento-Client: app/<version>; os=<windows|macos|linux|android|ios>
Accept-Language: ar
Accept: application/json
```

A success is `{ "data": ... }`, or `204` with no body. Ignore fields and event
types you do not know: they can be added at any time.

## Signing in

1. `GET /instance` says what this instance allows: sign-up, terms, minimum age.
2. `POST /auth/signup`, or `POST /auth/login`. The answer has a `status`:
   - `signed_in`: keep `token` in the system's secure storage. It is shown once.
   - `verification_required`: the user opens the emailed link, then signs in.
   - `two_factor_required`: send `challenge` and the code to
     `POST /auth/login/2fa` within 5 minutes.
3. `GET /me` for the user, and for what the account still has to do.

A token ends when its device is signed out, or after 90 days without use.

### Through the browser

Needed for a Passkey, and works for every other way too.

1. Make a random `codeVerifier` and `state`, and keep them.
2. Open `https://<instance>/app/authorize?state=...&code_challenge=...&code_challenge_method=S256`,
   where `code_challenge` is the unpadded base64url SHA-256 of `codeVerifier`.
3. The browser opens `agento://auth/callback?code=...&state=...`. Check `state`.
4. Send `code` and `codeVerifier` to `POST /auth/browser/exchange` within
   5 minutes. A code works once.

## Messages and live replies

1. `GET /conversations`, then `GET /conversations/{id}/messages`.
2. Open `GET /live?uid=<new uuid>` with the same headers. It is a stream of
   Server-Sent Events. The browser's `EventSource` cannot send headers, so use
   `fetch` and read the body.
3. When the first bytes arrive, `POST /live/subscribe` with that `uid` and the
   channel `users/{userId}/live`.
4. `POST /conversations/{id}/messages` with a new `clientMessageId`. It answers
   `202`; the reply comes later:
   - `conversation.draft`: the reply so far. Replace what you show, don't append.
   - `conversation.changed`: a message was stored. Read the conversation again
     and drop its draft.
   - `assistant.changed`: read `/me` again.
   - `assistant.expression`: what the assistant's character shows now. Skip it if
     your app has no character.
   - `account.changed`: something else changed, here or on another device. Read
     what is on the screen again.

Messages sent within two seconds of each other get one reply, so the first words
come at least two seconds after sending.

### When the connection drops

- A comment line arrives every 30 seconds. A stream that is silent for longer is
  dead: open another with a new `uid`, subscribe, and read the open conversation
  again. Missed events are not repeated.
- Wait longer after each failure, and add some randomness.
- Repeat a send that got no answer with the **same** `clientMessageId`. It is
  stored once however many times it is sent.
- If the server's worker dies in the middle of a reply, the reply comes by
  itself, about a minute and a half later.

## Voice conversation

Offer it only when `voiceAvailable` is true. Sound is 16-bit little-endian mono
PCM at the `sampleRate` of `ready`, both ways.

1. `POST /conversations/{id}/voice` gives a `ticket` that works once, within
   `expiresInSeconds`.
2. Connect a WebSocket to `wss://<instance>/voice/live` and send
   `{ "type": "start", "ticket": "..." }`. Never put the ticket in the address.
3. After `ready`, send the microphone as binary messages of about 100 ms each,
   with echo cancellation on. Keep sending during silence: it tells the server
   that the user stopped. A message is 64 KB at most.
4. What comes back:
   - A binary message: the assistant's voice. Play it after what came before.
   - `clip`: the next binary message is a whole file of `mimeType`, not PCM.
   - `user-speaking`: stop playing at once, and drop what is waiting.
   - `user-silent`, `answer-done`, and `working` with `on`: for what the screen
     shows. The assistant works on a request while `on` is true, and answers after.
   - `ended`: it is over. `reason` is `user`, `idle` (two minutes of quiet),
     `allowance`, `failed`, `restart`, `signed_out` or `refused` (bad ticket).
5. Send `{ "type": "end" }` to finish.

What both sides said is in the conversation as messages, and arrives by
`conversation.changed`. An approval is given with its button only.

## Errors

```json
{ "errors": [{ "code": "APPROVAL_CLOSED", "message": "...", "reason": "approved" }] }
```

Decide by `code` and `reason`; `message` is for the user, in their language.
`E_VALIDATION_ERROR` (422) also has the `field` of each error.

| Status | Code                        | What to do                                               |
| ------ | --------------------------- | -------------------------------------------------------- |
| 401    | `E_UNAUTHORIZED_ACCESS`     | Drop the token and show sign-in                          |
| 403    | `EMAIL_NOT_VERIFIED`        | Ask for the email link; `POST /auth/verify-email/resend` |
| 403    | `TERMS_ACCEPTANCE_REQUIRED` | Show `GET /terms`, then `POST /terms/accept`             |
| 403    | `TWO_FACTOR_MANDATORY`      | Set it up under `/settings/security/2fa`                 |
| 403    | `ACCOUNT_CLOSED`            | Offer `POST /account/reopen`                             |
| 409    |                             | Something changed first: read again                      |
| 423    | `REAUTH_REQUIRED`           | `POST /auth/reauth` with the password, then repeat       |
| 429    | `E_TOO_MANY_REQUESTS`       | Wait for `Retry-After` seconds                           |
| 503    |                             | Try again later                                          |

## Checking a change

```
node ace test functional --files="tests/functional/api/**/*.spec.ts"
node ace test e2e
```

The second one starts real web and worker processes with a scripted model. It
needs the test database and Redis from `.env.test`, and sends nothing outside
the machine.
