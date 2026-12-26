import { unit as test } from '../testpup.js'
import {
  isOwnerPubkey,
  isRateLimited,
  incrementAttempt
} from '../../worker/auth.js'
import {
  scorePassphrase,
  makeSession
} from '../../assets/lib/keys.js'

// isOwnerPubkey
test('isOwnerPubkey: matching pubkey returns true', t => {
  t.ok(isOwnerPubkey('abc123', { OWNER: 'abc123' }))
})

test('isOwnerPubkey: trims whitespace from env.OWNER', t => {
  t.ok(isOwnerPubkey('abc123', { OWNER: '  abc123  ' }))
})

test('isOwnerPubkey: mismatched pubkey returns false', t => {
  t.falsy(isOwnerPubkey('abc123', { OWNER: 'xyz' }))
})

test('isOwnerPubkey: missing pubkey returns false', t => {
  t.falsy(isOwnerPubkey(null, { OWNER: 'abc123' }))
  t.falsy(isOwnerPubkey('', { OWNER: 'abc123' }))
})

test('isOwnerPubkey: missing env.OWNER returns false', t => {
  t.falsy(isOwnerPubkey('abc123', {}))
  t.falsy(isOwnerPubkey('abc123', { OWNER: '' }))
})

// isRateLimited
test('isRateLimited: null record is not limited', t => {
  t.falsy(isRateLimited(null, Date.now(), 6))
})

test('isRateLimited: under max attempts is not limited', t => {
  t.falsy(isRateLimited({ count: 3, resetAt: Date.now() + 10000 }, Date.now(), 6))
})

test('isRateLimited: at max attempts is limited', t => {
  t.ok(isRateLimited({ count: 6, resetAt: Date.now() + 10000 }, Date.now(), 6))
})

test('isRateLimited: over max attempts is limited', t => {
  t.ok(isRateLimited({ count: 10, resetAt: Date.now() + 10000 }, Date.now(), 6))
})

test('isRateLimited: expired window is not limited even at max', t => {
  t.falsy(isRateLimited({ count: 6, resetAt: Date.now() - 1 }, Date.now(), 6))
})

// incrementAttempt
test('incrementAttempt: first attempt returns count 1', t => {
  const record = incrementAttempt(null, Date.now(), 60000)
  t.is(record.count, 1)
})

test('incrementAttempt: subsequent attempt increments count', t => {
  const now = Date.now()
  const record = incrementAttempt({ count: 2, resetAt: now + 60000 }, now, 60000)
  t.is(record.count, 3)
})

test('incrementAttempt: expired window resets count to 1', t => {
  const now = Date.now()
  const record = incrementAttempt({ count: 5, resetAt: now - 1 }, now, 60000)
  t.is(record.count, 1)
})

test('incrementAttempt: new window sets future resetAt', t => {
  const now = Date.now()
  const record = incrementAttempt(null, now, 60000)
  t.ok(record.resetAt > now)
})

test('incrementAttempt: existing window preserves resetAt', t => {
  const now = Date.now()
  const resetAt = now + 50000
  const record = incrementAttempt({ count: 1, resetAt }, now, 60000)
  t.is(record.resetAt, resetAt)
})

// scorePassphrase (from keys.js)
test('scorePassphrase: short weak phrase scores 0', t => {
  t.is(scorePassphrase('abc').score, 0)
})

test('scorePassphrase: long multi-word phrase scores higher', t => {
  t.ok(scorePassphrase('correct horse battery staple').score >= 3)
})

test('scorePassphrase: returns flavor string', t => {
  t.ok(typeof scorePassphrase('test').flavor === 'string')
})

// makeSession (from keys.js)
test('makeSession: returns token and expires', t => {
  const session = makeSession()
  t.ok(typeof session.token === 'string' && session.token.length > 0)
  t.ok(session.expires > Date.now())
})

test('makeSession: default TTL is ~7 days', t => {
  const session = makeSession()
  const sevenDays = 7 * 24 * 60 * 60 * 1000
  t.ok(session.expires > Date.now() + sevenDays - 5000)
})
