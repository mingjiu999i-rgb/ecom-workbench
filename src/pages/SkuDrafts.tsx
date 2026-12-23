import { ArrowLeftRight, Check, ClipboardPaste, Copy, Lock, Plus, Save, Search, Sparkles, Trash2, WandSparkles, X } from 'lucide-react'
import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { Input, Select, Textarea } from '../components/Fields'
import { createId, useWorkbench } from '../store/workbench'
import { isProductArchived, productOptions } from '../utils/productArchive'
import { calculateSkuDraft, getSkuPlanningDrafts, matchDraftCost, removeSkuPlanningDraft, roiSetting, solveSkuDraftVariant } from '../utils/skuDrafts'
import {
  blankDraftGridRow,
  chooseDraftGridCost,
  draftGridError,
  draftGridNumber,
  draftRowVariants,
  isBlankDraftGridRow,
  pasteDraftGrid,
  saveDraftGrid,
  toDraftGridRow,
  type DraftGridRow,
  type DraftVariantEdit,
} from '../utils/skuDraftGrid'
import './sku-drafts.css'

const money = (value: number | null) =>
  value == null || !Number.isFinite(value) ? '—' : `¥${value.toLocaleString('zh-CN', { maximumFractionDigits: 2, minimumFractionDigits: 2 })}`

const percent = (value: number | null) =>
  value == null || !Number.isFinite(value) ? '—' : `${(value * 100).toFixed(2)}%`

const roiText = (value: number | null) =>
  value == null || !Number.isFinite(value) ? '—' : value.toLocaleString('zh-CN', { maximumFractionDigits: 2, minimumFractionDigits: 2 })

const formatInputNumber = (value: number | null) =>
  value == null || !Number.isFinite(value) ? '' : value.toFixed(2)

const createBlankVariant = (index: number, overrides?: Partial<DraftVariantEdit>): DraftVariantEdit => ({
  id: createId('sku-var'),
  label: `方案 ${index}`,
  mode: 'price',
  price: '',
  roi: '',
  ...overrides,
})

const createFreshCard = (productId = ''): DraftGridRow => ({
  ...blankDraftGridRow(createId('sku-plan'), productId),
  variants: [createBlankVariant(1)],
})

