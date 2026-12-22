'use client'

import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { useCallback, useEffect, useMemo, useState } from 'react'
import { ExternalLink, HeartHandshake, Plus, Trash2 } from 'lucide-react'
import type { AdminData, AfdianMapping, Sku } from './types'
import { BackLink, EditorActions, Empty, Field, FormSkeleton, ListSkeleton, LoadError, NoMatches, Notice, SearchField, Toggle } from './ui'
import { ConfirmDialog } from '@/components/ui/confirm-dialog'
import { requestJson } from '@/lib/http-client'
import { useWorkspaceRefresh } from './workspace-data'

type MappingForm = { name: string; sourceType: 'plan' | 'sku'; sourceId: string; skuId: string; codesPerItem: string; enabled: boolean }
type Props = { skus: Sku[]; mode: 'list' | 'new' | 'edit'; mappingId?: string }
const emptyForm: MappingForm = { name: '', sourceType: 'plan', sourceId: '', skuId: '', codesPerItem: '1', enabled: true }
function formFor(mapping: AfdianMapping, fallbackSkuId = ''): MappingForm { return { name: mapping.name, sourceType: mapping.externalOfferType, sourceId: mapping.externalOfferId, skuId: mapping.skuId || fallbackSkuId, codesPerItem: String(mapping.codesPerItem), enabled: mapping.enabled } }

