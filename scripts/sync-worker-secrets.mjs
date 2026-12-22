// Copies the Node deployment's settings to the accesshub Worker, so both use the
// same keys, database and OAuth clients. Values never appear in the output.
//   ssh HOST 'sudo cat /etc/accesshub/web.env' | node scripts/sync-worker-secrets.mjs [--dry-run]
import { spawnSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { pathToFileURL } from 'node:url'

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

export function planSecrets(source, required = requiredSecrets()) {
  const secrets = {}
  for (const name of [...required, ...OPTIONAL]) if (source[name]) secrets[name] = source[name]
  const absent = required.filter((name) => !secrets[name])
  const kept = absent.filter((name) => KEEP_WHEN_ABSENT.includes(name))
  const problems = absent.filter((name) => !kept.includes(name)).map((name) => `${name} is missing`)
  if (secrets.SMTP_HOST && !/(^|\.)mailjet\.com$/i.test(secrets.SMTP_HOST)) problems.push('SMTP_HOST must be Mailjet: the Worker sends mail through its HTTPS API')
  if (source.PRIVATE_SERVICES) problems.push('PRIVATE_SERVICES is set: a Worker cannot reach a private network, so move those services first')
  return { secrets, kept, problems }
}

function main() {
  const { secrets, kept, problems } = planSecrets(parseEnvironmentFile(readFileSync(0, 'utf8')))
  console.log(`Settings found: ${Object.keys(secrets).join(', ') || 'none'}`)
  if (kept.length) console.log(`Not in the input, so the Worker keeps its value: ${kept.join(', ')}`)
  if (secrets.DATABASE_URL) {
    const { hostname, pathname } = new URL(secrets.DATABASE_URL)
    console.log(`Database: ${hostname}${pathname} (must match the origin of the HYPERDRIVE binding)`)
  }
  if (problems.length) {
    console.error(`Nothing was changed:\n- ${problems.join('\n- ')}`)
    process.exit(1)
  }
  if (process.argv.includes('--dry-run')) return console.log('Dry run: nothing was changed.')
  const result = spawnSync('pnpm', ['exec', 'wrangler', 'secret', 'bulk', '--name', 'accesshub'], {
    input: JSON.stringify(secrets),
    stdio: ['pipe', 'inherit', 'inherit'],
  })
  process.exit(result.status ?? 1)
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main()
