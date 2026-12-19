/**
 * In-container tool script (K068 synthetic tool): reads the exec
 * request JSON from EXEC_REQUEST_JSON, runs the named tool, and
 * prints exactly one JSON line — `{ result }` or `{ error }` — for
 * the executor host process to turn into the result record.
 *
 * Only the synthetic `executor_echo` tool ships in the shell (EX-20:
 * no production isolated feature is invented to fill the shelf).
 * Real isolated tools land here with their own consumers and TDRs.
 * The script is dependency-free and runs read-only.
 */

let request
try {
  request = JSON.parse(process.env.EXEC_REQUEST_JSON ?? '')
} catch {
  process.stdout.write(`${JSON.stringify({ error: 'invalid_exec_request' })}\n`)
  process.exit(0)
}

const args =
  request !== null &&
  typeof request === 'object' &&
  !Array.isArray(request) &&
  request.args !== null &&
  typeof request.args === 'object' &&
  !Array.isArray(request.args)
    ? request.args
    : {}

switch (request?.toolName) {
  case 'executor_echo':
    process.stdout.write(
      `${JSON.stringify({ result: { echoed: args, networkAllowlist: request.networkAllowlist ?? [] } })}\n`
    )
    break
  default:
    process.stdout.write(`${JSON.stringify({ error: 'unknown_tool' })}\n`)
}
