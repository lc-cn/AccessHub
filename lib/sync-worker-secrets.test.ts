import assert from 'node:assert/strict'
import test from 'node:test'
import { parseEnvironmentFile, planSecrets, requiredSecrets } from '../scripts/sync-worker-secrets.mjs'

test('environment files keep literal characters and unwrap quotes', () => {
  assert.deepEqual(parseEnvironmentFile('# note\nA=x#y=z \nB="a \\"b\\" $c"\nC=\'d\\e\'\n\nD=\n'), { A: 'x#y=z', B: 'a "b" $c', C: 'd\\e', D: '' })
  assert.throws(() => parseEnvironmentFile('KEY=a\\b'), (error: Error) => error.message.startsWith('KEY ') && !error.message.includes('a\\b'))
})

test('only declared settings are copied and gaps are reported', () => {
  const required: string[] = requiredSecrets()
  assert.ok(required.includes('PROFILEHUB_CLIENT_SECRET'))
  const complete = Object.fromEntries(required.map((name) => [name, 'v']))
  const source = { ...complete, SMTP_HOST: 'in-v3.mailjet.com', EDGE_BRIDGE_SECRET: 'e', QQSIGN_PRIVATE_URL: 'http://10.0.0.1:1', NODE_ENV: 'production' }
  const plan = planSecrets(source)
  assert.deepEqual(plan.problems, [])
  assert.deepEqual(Object.keys(plan.secrets).sort(), [...required].sort())
  assert.deepEqual(planSecrets({ ...source, DATABASE_URL: '' }).problems, ['DATABASE_URL is missing'])
  assert.deepEqual(planSecrets({ ...source, SMTP_PORT: '' }).kept, ['SMTP_PORT'])
  assert.equal(planSecrets({ ...source, SMTP_HOST: 'smtp.example.com', PRIVATE_SERVICES: 'A=http://10.0.0.1' }).problems.length, 2)
})
