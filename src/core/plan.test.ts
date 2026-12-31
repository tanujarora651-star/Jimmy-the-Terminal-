import assert from 'node:assert/strict'
import { test } from 'node:test'
import { chartForRule, planConfirmed, provenSetup, ruleForChart } from './plan.ts'
import type { RuleTest } from './guard.ts'

const proven = { verdict: 'PROVEN', expectancy: 0.2 } as RuleTest
const losing = { verdict: 'LOSING', expectancy: -0.1 } as RuleTest
const flat = { verdict: 'PROVEN', expectancy: 0 } as RuleTest

test('charts open on the rule that belongs to those candles', () => {
  assert.equal(ruleForChart('4h'), 'slow')
  assert.equal(ruleForChart('1d'), 'slow')
  assert.equal(ruleForChart('1h'), 'fast')
  assert.equal(ruleForChart('15m'), 'scalp')
  assert.equal(ruleForChart('5m'), 'scalp')
  assert.equal(chartForRule('slow'), '4h')
  assert.equal(chartForRule('fast'), '1h')
  assert.equal(chartForRule('scalp'), '15m')
})

test('waiting plans are unconfirmed, so they have no trade levels yet', () => {
  assert.equal(planConfirmed({ state: 'WAITING' }), false)
  assert.equal(planConfirmed({ state: 'SIGNAL' }), true)
  assert.equal(planConfirmed({ state: 'RUNNING' }), true)
  assert.equal(planConfirmed({ state: 'READY' }), true)
})

test('only proven fast and slow rules with positive expectancy count as setups', () => {
  assert.equal(provenSetup('slow', proven), true)
  assert.equal(provenSetup('fast', proven), true)
  assert.equal(provenSetup('slow', losing), false)
  assert.equal(provenSetup('fast', flat), false)
  assert.equal(provenSetup('scalp', proven), false)
  assert.equal(provenSetup('slow', null), false)
})