export function SkuDrafts() {
  const { data, updateAsync, syncStatus, hydratingForWrite } = useWorkbench()
  const saved = getSkuPlanningDrafts(data)
  const [edits, setEdits] = useState<Record<string, DraftGridRow>>(() =>
    saved.length ? {} : (() => { const row = createFreshCard(); return { [row.id]: row } })(),
  )
  const [productFilter, setProductFilter] = useState('')
  const [query, setQuery] = useState('')
  const [message, setMessage] = useState('')
  const [pasteOpen, setPasteOpen] = useState(false)
  const [pasteText, setPasteText] = useState('')

  const savedIds = new Set(saved.map(row => row.id))
  const rows = [
    ...saved.map(row => edits[row.id] || toDraftGridRow(row)),
    ...Object.values(edits).filter(row => !savedIds.has(row.id)),
  ]

  const visible = rows.filter(row => {
    if (productFilter && row.productId !== productFilter) return false
    const needle = query.trim().toLowerCase()
    if (!needle) return true
    const product = data.products.find(item => item.id === row.productId)
    const client = data.clients.find(item => item.id === product?.clientId)
    const costItem = data.productCosts.find(item => item.id === row.costId)
    return `${row.name} ${product?.name || ''} ${client?.name || ''} ${costItem?.skuCode || ''} ${costItem?.specification || ''}`
      .toLowerCase()
      .includes(needle)
  })

  const pending = Object.values(edits).filter(row => !isBlankDraftGridRow(row))
  const invalid = pending.filter(row => draftGridError(data, row))
  const dirty = pending.length > 0

  useEffect(() => {
    if (!dirty) return
    const unload = (event: BeforeUnloadEvent) => { event.preventDefault(); event.returnValue = '' }
    const navigate = (event: MouseEvent) => {
      const anchor = (event.target as Element)?.closest?.('a[href]') as HTMLAnchorElement | null
      if (!anchor || anchor.target === '_blank' || anchor.origin !== window.location.origin || anchor.pathname === window.location.pathname) return
      if (!window.confirm('草稿有尚未保存的修改，确定离开吗？')) { event.preventDefault(); event.stopPropagation() }
    }
    window.addEventListener('beforeunload', unload)
    document.addEventListener('click', navigate, true)
    return () => {
      window.removeEventListener('beforeunload', unload)
      document.removeEventListener('click', navigate, true)
    }
  }, [dirty])

  const patch = (row: DraftGridRow) => {
    setEdits(current => ({ ...current, [row.id]: row }))
    setMessage('')
  }

  const patchVariants = (row: DraftGridRow, updater: (current: DraftVariantEdit[]) => DraftVariantEdit[]) => {
    const nextVariants = updater(draftRowVariants(row))
    const firstPrice = nextVariants.find(item => item.mode === 'price' && item.price.trim())?.price ?? ''
    patch({ ...row, variants: nextVariants, priceB: firstPrice })
  }

  const addCard = () => {
    const row = createFreshCard(productFilter)
    setEdits(current => ({ ...current, [row.id]: row }))
    setQuery('')
    setMessage('已新增基准规格卡片，填入售价与投产即可锁定推广后毛利率并双向测算。')
  }

  const duplicateCard = (row: DraftGridRow) => {
    const variants = draftRowVariants(row).map((item, idx) => ({
      ...item,
      id: createId('sku-var'),
      label: item.label || `方案 ${idx + 1}`,
    }))
    const copy: DraftGridRow = {
      ...row,
      id: createId('sku-plan'),
      name: row.name.trim() ? `${row.name.trim()}（副本）` : '',
      baseUpdatedAt: null,
      variants: variants.length ? variants : [createBlankVariant(1)],
    }
    setEdits(current => ({ ...current, [copy.id]: copy }))
    setMessage(`已复制「${row.name || '未命名规格'}」为新草稿卡片，可调整基准或衍生方案后保存。`)
  }

  const addVariant = (row: DraftGridRow) => {
    patchVariants(row, list => [...list, createBlankVariant(list.length + 1)])
  }

  const duplicateVariant = (row: DraftGridRow, variant: DraftVariantEdit) => {
    patchVariants(row, list => {
      const idx = list.findIndex(item => item.id === variant.id)
      const clone: DraftVariantEdit = {
        ...variant,
        id: createId('sku-var'),
        label: variant.label.trim() ? `${variant.label.trim()} 副本` : `方案 ${list.length + 1}`,
      }
      if (idx < 0) return [...list, clone]
      return [...list.slice(0, idx + 1), clone, ...list.slice(idx + 1)]
    })
  }

  const generateLadderVariants = (row: DraftGridRow) => {
    const priceA = draftGridNumber(row.priceA)
    const roiA = draftGridNumber(row.roiA)
    if (!(priceA! > 0) || !(roiA! > 0)) {
      setMessage('请先填写有效的基准售价和基准投产 ROI，再一键生成阶梯价。')
      return
    }
    const existingPrices = new Set(
      draftRowVariants(row)
        .filter(item => item.mode === 'price')
        .map(item => draftGridNumber(item.price))
        .filter((val): val is number => val != null && Number.isFinite(val)),
    )
    const deltas = [-1, 1, 2, 3]
    const additions: DraftVariantEdit[] = []
    for (const delta of deltas) {
      const nextPrice = Number((priceA! + delta).toFixed(2))
      if (nextPrice <= 0) continue
      if (row.cost != null && nextPrice <= row.cost) continue
      if (existingPrices.has(nextPrice)) continue
      existingPrices.add(nextPrice)
      additions.push(
        createBlankVariant(0, {
          label: delta < 0 ? `降价 ${Math.abs(delta)} 元` : `提价 +${delta} 元`,
          mode: 'price',
          price: String(nextPrice),
          roi: '',
        }),
      )
    }
    if (!additions.length) {
      setMessage('当前阶梯价方案已存在或低于成本，无需重复生成。')
      return
    }
    patchVariants(row, list => {
      const nonEmpty = list.filter(item => item.price.trim() || item.roi.trim())
      return [...nonEmpty, ...additions]
    })
    setMessage(`已为「${row.name || '当前规格'}」生成 ${additions.length} 套同毛利率阶梯价方案。`)
  }

  const save = async () => {
    if (!pending.length || hydratingForWrite) return
    const latest = pending
    try {
      if (!await updateAsync(current => saveDraftGrid(current, latest, new Date().toISOString()))) return
      setEdits(current =>
        Object.fromEntries(
          Object.entries(current).filter(
            ([id, row]) => !latest.some(savedRow => savedRow.id === id && JSON.stringify(savedRow) === JSON.stringify(row)),
          ),
        ),
      )
      setMessage(`已保存 ${latest.length} 份规格草稿，云端状态请查看左侧同步提示。`)
    } catch (error) {
      setMessage(error instanceof Error ? error.message : '保存失败，修改仍保留在页面中。')
    }
  }

  const deleteCard = async (row: DraftGridRow) => {
    if (hydratingForWrite) return
    const isSaved = savedIds.has(row.id)
    if (isSaved && !window.confirm(`确定删除已保存草稿「${row.name || '未命名规格'}」吗？不会影响正式商品或成本库。`)) return
    if (isSaved && !await updateAsync(current => removeSkuPlanningDraft(current, row.id))) return
    setEdits(current => Object.fromEntries(Object.entries(current).filter(([id]) => id !== row.id)))
    setMessage(`已删除「${row.name || '未命名规格'}」。`)
  }

  const matchCosts = () => {
    const candidates = visible.filter(row => !row.costId && row.name.trim())
    if (!candidates.length) {
      setMessage('当前可见草稿均已关联成本或尚未填写 SKU 名称。')
      return
    }
    let matched = 0
    const updates = candidates.map(row => {
      const id = matchDraftCost(data, row.productId, row.name)
      if (id) matched++
      return chooseDraftGridCost(data, row, id)
    })
    setEdits(current => ({ ...current, ...Object.fromEntries(updates.map(row => [row.id, row])) }))
    setMessage(`匹配成功 ${matched} 份，${candidates.length - matched} 份需选择产品或手选成本；已有成本未覆盖。`)
  }

  const importFromPaste = () => {
    const trimmed = pasteText.trim()
    if (!trimmed) {
      setMessage('请先粘贴 Excel 内容后再导入。')
      return
    }
    try {
      const seedId = createId('sku-plan')
      const result = pasteDraftGrid(
        data,
        [blankDraftGridRow(seedId, productFilter)],
        seedId,
        'name',
        pasteText,
        productFilter,
        () => createId('sku-plan'),
      )
      const normalized = result.touched.map(item => ({
        ...item,
        variants: item.priceB.trim()
          ? [createBlankVariant(1, { mode: 'price', price: item.priceB, roi: '' })]
          : [createBlankVariant(1)],
      }))
      setEdits(current => ({ ...current, ...Object.fromEntries(normalized.map(item => [item.id, item])) }))
      setPasteText('')
      setPasteOpen(false)
      setMessage(`已导入 ${normalized.length} 份草稿，请核对成本后点击“保存全部”。`)
    } catch (error) {
      setMessage(error instanceof Error ? error.message : '粘贴解析失败，请检查格式。')
    }
  }

  const productLabel = (id: string) => {
    const product = data.products.find(row => row.id === id)
    return `${data.clients.find(row => row.id === product?.clientId)?.name || '未关联甲方'} · ${product?.name || '产品已移除'}${isProductArchived(product) ? '（已停用）' : ''}`
  }

  return (
    <div className="page sku-drafts-page">
      <div className="page-heading">
        <div>
          <span className="eyebrow">定价与投产同毛利率测算</span>
          <h1>SKU 草稿</h1>
          <p>先填已跑通的基准售价与投产锁定推广后毛利率，再复制多套衍生方案，支持「新售价 ↔ 新投产」双向实时验证。</p>
        </div>
        <div className="heading-actions">
          <button className="button secondary" onClick={addCard}>
            <Plus size={16} />新增基准规格
          </button>
          <button className="button primary" disabled={!dirty || hydratingForWrite} onClick={() => void save()}>
            <Save size={16} />{hydratingForWrite ? '正在加载完整数据…' : `保存全部${pending.length ? `（${pending.length}）` : ''}`}
          </button>
        </div>
      </div>

      <section className="draft-toolbar panel">
        <div className="draft-toolbar-row">
          <label className="draft-filter-field">
            <span>甲方 / 产品筛选（兼作新增默认）</span>
            <Select aria-label="甲方 / 产品筛选" value={productFilter} onChange={event => setProductFilter(event.target.value)}>
              <option value="">全部甲方 / 产品</option>
              {productOptions(data).map(row => (
                <option key={row.id} value={row.id}>{productLabel(row.id)}</option>
              ))}
            </Select>
          </label>
          <div className="search draft-search">
            <Search size={15} />
            <Input
              aria-label="搜索 SKU 草稿"
              placeholder="搜索 SKU / 产品 / 甲方 / 成本编码"
              value={query}
              onChange={event => setQuery(event.target.value)}
            />
          </div>
          <button className="button secondary" onClick={matchCosts}>
            <WandSparkles size={15} />匹配缺失成本
          </button>
          <button className={`button secondary ${pasteOpen ? 'is-active' : ''}`} onClick={() => setPasteOpen(open => !open)}>
            <ClipboardPaste size={15} />批量粘贴 Excel
          </button>
        </div>

        {pasteOpen && (
          <div className="draft-paste-drawer">
            <div className="draft-paste-head">
              <span>列顺序：<b>SKU / 规格 → 成本编码 → 基准售价 → 基准投产 → 新售价</b>（可只贴 SKU 单列，单次最多 500 行；成本编码留空将按上方所选产品自动匹配）</span>
              <button className="icon-button" aria-label="关闭批量粘贴" onClick={() => setPasteOpen(false)}><X size={14} /></button>
            </div>
            <Textarea
              aria-label="粘贴 Excel 表格内容"
              rows={4}
              placeholder={'示例：\n鸡蛋果大果\tJD20\t25\t10\t26'}
              value={pasteText}
              onChange={event => setPasteText(event.target.value)}
            />
            <div className="draft-paste-actions">
              <button className="button primary" onClick={importFromPaste}>解析并加入草稿</button>
              <button className="button secondary" onClick={() => { setPasteText(''); setPasteOpen(false) }}>取消</button>
            </div>
          </div>
        )}
      </section>

      <div className="draft-status-bar" role="status">
        <span>{saved.length} 份已保存 · {pending.length} 份待保存{invalid.length ? ` · ${invalid.length} 份需补齐` : ''}</span>
        <span className="draft-status-msg">
          {message || (dirty
            ? '有未保存的草稿改动，确认无误后点击右上角“保存全部”。'
            : syncStatus === 'saving'
              ? '正在同步云端…'
              : syncStatus === 'error'
                ? '云端同步失败，请查看左侧同步提示。'
                : '任意衍生方案均可直接修改「新售价」或「新投产」，另一侧自动按同推广后毛利率反算。')}
        </span>
        {dirty && (
          <button
            className="text-button"
            onClick={() => {
              if (window.confirm('确定放弃本页全部未保存修改吗？已保存草稿不会删除。')) {
                setEdits({})
                setMessage('已放弃未保存修改。')
              }
            }}
          >
            放弃修改
          </button>
        )}
      </div>

      <div className="draft-card-list">
        {visible.map((row, index) => {
          const priceANum = draftGridNumber(row.priceA)
          const roiANum = draftGridNumber(row.roiA)
          const base = calculateSkuDraft({ cost: row.cost, priceA: priceANum, roiA: roiANum, priceB: null })
          const costs = data.productCosts.filter(item => item.productId === row.productId)
          const selectedCost = costs.find(item => item.id === row.costId)
          const error = isBlankDraftGridRow(row) ? '' : draftGridError(data, row)
          const isDirtyCard = Boolean(edits[row.id])
          const variants = draftRowVariants(row)
          const baselineReady = base.baseValid && base.marginA != null

          return (
            <article
              key={row.id}
              className={`panel draft-card ${isDirtyCard ? 'is-dirty' : ''} ${error ? 'is-invalid' : ''}`}
            >
              <header className="draft-card-head">
                <div className="draft-card-meta">
                  <span className="draft-card-index">#{index + 1}</span>
                  <span className={`draft-pill ${error ? 'warn' : isDirtyCard ? 'dirty' : 'saved'}`}>
                    {error || (isBlankDraftGridRow(row) ? '空白草稿' : isDirtyCard ? '待保存' : '已保存')}
                  </span>
                  {row.cost != null && (
                    <span className="draft-cost-chip">
                      单件成本 <b>{money(row.cost)}</b>
                      {selectedCost && selectedCost.totalCost !== row.cost && (
                        <button
                          className="text-button draft-cost-sync"
                          onClick={() => patch(chooseDraftGridCost(data, row, row.costId))}
                        >
                          更新为 {money(selectedCost.totalCost)}
                        </button>
                      )}
                    </span>
                  )}
                </div>
                <div className="draft-card-actions">
                  <button className="button ghost sm" title="复制为一张新草稿卡片" onClick={() => duplicateCard(row)}>
                    <Copy size={14} />复制整卡
                  </button>
                  <button className="icon-button danger" aria-label={`删除第${index + 1}份草稿`} onClick={() => void deleteCard(row)}>
                    <Trash2 size={14} />
                  </button>
                </div>
              </header>

              <div className="draft-identity-grid">
                <label className="draft-field">
                  <span>SKU / 规格名称 *</span>
                  <Input
                    aria-label={`第${index + 1}份 SKU 规格`}
                    placeholder="例如：鸡蛋果 2斤中果"
                    value={row.name}
                    onChange={event => patch({ ...row, name: event.target.value })}
                    onBlur={() => {
                      if (!row.costId && row.name.trim()) {
                        const matchedId = matchDraftCost(data, row.productId, row.name)
                        if (matchedId) patch(chooseDraftGridCost(data, row, matchedId))
                      }
                    }}
                  />
                </label>
                <label className="draft-field">
                  <span>所属产品（甲方 · 产品）*</span>
                  <Select
                    aria-label={`第${index + 1}份 所属产品`}
                    value={row.productId}
                    onChange={event => patch({ ...row, productId: event.target.value, costId: '', cost: null })}
                  >
                    <option value="">请选择产品</option>
                    {productOptions(data, row.productId).map(item => (
                      <option key={item.id} value={item.id}>{productLabel(item.id)}</option>
                    ))}
                  </Select>
                </label>
                <label className="draft-field">
                  <span>关联成本 SKU *</span>
                  <Select
                    aria-label={`第${index + 1}份 关联成本`}
                    value={selectedCost ? row.costId : ''}
                    onChange={event => patch(chooseDraftGridCost(data, row, event.target.value))}
                  >
                    <option value="">请选择成本</option>
                    {costs.map(item => (
                      <option key={item.id} value={item.id}>
                        {item.skuCode} · {item.specification} · {money(item.totalCost)}
                      </option>
                    ))}
                  </Select>
                </label>
              </div>

              <div className="draft-baseline-box">
                <div className="draft-section-title">
                  <span>① 已跑通基准</span>
                  <small>填入已跑通的售价与投产，系统自动锁定目标推广后毛利率</small>
                </div>
                <div className="draft-baseline-body">
                  <div className="draft-baseline-inputs">
                    <label className="draft-num-field">
                      <span>基准售价 (¥) *</span>
                      <Input
                        aria-label={`第${index + 1}份 基准售价`}
                        inputMode="decimal"
                        placeholder="如 25"
                        value={row.priceA}
                        onChange={event => patch({ ...row, priceA: event.target.value })}
                      />
                    </label>
                    <label className="draft-num-field">
                      <span>基准投产 ROI</span>
                      <Input
                        aria-label={`第${index + 1}份 基准投产 ROI`}
                        inputMode="decimal"
                        placeholder="如 10"
                        value={row.roiA}
                        onChange={event => patch({ ...row, roiA: event.target.value })}
                      />
                    </label>
                  </div>

                  <div className="draft-kpi-strip">
                    <div className="draft-kpi">
                      <span>推广前毛利</span>
                      <strong className={base.grossProfit != null && base.grossProfit < 0 ? 'is-neg' : ''}>
                        {money(base.grossProfit)}
                      </strong>
                      <small>毛利率 {percent(base.grossMargin)}</small>
                    </div>
                    <div className="draft-kpi">
                      <span>保本 ROI</span>
                      <strong>
                        {base.breakEvenRoi != null
                          ? roiText(roiSetting(base.breakEvenRoi))
                          : !base.baseValid
                            ? '—'
                            : base.grossProfit === 0
                              ? '仅零推广'
                              : '低于成本'}
                      </strong>
                      <small>售价 ÷ 推广前毛利</small>
                    </div>
                    <div className="draft-kpi">
                      <span>基准单件推广 / 净利</span>
                      <strong className={base.profitA != null && base.profitA < 0 ? 'is-neg' : ''}>
                        {base.profitA == null ? '—' : `净利 ${money(base.profitA)}`}
                      </strong>
                      <small>{base.adCostA == null ? '待填基准投产' : `单件推广 ${money(base.adCostA)}`}</small>
                    </div>
                    <div className={`draft-kpi draft-kpi-lock ${base.marginA != null && base.marginA < 0 ? 'is-loss' : baselineReady ? 'is-locked' : ''}`}>
                      <span><Lock size={11} /> 锁定 · 推广后毛利率</span>
                      <strong>{base.marginA == null ? '待填基准投产' : percent(base.marginA)}</strong>
                      <small>
                        {base.marginA == null
                          ? '填完后下方自动双向反算'
                          : base.marginA < 0
                            ? '基准亏损，衍生仅对齐亏损率'
                            : '下方所有方案对齐此毛利率'}
                      </small>
                    </div>
                  </div>
                </div>
              </div>

              <div className="draft-variants-box">
                <div className="draft-variants-head">
                  <div className="draft-section-title">
                    <span>② 同毛利率衍生方案（售价 ↔ 投产双向验证）</span>
                    {baselineReady && (
                      <small className="draft-lock-summary">
                        同成本 {money(row.cost)} · 目标推广后毛利率 {percent(base.marginA)}
                      </small>
                    )}
                  </div>
                  <div className="draft-variants-actions">
                    <button
                      className="button ghost sm"
                      disabled={!baselineReady}
                      title="按基准售价自动生成 -1 / +1 / +2 / +3 元阶梯方案"
                      onClick={() => generateLadderVariants(row)}
                    >
                      <Sparkles size={13} />一键阶梯价（-1/+1/+2/+3）
                    </button>
                    <button className="button secondary sm" onClick={() => addVariant(row)}>
                      <Plus size={14} />复制衍生方案
                    </button>
                  </div>
                </div>

                {variants.length === 0 ? (
                  <div className="draft-variants-empty">
                    <span>还没有衍生方案。点击「复制衍生方案」或「一键阶梯价」，填新售价自动算所需投产，或填目标投产自动反算所需售价。</span>
                  </div>
                ) : (
                  <div className="draft-variant-table-wrap">
                    <table className="draft-variant-table">
                      <thead>
                        <tr>
                          <th className="col-label">方案名称</th>
                          <th className="col-price">新售价 (¥)</th>
                          <th className="col-dir">推算方向</th>
                          <th className="col-roi">新投产 ROI</th>
                          <th className="col-money">单件推广 / 推广后毛利</th>
                          <th className="col-margin">推广后毛利率验证</th>
                          <th className="col-act">操作</th>
                        </tr>
                      </thead>
                      <tbody>
                        {variants.map((variant, vIndex) => {
                          const solved = solveSkuDraftVariant({
                            cost: row.cost,
                            priceA: priceANum,
                            roiA: roiANum,
                            mode: variant.mode,
                            price: variant.mode === 'price' ? draftGridNumber(variant.price) : null,
                            roi: variant.mode === 'roi' ? draftGridNumber(variant.roi) : null,
                          })

                          const priceDisplay = variant.mode === 'price'
                            ? variant.price
                            : solved.state === 'ready'
                              ? formatInputNumber(solved.price)
                              : ''

                          const roiDisplay = variant.mode === 'roi'
                            ? variant.roi
                            : solved.state === 'ready'
                              ? formatInputNumber(solved.roi)
                              : ''

                          const flipDirection = () => {
                            patchVariants(row, list =>
                              list.map(item => {
                                if (item.id !== variant.id) return item
                                if (item.mode === 'price') {
                                  return {
                                    ...item,
                                    mode: 'roi',
                                    roi: solved.state === 'ready' ? formatInputNumber(solved.roi) : '',
                                    price: '',
                                  }
                                }
                                return {
                                  ...item,
                                  mode: 'price',
                                  price: solved.state === 'ready' ? formatInputNumber(solved.price) : '',
                                  roi: '',
                                }
                              }),
                            )
                          }

                          return (
                            <tr key={variant.id} className={`variant-row is-${solved.state}`}>
                              <td className="col-label">
                                <Input
                                  aria-label={`第${index + 1}份 方案${vIndex + 1}名称`}
                                  placeholder={`方案 ${vIndex + 1}`}
                                  value={variant.label}
                                  onChange={event =>
                                    patchVariants(row, list =>
                                      list.map(item => (item.id === variant.id ? { ...item, label: event.target.value } : item)),
                                    )
                                  }
                                />
                              </td>
                              <td className={`col-price ${variant.mode === 'price' ? 'is-driver' : 'is-solved'}`}>
                                <div className="variant-input-wrap">
                                  <Input
                                    aria-label={`第${index + 1}份 方案${vIndex + 1}新售价`}
                                    inputMode="decimal"
                                    placeholder={variant.mode === 'price' ? '输入新售价' : '自动反算售价'}
                                    value={priceDisplay}
                                    onFocus={event => {
                                      if (variant.mode === 'roi' && event.currentTarget.value) {
                                        event.currentTarget.select()
                                      }
                                    }}
                                    onChange={event =>
                                      patchVariants(row, list =>
                                        list.map(item =>
                                          item.id === variant.id
                                            ? { ...item, mode: 'price', price: event.target.value, roi: '' }
                                            : item,
                                        ),
                                      )
                                    }
                                  />
                                  <span className="variant-tag">{variant.mode === 'price' ? '输入' : '反算'}</span>
                                </div>
                              </td>
                              <td className="col-dir">
                                <button
                                  type="button"
                                  className={`dir-pill ${variant.mode === 'price' ? 'dir-price' : 'dir-roi'}`}
                                  title="点击切换正向（填售价算投产）或反向（填投产算售价）"
                                  onClick={flipDirection}
                                >
                                  <ArrowLeftRight size={12} />
                                  {variant.mode === 'price' ? '售价→投产' : '投产→售价'}
                                </button>
                              </td>
                              <td className={`col-roi ${variant.mode === 'roi' ? 'is-driver' : 'is-solved'}`}>
                                <div className="variant-input-wrap">
                                  <Input
                                    aria-label={`第${index + 1}份 方案${vIndex + 1}新投产 ROI`}
                                    inputMode="decimal"
                                    placeholder={variant.mode === 'roi' ? '输入目标投产' : '自动反算投产'}
                                    value={roiDisplay}
                                    onFocus={event => {
                                      if (variant.mode === 'price' && event.currentTarget.value) {
                                        event.currentTarget.select()
                                      }
                                    }}
                                    onChange={event =>
                                      patchVariants(row, list =>
                                        list.map(item =>
                                          item.id === variant.id
                                            ? { ...item, mode: 'roi', roi: event.target.value, price: '' }
                                            : item,
                                        ),
                                      )
                                    }
                                  />
                                  <span className="variant-tag">{variant.mode === 'roi' ? '输入' : '反算'}</span>
                                </div>
                              </td>
                              <td className="col-money">
                                {solved.state === 'ready' || solved.state === 'no-ad-spend' ? (
                                  <div className="variant-money">
                                    <b className={solved.profit != null && solved.profit < 0 ? 'is-neg' : ''}>
                                      毛利 {money(solved.profit)}
                                    </b>
                                    <small>推广 {money(solved.adCost)}</small>
                                  </div>
                                ) : (
                                  <span className="variant-muted">—</span>
                                )}
                              </td>
                              <td className="col-margin">
                                {solved.state === 'ready' ? (
                                  <div className={`variant-verify ${solved.margin != null && solved.margin < 0 ? 'is-loss' : 'is-ok'}`}>
                                    <strong>{percent(solved.margin)}</strong>
                                    <small><Check size={11} />与基准一致</small>
                                  </div>
                                ) : solved.state === 'no-ad-spend' ? (
                                  <div className="variant-verify is-warn">
                                    <strong>{percent(solved.margin)}</strong>
                                    <small>仅零推广费可达</small>
                                  </div>
                                ) : solved.state === 'unreachable' ? (
                                  <div className="variant-verify is-error">
                                    <strong>无法达成</strong>
                                    <small>{variant.mode === 'price' ? '该售价过低' : '该投产过低'}</small>
                                  </div>
                                ) : (
                                  <span className="variant-muted">
                                    {!baselineReady ? '先填基准售价与投产' : variant.mode === 'price' ? '输入新售价或新投产' : '输入目标投产或新售价'}
                                  </span>
                                )}
                              </td>
                              <td className="col-act">
                                <button
                                  type="button"
                                  className="icon-button"
                                  title="复制此衍生方案"
                                  aria-label={`复制第${index + 1}份 方案${vIndex + 1}`}
                                  onClick={() => duplicateVariant(row, variant)}
                                >
                                  <Copy size={13} />
                                </button>
                                <button
                                  type="button"
                                  className="icon-button danger"
                                  title="删除此衍生方案"
                                  aria-label={`删除第${index + 1}份 方案${vIndex + 1}`}
                                  onClick={() => patchVariants(row, list => list.filter(item => item.id !== variant.id))}
                                >
                                  <Trash2 size={13} />
                                </button>
                              </td>
                            </tr>
                          )
                        })}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>
            </article>
          )
        })}

        {!visible.length && (
          <section className="panel empty">
            <strong>{query || productFilter ? '没有匹配的 SKU 草稿' : '还没有 SKU 草稿'}</strong>
            <span>点击右上角“新增基准规格”，选定成本并填入已跑通的售价与投产，即可批量复制同毛利率方案并双向验证。</span>
          </section>
        )}
      </div>

      <div className="draft-bottom-bar">
        <button className="text-button" onClick={addCard}><Plus size={15} />再新增一份基准规格</button>
        <span><Check size={14} />自动测算结果不回写正式商品与结算</span>
      </div>

      <p className="draft-scope-note">
        纯毛利测算公式：推广后毛利率 ＝ (售价 − 成本 − 售价 ÷ 投产) ÷ 售价（不计运营费与退款）；保本 ROI ＝ 售价 ÷ (售价 − 成本)。反算出的目标投产与目标售价均向上取两位小数，确保实际推广后毛利率不低于基准。
        <Link to="/product-costs">打开成本库</Link>
      </p>
    </div>
  )
}
