// Copies the Node deployment's settings to the accesshub Worker, so both use the
// same keys, database and OAuth clients. Values never appear in the output.
//   ssh HOST 'sudo cat /etc/accesshub/web.env' | node scripts/sync-worker-secrets.mjs [--dry-run]
// --keep-database keeps the Worker's own database. The two keys that decrypt data
// stored in that database stay with it.
import { spawnSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { pathToFileURL } from 'node:url'
import { parseArgs } from 'node:util'

const CONFIG = new URL('../wrangler.jsonc', import.meta.url)
const OPTIONAL = ['AFDIAN_OAUTH_CLIENT_ID', 'AFDIAN_OAUTH_CLIENT_SECRET', 'GATEWAY_IDENTITY_SERVICES', 'GATEWAY_MAX_BODY_BYTES']
// The Node deployment may leave these to defaults or to the build. The Worker already has values.
const KEEP_WHEN_ABSENT = ['FRESH_SESSION_MAX_AGE_MINUTES', 'NEXT_PUBLIC_AFDIAN_URL', 'SMTP_PORT', 'SMTP_SECURE']

export function requiredSecrets(jsonc = readFileSync(CONFIG, 'utf8')) {
  return JSON.parse(jsonc.replace(/^\s*\/\/.*$/gm, '')).secrets.required
}

/** Reads a systemd EnvironmentFile. Unlike dotenv, "#" inside a value is literal. */
export function parseEnvironmentFile(text) {
  const values = {}
  for (const line of text.split(/\r?\n/)) {
    const match = /^\s*([A-Za-z_][A-Za-z0-9_]*)=(.*)$/.exec(line)
    if (!match) continue
    const [, name] = match
    const raw = match[2].trim()
    const quote = /^(["'])(.*)\1$/.exec(raw)
    if (quote) values[name] = quote[1] === '"' ? quote[2].replace(/\\(["\\`$])/g, '$1') : quote[2]
    else if (/["'\\]/.test(raw)) throw new Error(`${name} uses quoting this script does not support; set it by hand`)
    else values[name] = raw
  }
  return values
}
const DATABASE_BOUND = ['DATABASE_URL', 'BETTER_AUTH_SECRET', 'SERVICE_CREDENTIALS_KEY']

/** Returns only the parts that are safe to print; URL errors would include the password. */
export function describeDatabase(value) {
  let url
  try { url = new URL(value) } catch { return { problem: 'DATABASE_URL has an invalid format' } }
  const host = url.hostname.replace(/^\[|\]$/g, '').toLowerCase()
  // An unencoded "/" in the password can end the host early and leave the rest in the path.
  if (!/^postgres(ql)?:$/.test(url.protocol) || !host || /@/.test(url.pathname)) return { problem: 'DATABASE_URL has an invalid format' }
  const local = !/[.:]/.test(host) || /\.(local|internal|localhost)$/.test(host)
    || /^(0|10|127|169\.254|192\.168|172\.(1[6-9]|2\d|3[01]))\./.test(host) || /^(::|f[cd]|fe80)/.test(host)
  if (local) return { problem: 'DATABASE_URL points to a local or private address that a Worker cannot reach' }
  return { label: `${host}${url.pathname}` }
}

export function planSecrets(source, { keepDatabase = false, required = requiredSecrets() } = {}) {
  const keep = keepDatabase ? DATABASE_BOUND : []
  /** @type {Record<string, string>} */
  const secrets = {}
  for (const name of [...required, ...OPTIONAL]) if (source[name] && !keep.includes(name)) secrets[name] = source[name]
  const absent = required.filter((name) => !secrets[name])
  const kept = absent.filter((name) => KEEP_WHEN_ABSENT.includes(name) || keep.includes(name))
  const problems = absent.filter((name) => !kept.includes(name)).map((name) => `${name} is missing`)
  const database = secrets.DATABASE_URL ? describeDatabase(secrets.DATABASE_URL) : {}
  if (database.problem) problems.push(database.problem)
  if (secrets.SMTP_HOST && !/(^|\.)(resend|mailjet)\.com$/i.test(secrets.SMTP_HOST)) problems.push('SMTP_HOST must be Resend or Mailjet: the Worker sends mail through their HTTPS API')
  if (source.PRIVATE_SERVICES) problems.push('PRIVATE_SERVICES is set: a Worker cannot reach a private network, so move those services first')
  return { secrets, kept, problems, database: database.label }
}

function main() {
  // Unknown options are errors: a misspelled --dry-run must not write.
  const { values: options } = parseArgs({ options: { 'dry-run': { type: 'boolean' }, 'keep-database': { type: 'boolean' } } })
  const { secrets, kept, problems, database } = planSecrets(parseEnvironmentFile(readFileSync(0, 'utf8')), {
    keepDatabase: options['keep-database'],
  })
  console.log(`Settings found: ${Object.keys(secrets).join(', ') || 'none'}`)
  if (kept.length) console.log(`The Worker keeps its own value for: ${kept.join(', ')}`)
  if (database) console.log(`Database: ${database} (must match the origin of the HYPERDRIVE binding)`)
  if (problems.length) {
    console.error(`Nothing was changed:\n- ${problems.join('\n- ')}`)
    process.exit(1)
  }
  if (options['dry-run']) return console.log('Dry run: nothing was changed.')
  const result = spawnSync('pnpm', ['exec', 'wrangler', 'secret', 'bulk', '--name', 'accesshub'], {
    input: JSON.stringify(secrets),
    stdio: ['pipe', 'inherit', 'inherit'],
  })
  process.exit(result.status ?? 1)
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main()
