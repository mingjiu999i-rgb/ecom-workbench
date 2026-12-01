const assert = require('node:assert/strict')
const { test } = require('node:test')
const fs = require('node:fs')
const ts = require('typescript')
require.extensions['.ts'] = (module, filename) => module._compile(ts.transpileModule(fs.readFileSync(filename, 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText, filename)
const { rankedRefundStores, visibleRefundClients, refundOrderDayChanges } = require('../src/utils/overviewRefundDisplay.ts')

test('ranking is by today addition; added-only keeps unknown rows and client grouping', () => {
  const a = { storeId: 'a', name: 'A', added: 8, reduced: 0, amount: 8, unknownBalances: 0 }
  const b = { storeId: 'b', name: 'B', added: 20, reduced: 0, amount: 20, unknownBalances: 0 }
  const unknown = { storeId: 'u', name: '待核对', added: null, reduced: null, amount: null, unknownBalances: 1 }
  const none = { storeId: 'n', name: '无变化', added: 0, reduced: 0, amount: 0, unknownBalances: 0 }
  const reduced = { storeId: 'r', name: '仅调减', added: 0, reduced: 7, amount: -7, unknownBalances: 0 }
  const summary = { clients: [{ clientId: 'c1', name: '甲', stores: [a, unknown] }, { clientId: 'c2', name: '乙', stores: [b, none, reduced] }] }
  assert.deepEqual(rankedRefundStores(summary, false).map(row => row.store.storeId), ['b', 'a', 'r', 'u'])
  assert.deepEqual(rankedRefundStores(summary, true).map(row => row.store.storeId), ['b', 'a', 'u'])
  assert.deepEqual(visibleRefundClients(summary, true).map(client => client.stores.map(store => store.storeId)), [['a', 'u'], ['b']])
})

test('expanded original-order-day detail groups observations without inventing amounts or dates', () => {
  const changes = [
    { id: '1', date: '2026-12-01', observedAt: '2026-12-01T01:00:00Z', storeId: 's', orderDate: '2026-11-29', before: 10, after: 20, amount: 10 },
    { id: '2', date: '2026-12-01', observedAt: '2026-12-01T02:00:00Z', storeId: 's', orderDate: '2026-11-29', before: 20, after: 17, amount: -3 },
    { id: '3', date: '2026-12-01', observedAt: '2026-12-01T03:00:00Z', storeId: 's', orderDate: '2026-11-28', before: 0, after: 5, amount: 5 },
    { id: '4', date: '2026-11-30', observedAt: '2026-11-30T03:00:00Z', storeId: 's', orderDate: '2026-11-29', before: 0, after: 10, amount: 10 },
  ]
  const data = { overviewRefundActivity: { version: 1, balances: [], changes } }
  assert.deepEqual(refundOrderDayChanges(data, '2026-12-01', 's').map(row => [row.orderDate, row.before, row.after, row.added, row.change, row.observations]),
    [['2026-11-29', 10, 17, 10, 7, 2], ['2026-11-28', 0, 5, 5, 5, 1]])
  assert.deepEqual(refundOrderDayChanges(data, '2026-12-01', 'missing'), [])
})
