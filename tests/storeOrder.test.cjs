const assert = require('node:assert/strict')
const { test } = require('node:test')
const fs = require('node:fs')
const ts = require('typescript')
require.extensions['.ts'] = (module, filename) => module._compile(ts.transpileModule(fs.readFileSync(filename, 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText, filename)
const { parseStoreOrder, activeStoreOrder, sortStores, moveStore } = require('../src/utils/storeOrder.ts')
const clients = [{ id: 'a', name: '赵方' }, { id: 'b', name: '余方' }]
const stores = [
  { id: 'z2', clientId: 'a', name: '乙店', storeStatus: '启用' },
  { id: 'b2', clientId: 'b', name: '乙店', storeStatus: '启用' },
  { id: 'z1', clientId: 'a', name: '甲店', storeStatus: '启用' },
  { id: 'b1', clientId: 'b', name: '甲店', storeStatus: '启用' },
]
const ids = rows => rows.map(row => row.id)

test('default preserves master order and client mode groups by Chinese client and store names', () => {
  assert.deepEqual(ids(sortStores(stores, clients, { mode: 'default', ids: [] })), ['z2', 'b2', 'z1', 'b1'])
  assert.deepEqual(ids(sortStores(stores, clients, { mode: 'client', ids: [] })), ['b1', 'b2', 'z1', 'z2'])
  assert.deepEqual(ids(stores), ['z2', 'b2', 'z1', 'b1'])
})

test('custom moves up, down and top; new stores append and paused or removed IDs disappear', () => {
  let order = ['z2', 'b2', 'z1', 'b1']
  order = moveStore(order, 'z1', 'up')
  assert.deepEqual(order, ['z2', 'z1', 'b2', 'b1'])
  order = moveStore(order, 'z1', 'down')
  assert.deepEqual(order, ['z2', 'b2', 'z1', 'b1'])
  order = moveStore(order, 'b1', 'top')
  assert.deepEqual(order, ['b1', 'z2', 'b2', 'z1'])
  const current = [...stores, { id: 'new', clientId: 'b', name: '新店', storeStatus: '启用' }].map(row => row.id === 'b2' ? { ...row, storeStatus: '暂停' } : row)
  assert.deepEqual(activeStoreOrder(current, { mode: 'custom', ids: [...order, 'deleted'] }), ['b1', 'z2', 'z1', 'new'])
  assert.deepEqual(ids(sortStores(current.filter(row => row.storeStatus !== '暂停'), clients, { mode: 'custom', ids: order })), ['b1', 'z2', 'z1', 'new'])
})

test('corrupt or inaccessible browser data has a safe default and duplicate IDs are removed', () => {
  assert.deepEqual(parseStoreOrder('{broken'), { mode: 'default', ids: [] })
  assert.deepEqual(parseStoreOrder(null), { mode: 'default', ids: [] })
  assert.deepEqual(parseStoreOrder('{"mode":"custom","ids":["a","a",2,"b"]}'), { mode: 'custom', ids: ['a', 'b'] })
  assert.deepEqual(parseStoreOrder('{"mode":"unknown","ids":null}'), { mode: 'default', ids: [] })
})
