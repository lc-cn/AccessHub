'use client'

import Link from 'next/link'
import { useState } from 'react'
import { Dialog } from '@base-ui/react/dialog'
import { Copy, Download, ExternalLink, Link2, Plus, X } from 'lucide-react'
import type { AfdianMapping, Sku } from '@/components/access-hub/types'
import { Field } from '@/components/access-hub/ui'
import { redeemLink } from '@/lib/redeem-code'
import type { Catalog } from './catalog'
import { FormDialog } from './dialogs'
import { benefitText, formatDuration, formatNumber, skuKinds } from './format'
import { pageOf, sendJson, useAdminList, useApi, useCopied, useListState, useOpen } from './hooks'
import type { ApiState, ListItem, ListState } from './hooks'
import { CopyText, PageHeader, Tabs } from './page'
import { Badge, codeStates, enabledStatus, StatusBadge } from './status'
import type { StatusTone } from './status'
import { Day, Filter, ListView, NameCell, SelectionBar, statusOptions, Toolbar, useSelection } from './table'
import type { Column } from './table'

type View = 'skus' | 'codes' | 'mappings'
export const skuHref = (id: string) => `/admin/skus/${encodeURIComponent(id)}`
const mappingHref = (item: { id: string }) => `/admin/afdian/mappings/${encodeURIComponent(item.id)}`
export const saleStatus: Record<string, { label: string; tone: StatusTone }> = { true: { label: '在售', tone: 'success' }, false: { label: '停售', tone: 'neutral' } }

export function ProductsPage({ view }: { view: View }) {
  const catalog = useApi<Catalog>('/api/admin/afdian-mappings')
  const { data } = catalog
  const [issued, setIssued] = useState(0)
  return <>
    <PageHeader title="商品" description="商品定义卖什么、有效多久。用户在渠道付款后收到兑换码，兑换后获得商品的内容。" action={view === 'skus' ? <Link href="/admin/skus/new" className="btn btn-primary"><Plus size={16} aria-hidden/>新建商品</Link> : view === 'codes' ? <IssueCodes skus={data?.skus ?? []} onIssued={() => setIssued((count) => count + 1)}/> : <NewMapping catalog={data}/>}/>
    <Tabs label="商品" items={[{ href: '/admin/skus', label: '商品', current: view === 'skus' }, { href: '/admin/skus?tab=codes', label: '兑换码', current: view === 'codes' }, { href: '/admin/skus?tab=mappings', label: '渠道商品', current: view === 'mappings' }]}/>
    {view === 'codes' ? <AllCodes key={issued}/> : view === 'mappings' ? <Mappings catalog={catalog}/> : <Skus/>}
  </>
}

const skuColumns: Column<Sku>[] = [
  { label: '商品', sort: 'name', cell: (sku) => <NameCell href={skuHref(sku.id)} name={sku.name} detail={<code>{sku.code}</code>}/> },
  { label: '类型', cell: (sku) => skuKinds[sku.kind] },
  { label: '内容', cell: (sku) => benefitText(sku.kind === 'plan' ? { ...sku, projectName: null } : sku) },
  { label: '有效期', cell: (sku) => formatDuration(sku.durationValue, sku.durationUnit) },
  { label: '状态', cell: (sku) => <StatusBadge of={saleStatus} value={String(sku.active)}/> },
  { label: '更新时间', sort: 'updatedAt', cell: (sku) => <Day value={sku.updatedAt}/> },
]
function Skus() {
  const list = useListState('/admin/skus')
  const { data, error, loading, reload } = useApi<Catalog>('/api/admin/skus')
  const [kind, status] = [list.get('kind'), list.get('status')]
  const page = data && pageOf(data.skus, list, (sku) => `${sku.name} ${sku.code} ${sku.description} ${sku.planName ?? ''}`, { name: (sku) => sku.name, updatedAt: (sku) => sku.updatedAt }, (sku) => (!kind || sku.kind === kind) && (!status || String(sku.active) === status))
  return <>
    <Toolbar list={list} placeholder="搜索商品名称或编码" total={page?.total}><Filter list={list} name="kind" label="类型" all="全部类型" options={Object.entries(skuKinds).map(([value, label]) => ({ value, label }))}/><Filter list={list} name="status" label="状态" all="全部状态" options={[{ value: 'true', label: '在售' }, { value: 'false', label: '停售' }]}/></Toolbar>
    <ListView label="商品" list={list} data={page} error={error} loading={loading} onRetry={() => void reload()} columns={skuColumns} defaultSort="-updatedAt" href={(sku) => skuHref(sku.id)} empty={{ title: '还没有商品', detail: '商品可以是一段时间的计划、一批 Credits，或由下游项目开通的服务。', action: <Link href="/admin/skus/new" className="btn btn-primary">新建商品</Link> }}/>
  </>
}

