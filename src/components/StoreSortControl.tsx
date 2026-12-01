import { useEffect, useMemo, useState, type ChangeEventHandler } from 'react'
import type { Client, Store } from '../types/models'
import { activeStoreOrder, moveStore, parseStoreOrder, sortStores, storeOrderKey, type StoreOrderMode, type StoreOrderPreference } from '../utils/storeOrder'
import { Modal } from './Overlay'
import './store-sort.css'

function readPreference(): StoreOrderPreference {
  try { return parseStoreOrder(window.localStorage.getItem(storeOrderKey)) }
  catch { return { mode: 'default', ids: [] } }
}

export function StoreSortControl({ stores, clients, value, onChange }: {
  stores: Store[]; clients: Client[]; value: string; onChange: ChangeEventHandler<HTMLSelectElement>
}) {
  const [preference, setPreference] = useState(readPreference)
  const [editing, setEditing] = useState(false)
  const ordered = useMemo(() => sortStores(stores, clients, preference), [stores, clients, preference])
  const customIds = useMemo(() => activeStoreOrder(stores, preference), [stores, preference])
  const byId = new Map(stores.map(store => [store.id, store]))
  const clientName = (id: string) => clients.find(client => client.id === id)?.name || '未关联甲方'

  useEffect(() => {
    try { window.localStorage.setItem(storeOrderKey, JSON.stringify(preference)) }
    catch { /* Browser storage can be disabled; the current tab still works. */ }
  }, [preference])

  const setMode = (mode: StoreOrderMode) => setPreference(current => ({ ...current, mode }))
  const move = (id: string, direction: 'up' | 'down' | 'top') =>
    setPreference(current => ({ mode: 'custom', ids: moveStore(activeStoreOrder(stores, current), id, direction) }))

  return <div className="store-sort-control">
    <label className="field"><span>选择店铺</span><select value={value} onChange={onChange}>
      <option value="">请选择店铺</option>
      {ordered.map(store => <option key={store.id} value={store.id}>{clientName(store.clientId)} · {store.name}</option>)}
    </select></label>
    <div className="store-sort-actions"><label>排序方式 <select aria-label="店铺排序方式" value={preference.mode} onChange={event => setMode(event.target.value as StoreOrderMode)}>
      <option value="default">基础资料顺序</option><option value="client">按甲方分组</option><option value="custom">自定义顺序</option>
    </select></label><button className="button secondary" type="button" onClick={() => setEditing(true)}>调整顺序</button></div>
    {editing && <Modal title="调整店铺顺序" onClose={() => setEditing(false)}>
      <div className="modal-body store-sort-dialog"><p>只调整本浏览器的店铺下拉顺序，不影响经营数据。</p>
        <div className="store-sort-list">{customIds.map((id, index) => {
          const store = byId.get(id)!
          return <div key={id} className="store-sort-row"><span>{clientName(store.clientId)} · {store.name}</span><div>
            <button type="button" disabled={index === 0} onClick={() => move(id, 'top')}>置顶</button>
            <button type="button" disabled={index === 0} onClick={() => move(id, 'up')}>上移</button>
            <button type="button" disabled={index === customIds.length - 1} onClick={() => move(id, 'down')}>下移</button>
          </div></div>
        })}</div>
      </div>
      <div className="modal-actions"><button type="button" className="button secondary" onClick={() => setPreference({ mode: 'default', ids: [] })}>恢复默认</button><button type="button" className="button primary" onClick={() => setEditing(false)}>完成</button></div>
    </Modal>}
  </div>
}