export function AfdianMappings({ skus, mode, mappingId }: Props) {
  const router = useRouter()
  const [mappings, setMappings] = useState<AfdianMapping[]>([])
  const [catalog, setCatalog] = useState<Sku[]>(skus)
  const [webhookConfigured, setWebhookConfigured] = useState(false)
  const [messengerConfigured, setMessengerConfigured] = useState(false)
  const [form, setForm] = useState<MappingForm>({ ...emptyForm, skuId: skus[0]?.id || '' })
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const [query, setQuery] = useState('')
  const [showDisabled, setShowDisabled] = useState(true)
  const [notice, setNotice] = useState<{ tone: 'success' | 'error'; text: string } | null>(null)
  const load = useCallback(async () => {
    setLoading(true)
    try { const result = await requestJson<AdminData>('/api/admin/afdian-mappings', { cache: 'no-store' }); setMappings(result.afdianMappings ?? []); setCatalog(result.skus ?? []); setWebhookConfigured(Boolean(result.afadianWebhookConfigured)); setMessengerConfigured(Boolean(result.afadianMessengerConfigured)) }
    catch (error) { setNotice({ tone: 'error', text: error instanceof Error ? error.message : '读取爱发电映射失败' }) }
    finally { setLoading(false) }
  }, [])
  useEffect(() => { void load() }, [load])
  useWorkspaceRefresh(load)
  const activeSkus = useMemo(() => catalog.filter((sku) => sku.active), [catalog])
  const selected = useMemo(() => mappings.find((mapping) => mapping.id === mappingId) ?? null, [mappingId, mappings])
  useEffect(() => {
    const fallback = activeSkus[0]?.id || ''
    if (mode === 'edit' && selected) setForm(formFor(selected, fallback))
    if (mode === 'new') setForm((current) => current.skuId ? current : { ...emptyForm, skuId: fallback })
  }, [activeSkus, mode, selected])
  const baseline = selected ? formFor(selected, activeSkus[0]?.id) : { ...emptyForm, skuId: activeSkus[0]?.id || '' }
  const dirty = JSON.stringify(form) !== JSON.stringify(baseline)
  const save = async () => {
    if (!form.sourceId.trim()) return setNotice({ tone: 'error', text: '请输入爱发电方案 ID 或 SKU ID' })
    if (!form.skuId) return setNotice({ tone: 'error', text: '请选择本地 SKU' })
    setSaving(true)
    try {
      const result = await requestJson<{ mapping: AfdianMapping }>('/api/admin/afdian-mappings', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ externalOfferType: form.sourceType, externalOfferId: form.sourceId.trim(), name: form.name, skuId: form.skuId, codesPerItem: form.codesPerItem, enabled: form.enabled }) })
      setNotice({ tone: 'success', text: selected ? '映射已更新' : '映射已创建' }); await load()
      if (mode === 'new') router.replace(`/admin/afdian/mappings/${result.mapping.id}`)
    } catch (error) { setNotice({ tone: 'error', text: error instanceof Error ? error.message : '保存映射失败' }) }
    finally { setSaving(false) }
  }
  const remove = async (mapping: AfdianMapping) => {
    await requestJson(`/api/admin/afdian-mappings/${encodeURIComponent(mapping.id)}`, { method: 'DELETE' })
    await load()
  }
  const visibleMappings = mappings.filter((mapping) => (showDisabled || mapping.enabled) && (!query || `${mapping.name} ${mapping.externalOfferType} ${mapping.externalOfferId} ${mapping.skuCode} ${mapping.skuName}`.toLowerCase().includes(query.toLowerCase())))

  if (mode !== 'list') {
    if (loading && !selected) return <FormSkeleton/>
    if (mode === 'edit' && !selected) return notice ? <LoadError message={notice.text} onRetry={() => void load()}/> : <Empty title="映射不存在" detail="它可能已被删除。" action={<Link href="/admin/afdian/mappings" className="btn btn-secondary">返回映射列表</Link>}/>
    return <div className="mx-auto max-w-2xl"><BackLink href="/admin/afdian/mappings">返回映射列表</BackLink><form onSubmit={(event) => { event.preventDefault(); void save() }} className="soft-card p-6 sm:p-8"><div className="flex items-center justify-between gap-4"><div><p className="text-xs text-muted-foreground">{selected ? '编辑商品映射' : '新建商品映射'}</p><h2 className="mt-1 text-xl font-semibold">{selected?.name || '连接爱发电与本地目录'}</h2></div></div><div className="mt-8 space-y-5"><Field label="显示名称"><input className="access-input" value={form.name} onChange={(event) => setForm({ ...form, name: event.target.value })} placeholder="例如：爱发电专业版月卡"/></Field><div className="grid grid-cols-1 gap-4 sm:grid-cols-[150px_1fr]"><Field label="爱发电商品类型"><select className="access-input" value={form.sourceType} onChange={(event) => setForm({ ...form, sourceType: event.target.value as MappingForm['sourceType'] })}><option value="plan">爱发电方案</option><option value="sku">爱发电 SKU</option></select></Field><Field label="爱发电商品 ID"><input className="access-input font-mono" value={form.sourceId} onChange={(event) => setForm({ ...form, sourceId: event.target.value })} placeholder="粘贴爱发电 ID"/></Field></div><Field label="AccessHub SKU"><select className="access-input" value={form.skuId} onChange={(event) => setForm({ ...form, skuId: event.target.value })}>{activeSkus.map((sku) => <option key={sku.id} value={sku.id}>{sku.code} · {sku.name}</option>)}</select></Field><div className="rounded-xl border border-primary/40 bg-primary-soft px-4 py-3 text-xs leading-5 text-aqua"><strong className="font-medium">映射只负责连接商品</strong><span className="mt-0.5 block">权益类型、数量与有效期由本地 SKU 定义；爱发电订单的 month 会覆盖计划类 SKU 的购买周期；项目商品则按 SKU 月数乘以 month 开通。</span></div><Field label="每件商品发码数"><input type="number" min="1" max="1000" className="access-input" value={form.codesPerItem} onChange={(event) => setForm({ ...form, codesPerItem: event.target.value })}/></Field><Toggle checked={form.enabled} onChange={(enabled) => setForm({ ...form, enabled })} title="启用映射" detail="停用后不再接收该商品的自动履约"/>{notice && <Notice value={notice}/>}</div><EditorActions dirty={dirty} saving={saving} onReset={() => setForm(baseline)} label={mode === 'new' ? '创建映射' : '保存映射'}/></form></div>
  }

  return <div className="space-y-7"><section className="grid grid-cols-1 gap-4 md:grid-cols-2"><article className="dark deep-card p-6 text-white"><div className="flex items-start justify-between"><span className="grid size-10 place-items-center rounded-xl bg-foreground/10"><HeartHandshake size={19}/></span><div className="flex gap-1.5"><ConfigBadge configured={webhookConfigured} label="回调"/><ConfigBadge configured={messengerConfigured} label="私信"/></div></div><h2 className="mt-6 text-xl font-semibold">爱发电支付服务</h2><p className="mt-2 text-sm leading-6 text-muted-foreground">爱发电负责结算和支付事件，AccessHub SKU 与订阅状态机负责最终履约。</p><a href="https://afdian.com/dashboard/dev" target="_blank" rel="noreferrer" className="mt-5 inline-flex items-center gap-1.5 text-xs text-primary">打开爱发电开发者后台 <ExternalLink size={13}/></a></article><article className="soft-card p-6"><p className="text-xs font-medium text-tone">匹配顺序</p><ol className="mt-5 space-y-4 text-sm"><li><strong className="mr-3 font-mono text-muted-foreground">01</strong>爱发电 SKU ID</li><li><strong className="mr-3 font-mono text-muted-foreground">02</strong>爱发电方案 ID</li><li><strong className="mr-3 font-mono text-muted-foreground">03</strong>映射到一个本地 SKU</li></ol></article></section><section><div className="mb-3 flex items-baseline justify-between gap-4"><h2 className="font-semibold">商品映射</h2><p className="text-xs text-muted-foreground">{mappings.filter((mapping) => mapping.enabled).length} 条启用，共 {mappings.length} 条</p></div><div className="mb-4 flex flex-col gap-3 sm:flex-row"><SearchField value={query} onChange={setQuery} placeholder="搜索爱发电商品或本地 SKU"/><button type="button" aria-pressed={!showDisabled} onClick={() => setShowDisabled((value) => !value)} className={`btn ${showDisabled ? 'btn-secondary' : 'border-primary/40 bg-primary-soft text-primary-soft-foreground'}`}>只看启用</button><Link href="/admin/afdian/mappings/new" className="btn btn-primary"><Plus size={16} aria-hidden/>新增映射</Link></div>{notice && mappings.length > 0 && <div className="mb-4"><Notice value={notice}/></div>}{loading && !mappings.length ? <ListSkeleton/> : notice && !mappings.length ? <LoadError message={notice.text} onRetry={() => void load()}/> : !mappings.length ? <Empty title="还没有商品映射" detail="把爱发电方案或 SKU 连接到本地 SKU 后，付款订单才能自动发码。"/> : !visibleMappings.length ? <NoMatches query={query} onClear={() => { setQuery(''); setShowDisabled(true) }}/> : <div className="grid grid-cols-1 gap-3 lg:grid-cols-2">{visibleMappings.map((mapping) => <article key={mapping.id} className={`soft-card p-5 `}><div className="flex items-start gap-4"><Link href={`/admin/afdian/mappings/${mapping.id}`} className="min-w-0 flex-1"><div className="flex items-center gap-2"><h3 className="truncate font-medium">{mapping.name || `${mapping.externalOfferType}:${mapping.externalOfferId}`}</h3><span className={`rounded-md px-2 py-0.5 text-2xs ${mapping.enabled ? 'bg-success-soft text-success' : 'bg-muted text-muted-foreground'}`}>{mapping.enabled ? '启用' : '停用'}</span></div><code className="mt-1.5 block truncate text-2xs text-muted-foreground">{mapping.externalOfferType}:{mapping.externalOfferId}</code><p className="mt-4 text-xs text-muted-foreground">→ {mapping.skuCode} · {mapping.skuName} · 每件 {mapping.codesPerItem} 码</p></Link><ConfirmDialog title={`删除映射“${mapping.name || mapping.externalOfferId}”`} description="删除后，新订单无法通过这条规则履约。已有订单和兑换码不受影响。" confirmLabel="删除映射" pendingLabel="正在删除…" onConfirm={() => remove(mapping)} trigger={<button type="button" aria-label={`删除映射 ${mapping.name}`} className="btn btn-ghost btn-icon -mr-2 -mt-2 shrink-0 hover:text-danger"><Trash2 size={16} aria-hidden/></button>}/></div></article>)}</div>}</section></div>
}

function ConfigBadge({ configured, label }: { configured: boolean; label: string }) { return <span className={`rounded-md px-2 py-1 text-2xs ${configured ? 'bg-success-soft text-success' : 'bg-warning-soft text-warning'}`}>{label}{configured ? '已配置' : '未配置'}</span> }