function AllCodes() { return <CodeList list={useListState('/admin/skus?tab=codes')}/> }

function download(codes: string[]) {
  const url = URL.createObjectURL(new Blob([`${codes.join('\n')}\n`], { type: 'text/plain;charset=utf-8' }))
  const link = Object.assign(document.createElement('a'), { href: url, download: `accesshub-codes-${new Date().toISOString().slice(0, 10)}.txt` })
  document.body.appendChild(link); link.click(); link.remove(); URL.revokeObjectURL(url)
}

/** 兑换码列表。给出 skuId 时只列这个商品的。 */
export function CodeList({ list, skuId }: { list: ListState; skuId?: string }) {
  const fixed: Record<string, string> = skuId ? { sku: skuId } : {}
  const { data, error, loading, reload } = useAdminList('redeem-codes', list, fixed)
  const selection = useSelection(['q', 'status', 'sort', 'page'].map(list.get).join('\n'))
  const { copied, copy } = useCopied()
  type Code = ListItem<'redeem-codes'>
  const codes = (data?.items ?? []).filter((item) => selection.selected.has(item.id)).map((item) => item.code)
  const columns: Column<Code>[] = [
    { label: '兑换码', cell: (item) => <CopyText value={item.code} label={`兑换码 ${item.code}`}/> },
    { label: '内容', cell: (item) => <NameCell name={benefitText(item)} detail={formatDuration(item.durationValue, item.durationUnit)}/> },
    { label: '状态', cell: (item) => <StatusBadge of={codeStates} value={item.state}/> },
    { label: '兑换人', cell: (item) => item.redeemedBy ? <NameCell href={`/admin/users/${encodeURIComponent(item.redeemedBy)}`} name={item.redeemedByName || '未命名用户'}/> : <span className="text-muted-foreground">—</span> },
    { label: '来源', cell: (item) => item.orderId ? <Link href={`/admin/orders/${encodeURIComponent(item.orderId)}`} className="rounded text-primary underline-offset-4 hover:underline">订单</Link> : '手动生成' },
    { label: '生成时间', sort: 'createdAt', cell: (item) => <Day value={item.createdAt}/> },
  ]
  return <>
    <Toolbar list={list} placeholder="搜索兑换码、内容或兑换人" total={data?.total}><Filter list={list} name="status" label="状态" all="全部状态" options={statusOptions(codeStates, data?.counts)}/></Toolbar>
    <ListView label="兑换码" list={list} data={data} error={error} loading={loading} onRetry={() => void reload()} columns={columns} defaultSort="-createdAt" selection={{ selected: selection.selected, change: selection.change, nameOf: (item) => item.code }} empty={{ title: '还没有兑换码', detail: '用户付款后会自动生成，也可以在“兑换码”标签页手动生成一批。' }}/>
    <SelectionBar count={codes.length} onClear={selection.clear}><button type="button" onClick={() => void copy(codes.join('\n'))} className="btn btn-secondary px-3"><Copy size={15} aria-hidden/>{copied && copied === codes.join('\n') ? '已复制' : '复制'}</button><button type="button" onClick={() => download(codes)} className="btn btn-secondary px-3"><Download size={15} aria-hidden/>下载</button></SelectionBar>
  </>
}

/** 生成一批兑换码，随后显示结果，可以复制兑换码或兑换链接。 */
export function IssueCodes({ skus, skuId, onIssued }: { skus: Sku[]; skuId?: string; onIssued: () => void }) {
  const active = skus.filter((sku) => sku.active)
  const [form, setForm] = useState({ skuId: '', count: '1' })
  const [issued, setIssued] = useState<string[]>([])
  const issue = async () => {
    const { codes } = await sendJson<{ codes: string[] }>('/api/admin/redeem-codes', 'POST', form)
    setIssued(codes); onIssued()
  }
  return <>
    <FormDialog title="生成兑换码" description="内容和有效期由商品决定。生成后不能修改。" submitLabel="生成兑换码" pendingLabel="正在生成…" disabled={!form.skuId} onOpen={() => { setIssued([]); setForm({ skuId: skuId ?? active[0]?.id ?? '', count: '1' }) }} onSubmit={issue} trigger={<button type="button" disabled={skuId ? !active.some((sku) => sku.id === skuId) : !active.length} className="btn btn-primary"><Plus size={16} aria-hidden/>生成兑换码</button>}>
      <Field label="商品"><select required disabled={Boolean(skuId)} value={form.skuId} onChange={(event) => setForm({ ...form, skuId: event.target.value })} className="access-input">{active.map((sku) => <option key={sku.id} value={sku.id}>{sku.name}（{sku.code}）</option>)}</select></Field>
      <Field label="数量" hint="一次最多 1000 个"><input type="number" min="1" max="1000" required value={form.count} onChange={(event) => setForm({ ...form, count: event.target.value })} className="access-input tabular-nums"/></Field>
    </FormDialog>
    <IssuedCodes codes={issued} external={skus.some((sku) => sku.id === form.skuId && sku.kind === 'external')} onClose={() => setIssued([])}/>
  </>
}

