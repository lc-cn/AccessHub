import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import { parseEnvironmentFile, planSecrets, requiredSecrets } from '../scripts/sync-worker-secrets.mjs'

test('environment files keep literal characters and unwrap quotes', () => {
  assert.deepEqual(parseEnvironmentFile('# note\nA=x#y=z \nB="a \\"b\\" $c"\nC=\'d\\e\'\n\nD=\n'), { A: 'x#y=z', B: 'a "b" $c', C: 'd\\e', D: '' })
  assert.throws(() => parseEnvironmentFile('KEY=a\\b'), (error: Error) => error.message.startsWith('KEY ') && !error.message.includes('a\\b'))
})

test('only declared settings are copied and gaps are reported', () => {
  const required: string[] = requiredSecrets()
  assert.ok(required.includes('PROFILEHUB_CLIENT_SECRET'))
  const complete = Object.fromEntries(required.map((name) => [name, 'v']))
  complete.DATABASE_URL = 'postgresql://u:p@db.example.com/app'
  const source = { ...complete, SMTP_HOST: 'in-v3.mailjet.com', EDGE_BRIDGE_SECRET: 'e', QQSIGN_PRIVATE_URL: 'http://10.0.0.1:1', NODE_ENV: 'production' }
  const plan = planSecrets(source)
  assert.deepEqual(plan.problems, [])
  assert.equal(plan.database, 'db.example.com/app')
  assert.deepEqual(Object.keys(plan.secrets).sort(), [...required].sort())
  assert.deepEqual(planSecrets({ ...source, DATABASE_URL: '' }).problems, ['DATABASE_URL is missing'])
  assert.deepEqual(planSecrets({ ...source, SMTP_PORT: '' }).kept, ['SMTP_PORT'])
  assert.deepEqual(planSecrets({ ...source, SMTP_HOST: 'smtp.resend.com' }).problems, [])
  assert.equal(planSecrets({ ...source, SMTP_HOST: 'smtp.example.com', PRIVATE_SERVICES: 'A=http://10.0.0.1' }).problems.length, 2)
})

test('keeping the Worker database also keeps the keys that decrypt its data', () => {
  const source = Object.fromEntries((requiredSecrets() as string[]).map((name) => [name, 'v']))
  const plan = planSecrets({ ...source, SMTP_HOST: 'in-v3.mailjet.com', DATABASE_URL: 'postgresql://u:p@127.0.0.1/app' }, { keepDatabase: true })
  assert.deepEqual(plan.problems, [])
  assert.deepEqual([...plan.kept].sort(), ['BETTER_AUTH_SECRET', 'DATABASE_URL', 'SERVICE_CREDENTIALS_KEY'])
  for (const name of plan.kept) assert.equal(name in plan.secrets, false)
  assert.equal(plan.secrets.COMMERCE_INTERNAL_SECRET, 'v')
})

test('an unusable database address stops the copy without revealing the password', () => {
  const script = fileURLToPath(new URL('../scripts/sync-worker-secrets.mjs', import.meta.url))
  for (const url of ['postgresql://u:hunter2#/x@db.example.com:5432/app', 'postgresql://u:hunter2@db.example.com:bad/app', 'hunter2', 'postgresql://postgres.ref:12/hunter2@db.example.com/app', 'postgresql://u:hunter2@127.0.0.1/app', 'postgresql://u:hunter2@10.0.0.5/app', 'postgresql://u:hunter2@[::1]/app', 'postgresql://u:hunter2@postgres/app']) {
    const result = spawnSync(process.execPath, [script, '--dry-run'], { input: `DATABASE_URL=${url}\n`, encoding: 'utf8' })
    assert.equal(result.status, 1, url)
    assert.match(result.stderr, /DATABASE_URL (has an invalid format|points to a local)/)
    assert.doesNotMatch(result.stdout + result.stderr, /hunter2/)
  }
})

test('a misspelled option stops the copy', () => {
  const script = fileURLToPath(new URL('../scripts/sync-worker-secrets.mjs', import.meta.url))
  const result = spawnSync(process.execPath, [script, '--dryrun'], { input: '', encoding: 'utf8' })
  assert.notEqual(result.status, 0)
  assert.match(result.stderr, /ERR_PARSE_ARGS_UNKNOWN_OPTION/)
})
