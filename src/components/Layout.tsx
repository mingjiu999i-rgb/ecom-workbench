import { BarChart3, Box, Boxes, Calculator, Check, ChevronRight, ClipboardList, Cloud, CloudAlert, Database, FilePenLine, KeyRound, LayoutDashboard, LoaderCircle, LogOut, Menu, RotateCcw, X } from 'lucide-react'
import { useEffect, useState, type FormEvent } from 'react'
import { NavLink, Outlet, useLocation } from 'react-router-dom'
import { useWorkbench } from '../store/workbench'
import { Modal } from './Overlay'
import { OverviewRefundTracker } from './OverviewRefundActivity'
import { SyncNotice } from './SyncNotice'

export const lightRoutes = new Set(['/', '/products', '/sku-drafts', '/product-costs', '/operations', '/refund-review', '/master-data'])
export const routeNeedsFullData = (pathname: string) => !lightRoutes.has(pathname)

const items = [
  { to: '/', label: '总览', icon: LayoutDashboard },
  { to: '/products', label: '商品管理', icon: Box },
  { to: '/sku-drafts', label: 'SKU 草稿', icon: FilePenLine },
  { to: '/product-costs', label: '产品成本', icon: Calculator },
  { to: '/operations', label: '调整记录', icon: ClipboardList },
  { to: '/master-data', label: '基础资料', icon: Database },
  { to: '/profit-preview', label: '经营结算', icon: BarChart3 },
  { to: '/refund-review', label: '店铺数据速览', icon: RotateCcw },
  { to: '/link-profit', label: '商品 ID 盈亏', icon: Calculator },
]