function IssuedCodes({ codes, external, onClose }: { codes: string[]; external: boolean; onClose: () => void }) {
  const { copied, copy } = useCopied()
  const links = codes.map((code) => redeemLink(window.location.origin, code))
  return <Dialog.Root open={codes.length > 0} onOpenChange={(open) => { if (!open) onClose() }}>
    <Dialog.Portal>
      <Dialog.Backdrop className="fixed inset-0 z-40 bg-overlay transition-opacity duration-200 data-ending-style:opacity-0 data-starting-style:opacity-0"/>
      <Dialog.Popup className="glass glass-strong fixed! inset-x-3 bottom-3 z-50 flex max-h-[calc(100dvh-1.5rem)] flex-col rounded-3xl p-6 transition-opacity duration-200 outline-none data-ending-style:opacity-0 data-starting-style:opacity-0 sm:inset-x-auto sm:bottom-auto sm:left-1/2 sm:top-1/2 sm:w-[32rem] sm:-translate-x-1/2 sm:-translate-y-1/2">
        <div className="flex items-start justify-between gap-4"><div className="min-w-0"><Dialog.Title className="text-base font-semibold">已生成 {formatNumber(codes.length)} 个兑换码</Dialog.Title><Dialog.Description className="mt-1 text-sm text-muted-foreground">把兑换链接发给用户。用户打开链接、登录并确认内容后完成兑换。{external && '请提醒用户，用在项目里登录的同一个 ProfileHub 账号兑换。'}</Dialog.Description></div><Dialog.Close aria-label="关闭" className="btn btn-ghost btn-icon -mr-3 -mt-2 shrink-0"><X size={17} aria-hidden/></Dialog.Close></div>
        <ul className="mt-4 min-h-0 divide-y divide-border overflow-y-auto rounded-xl border border-border bg-card px-4">{codes.slice(0, 20).map((code) => <li key={code} className="py-2.5 text-sm"><CopyText value={code} label={`兑换码 ${code}`}/></li>)}</ul>
        {codes.length > 20 && <p className="mt-2 text-xs text-muted-foreground">这里显示前 20 个。复制和下载包含全部。</p>}
        {codes.length === 1 && <a href={links[0]} target="_blank" rel="noreferrer" className="mt-3 inline-flex min-h-8 items-center gap-1 self-start rounded text-sm text-primary underline-offset-4 hover:underline pointer-coarse:min-h-11">打开兑换页面，自己试一次<ExternalLink size={13} aria-hidden/></a>}
        <div className="mt-5 grid gap-2 sm:flex sm:flex-wrap sm:justify-end">
          <button type="button" onClick={() => download(codes)} className="btn btn-ghost"><Download size={15} aria-hidden/>下载</button>
          <button type="button" onClick={() => void copy(codes.join('\n'))} className="btn btn-secondary"><Copy size={15} aria-hidden/>{copied === codes.join('\n') && copied ? '已复制' : '复制兑换码'}</button>
          <button type="button" onClick={() => void copy(links.join('\n'))} className="btn btn-primary max-sm:order-first"><Link2 size={15} aria-hidden/>{copied === links.join('\n') && copied ? '已复制' : '复制兑换链接'}</button>
        </div>
      </Dialog.Popup>
    </Dialog.Portal>
  </Dialog.Root>
}

export const mappingName = (item: AfdianMapping) => item.name || `爱发电${item.externalOfferType === 'sku' ? '型号' : '方案'} ${item.externalOfferId.slice(0, 8)}`
const mappingColumns: Column<AfdianMapping>[] = [
  { label: '渠道商品', sort: 'name', cell: (item) => <NameCell href={mappingHref(item)} name={mappingName(item)} detail={<code>{item.externalOfferId}</code>}/> },
  { label: '类型', cell: (item) => item.externalOfferType === 'sku' ? '爱发电型号' : '爱发电方案' },
  { label: '对应商品', cell: (item) => <NameCell href={skuHref(item.skuId)} name={item.skuName} detail={item.skuCode}/> },
  { label: '每件发码数', numeric: true, cell: (item) => item.codesPerItem },
  { label: '状态', cell: (item) => <StatusBadge of={enabledStatus} value={String(item.enabled)}/> },
  { label: '更新时间', sort: 'updatedAt', cell: (item) => <Day value={item.updatedAt}/> },
]
function Mappings({ catalog: { data, error, loading, reload } }: { catalog: ApiState<Catalog> }) {
  const list = useListState('/admin/skus?tab=mappings')
  const status = list.get('status')
  const page = data && pageOf(data.afdianMappings, list, (item) => `${mappingName(item)} ${item.externalOfferId} ${item.skuCode} ${item.skuName}`, { name: mappingName, updatedAt: (item) => item.updatedAt }, (item) => !status || String(item.enabled) === status)
  return <>
    <div className="mb-4 flex flex-wrap items-center gap-x-4 gap-y-2 text-sm text-muted-foreground">
      {data && <><span className="flex items-center gap-2">付款通知<Badge tone={data.afadianWebhookConfigured ? 'success' : 'warning'}>{data.afadianWebhookConfigured ? '已配置' : '未配置'}</Badge></span><span className="flex items-center gap-2">私信发送<Badge tone={data.afadianMessengerConfigured ? 'success' : 'warning'}>{data.afadianMessengerConfigured ? '已配置' : '未配置'}</Badge></span></>}
      <a href="https://afdian.com/dashboard/dev" target="_blank" rel="noreferrer" className="inline-flex min-h-8 items-center gap-1 rounded text-primary underline-offset-4 hover:underline pointer-coarse:min-h-11">爱发电开发者后台<ExternalLink size={13} aria-hidden/></a>
    </div>
    <Toolbar list={list} placeholder="搜索渠道商品或对应商品" total={page?.total}><Filter list={list} name="status" label="状态" all="全部状态" options={[{ value: 'true', label: '启用' }, { value: 'false', label: '停用' }]}/></Toolbar>
    <ListView label="渠道商品" list={list} data={page} error={error} loading={loading} onRetry={() => void reload()} columns={mappingColumns} defaultSort="-updatedAt" href={mappingHref} empty={{ title: '还没有渠道商品', detail: '把爱发电的方案或型号对应到这里的商品，用户付款后才能自动发放兑换码。', action: <NewMapping catalog={data}/> }}/>
  </>
}

const emptyMapping = { externalOfferType: 'plan', externalOfferId: '', name: '', skuId: '', codesPerItem: '1' }
export function NewMapping({ catalog, skuId }: { catalog: Catalog | null; skuId?: string }) {
  const open = useOpen()
  const [form, setForm] = useState(emptyMapping)
  const edit = (patch: Partial<typeof emptyMapping>) => setForm((current) => ({ ...current, ...patch }))
  const active = (catalog?.skus ?? []).filter((sku) => sku.active)
  const create = async () => {
    const externalOfferId = form.externalOfferId.trim()
    // Saving an offer that is already connected would silently change it.
    if (catalog?.afdianMappings.some((item) => item.externalOfferType === form.externalOfferType && item.externalOfferId === externalOfferId)) throw new Error('这个渠道商品已经连接过了，请在列表里打开它修改。')
    const { mapping } = await sendJson<{ mapping: AfdianMapping }>('/api/admin/afdian-mappings', 'POST', { ...form, externalOfferId, enabled: true })
    open(mappingHref(mapping))
  }
  return <FormDialog title="连接渠道商品" description="用户购买这个爱发电商品后，自动发放所选商品的兑换码。" submitLabel="连接渠道商品" pendingLabel="正在连接…" disabled={!form.skuId} onOpen={() => setForm({ ...emptyMapping, skuId: skuId ?? active[0]?.id ?? '' })} onSubmit={create} trigger={<button type="button" disabled={!active.length} title={active.length ? undefined : '请先新建在售的商品'} className="btn btn-primary"><Plus size={16} aria-hidden/>连接渠道商品</button>}>
    <Field label="爱发电商品类型"><select value={form.externalOfferType} onChange={(event) => edit({ externalOfferType: event.target.value })} className="access-input"><option value="plan">方案</option><option value="sku">型号（SKU）</option></select></Field>
    <Field label="爱发电商品 ID" hint="连接后不能修改"><input required pattern="\S+" title="不能包含空格" value={form.externalOfferId} onChange={(event) => edit({ externalOfferId: event.target.value })} className="access-input font-mono"/></Field>
    <Field label="显示名称（可选）"><input maxLength={120} value={form.name} onChange={(event) => edit({ name: event.target.value })} className="access-input" placeholder="专业版月卡"/></Field>
    <Field label="对应商品"><select required value={form.skuId} onChange={(event) => edit({ skuId: event.target.value })} className="access-input">{active.map((sku) => <option key={sku.id} value={sku.id}>{sku.name}（{sku.code}）</option>)}</select></Field>
    <Field label="每件发码数"><input type="number" min="1" max="1000" required value={form.codesPerItem} onChange={(event) => edit({ codesPerItem: event.target.value })} className="access-input tabular-nums"/></Field>
  </FormDialog>
}