export function Layout() {
  const [open, setOpen] = useState(false)
  const [pwdOpen, setPwdOpen] = useState(false)
  const [pwd1, setPwd1] = useState('')
  const [pwd2, setPwd2] = useState('')
  const [pwdBusy, setPwdBusy] = useState(false)
  const [pwdError, setPwdError] = useState('')
  const [pwdDone, setPwdDone] = useState(false)
  const { userEmail, signOut, updatePassword, syncStatus, complete, fullLoadError, ensureFullData, hydratingForWrite, writeHydrationError, writeHydrationPages } = useWorkbench()
  const { pathname } = useLocation()
  const needsFullData = routeNeedsFullData(pathname)
  useEffect(() => { if (needsFullData && !complete) void ensureFullData() }, [needsFullData, complete, ensureFullData])
  const currentPage = items.find(item => item.to === pathname)?.label || (pathname === '/store-business-reset' ? '单店经营数据重置' : '未知页面')
  const openPasswordModal = () => { setPwd1(''); setPwd2(''); setPwdError(''); setPwdDone(false); setPwdOpen(true) }
  const submitPassword = async (event: FormEvent) => {
    event.preventDefault()
    if (pwd1.length < 6) { setPwdError('密码长度至少需要 6 位'); return }
    if (pwd1 !== pwd2) { setPwdError('两次输入的密码不一致'); return }
    setPwdBusy(true); setPwdError('')
    const res = await updatePassword(pwd1)
    setPwdBusy(false)
    if (!res.ok) { setPwdError(res.error || '密码设置失败，请重试'); return }
    setPwdDone(true); setPwd1(''); setPwd2('')
  }
  return <div className="app-shell">
    {complete && <OverviewRefundTracker />}
    <button className="mobile-menu" onClick={() => setOpen(true)} aria-label="打开导航"><Menu size={20} /></button>
    {open && <button className="nav-backdrop" onClick={() => setOpen(false)} aria-label="关闭导航" />}
    <aside className={`sidebar ${open ? 'sidebar-open' : ''}`}>
      <div className="brand"><div className="brand-mark"><Boxes size={22} strokeWidth={1.8} /></div><div><strong>运营工作台</strong><span>ECOM · WORKSPACE</span></div></div>
      <button className="sidebar-close" onClick={() => setOpen(false)} aria-label="关闭导航"><X size={18} /></button>
      <nav aria-label="主导航"><span className="nav-section-label">工作空间</span>{items.map(({ to, label, icon: Icon }) => <NavLink key={to} to={to} end={to === '/'} onClick={event => { if (hydratingForWrite) event.preventDefault(); else setOpen(false) }}><Icon size={18} strokeWidth={1.8} /><span>{label}</span></NavLink>)}</nav>
      <div className="account-card"><div className={`sync-line sync-${syncStatus}`}>{syncStatus === 'saved' ? <Check size={13} /> : syncStatus === 'saving' ? <Cloud size={13} /> : <CloudAlert size={13} />}<span>{!complete ? '轻量数据已加载' : syncStatus === 'saved' ? '云端已同步' : syncStatus === 'saving' ? '正在保存…' : '同步失败'}</span></div><div className="account-email" title={userEmail}>{userEmail}</div><div className="account-actions"><button type="button" onClick={openPasswordModal}><KeyRound size={14} />设置登录密码</button><button type="button" onClick={() => void signOut()}><LogOut size={14} />退出登录</button></div></div>
    </aside>
    <main className="main"><header className="workspace-bar"><div className="workspace-breadcrumb"><span>工作空间</span><ChevronRight size={14} /><strong>{currentPage}</strong></div><div className="workspace-cloud"><Cloud size={15} /><span>云端工作台</span></div></header><SyncNotice />{hydratingForWrite && <div className="sync-notice" role="status">正在加载完整数据以保存修改…{writeHydrationPages ? `已读取 ${writeHydrationPages} 页` : '正在连接云端'}。请保留当前表单，完成前不会提交。</div>}{writeHydrationError && !hydratingForWrite && <div className="sync-notice" role="alert">{writeHydrationError}</div>}{needsFullData && !complete ? <div className="state-page">{!fullLoadError && <LoaderCircle className="spin" size={25} />}<strong>{fullLoadError ? '完整经营数据读取未完成' : '正在读取完整经营数据'}</strong><span>{fullLoadError || (writeHydrationPages > 0 ? `已读取 ${writeHydrationPages} 页云端记录，正在继续加载…` : '订单、退款和资金明细仅在需要时加载；完成前不会保存任何修改。')}</span>{fullLoadError && <button className="button secondary" onClick={() => void ensureFullData()}>重新读取</button>}</div> : <Outlet />}</main>
    {pwdOpen && <Modal title="设置登录密码" onClose={() => !pwdBusy && setPwdOpen(false)}>
      <div className="modal-body">
        <p style={{ margin: '0 0 14px', fontSize: 13, color: '#64748b', lineHeight: 1.7 }}>为当前账号（{userEmail}）设置登录密码后，在任意 Windows / Mac 电脑均可用「邮箱 + 密码」直接登录，不再受每小时发信次数限制。</p>
        {pwdDone ? <div className="pdd-message ok" style={{ margin: 0 }}>登录密码已保存！下次登录可直接使用「密码登录」免发邮件秒进工作台。</div> : <form id="set-password-form" onSubmit={event => void submitPassword(event)} style={{ display: 'grid', gap: 12 }}>
          <label className="field"><span>新密码（至少 6 位）</span><input type="password" required minLength={6} autoComplete="new-password" disabled={pwdBusy} value={pwd1} onChange={e => { setPwd1(e.target.value); setPwdError('') }} placeholder="请输入 6 位以上密码" /></label>
          <label className="field"><span>确认新密码</span><input type="password" required minLength={6} autoComplete="new-password" disabled={pwdBusy} value={pwd2} onChange={e => { setPwd2(e.target.value); setPwdError('') }} placeholder="请再次输入新密码" /></label>
          {pwdError && <div className="form-error" style={{ marginTop: 0 }}>{pwdError}</div>}
        </form>}
      </div>
      <div className="modal-actions">
        <button type="button" className="button secondary" disabled={pwdBusy} onClick={() => setPwdOpen(false)}>{pwdDone ? '完成' : '取消'}</button>
        {!pwdDone && <button type="submit" form="set-password-form" className="button primary" disabled={pwdBusy}>{pwdBusy ? '正在保存…' : '保存密码'}</button>}
      </div>
    </Modal>}
  </div>
}
