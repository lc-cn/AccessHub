'use client'

import { useId, useState } from 'react'
import { AlertTriangle, CheckCircle2, CircleOff, FileJson, Upload } from 'lucide-react'
import type { ServiceApi, ServiceParameter } from './types'
import type { OpenApiConversion } from '@/lib/openapi-import'
import { requestJson } from '@/lib/http-client'

// Keep in step with MAX_OPENAPI_DOCUMENT_BYTES; that module depends on Node and cannot be bundled here.
const MAX_DOCUMENT_BYTES = 2 * 1024 * 1024

type PreviewOperation = { code: string; name: string; description: string; method: ServiceApi['method']; path: string; parameters: ServiceParameter[]; warnings: string[]; conflict: boolean }
type Preview = Pick<OpenApiConversion, 'document' | 'skipped' | 'warnings'> & { operations: PreviewOperation[] }
type ImportResult = { apis: ServiceApi[]; conflicts: string[] }

const focusRing = 'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/30'

export function OpenApiImport({ serviceId, onImported }: { serviceId: string; onImported: (apis: ServiceApi[]) => void }) {
  const id = useId()
  const [open, setOpen] = useState(false)
  const [document, setDocument] = useState('')
  const [fileName, setFileName] = useState('')
  const [preview, setPreview] = useState<Preview | null>(null)
  const [selected, setSelected] = useState<ReadonlySet<string>>(new Set())
  const [usageUnits, setUsageUnits] = useState('1')
  const [timeoutMs, setTimeoutMs] = useState('30000')
  const [enabled, setEnabled] = useState(false)
  const [busy, setBusy] = useState<'preview' | 'import' | null>(null)
  const [error, setError] = useState('')
  const [result, setResult] = useState<ImportResult | null>(null)

  const selectable = preview?.operations.filter((item) => !item.conflict) ?? []
  const defaultsReady = usageUnits.trim() !== '' && timeoutMs.trim() !== ''

  const replaceDocument = (value: string, name = '') => { setDocument(value); setFileName(name); setPreview(null); setSelected(new Set()); setResult(null); setError('') }
  const readFile = async (file: File | undefined) => {
    if (!file) return
    if (file.size > MAX_DOCUMENT_BYTES) { replaceDocument(''); setError('OpenAPI 文档不能超过 2 MB，请拆分后再导入'); return }
    try { replaceDocument(await file.text(), file.name) } catch { setError('文件读取失败，请重新选择') }
  }
  const send = <T,>(payload: { mode: 'preview' | 'import'; codes?: string[]; enabled?: boolean }) => requestJson<T>(`/api/admin/services/${encodeURIComponent(serviceId)}/apis/import`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ ...payload, document, usageUnits: Number(usageUnits), timeoutMs: Number(timeoutMs) }) })

  const runPreview = async () => {
    setBusy('preview'); setError(''); setResult(null); setPreview(null)
    try {
      const next = await send<Preview>({ mode: 'preview' })
      setPreview(next)
      setSelected(new Set(next.operations.filter((item) => !item.conflict).map((item) => item.code)))
    } catch (cause) { setError(cause instanceof Error ? cause.message : '文档解析失败') }
    finally { setBusy(null) }
  }
  const runImport = async () => {
    setBusy('import'); setError('')
    try {
      const next = await send<ImportResult>({ mode: 'import', codes: [...selected], enabled })
      replaceDocument('')
      setResult(next)
      if (next.apis.length) onImported(next.apis)
    } catch (cause) { setError(cause instanceof Error ? cause.message : 'API 导入失败') }
    finally { setBusy(null) }
  }
  const toggle = (code: string, checked: boolean) => setSelected((current) => { const next = new Set(current); if (checked) next.add(code); else next.delete(code); return next })

  return <section aria-label="从 OpenAPI 导入 API" className="mb-4 soft-card p-5">
    <div className="flex flex-wrap items-center justify-between gap-3">
      <div className="flex items-center gap-3"><span className="grid size-9 shrink-0 place-items-center rounded-xl bg-tone-soft text-tone"><FileJson size={16}/></span><div><h3 className="text-sm font-medium">从 OpenAPI 导入</h3><p className="mt-0.5 text-xs text-muted-foreground">粘贴或上传 OpenAPI 3.0 / 3.1 JSON，预览后批量创建 API。</p></div></div>
      <button type="button" aria-expanded={open} aria-controls={`${id}-panel`} onClick={() => setOpen(!open)} className={`rounded-xl bg-muted px-4 py-2.5 text-xs font-medium text-foreground/80 hover:bg-border ${focusRing}`}>{open ? '收起' : '导入文档'}</button>
    </div>
    <div id={`${id}-panel`} hidden={!open} className="mt-5 border-t border-border pt-5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <label htmlFor={`${id}-document`} className="text-xs font-medium text-muted-foreground">OpenAPI JSON 文档</label>
        <label className={`inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-border px-3 py-2 text-xs text-foreground/80 hover:bg-muted/60 focus-within:ring-2 focus-within:ring-ring/30 ${busy ? 'pointer-events-none opacity-40' : ''}`}><Upload size={13}/>上传 JSON 文件<input type="file" accept=".json,application/json" disabled={busy !== null} className="sr-only" onChange={(event) => { const input = event.currentTarget; void readFile(input.files?.[0]); input.value = '' }}/></label>
      </div>
      <textarea id={`${id}-document`} aria-describedby={`${id}-hint`} rows={8} spellCheck={false} disabled={busy !== null} value={document} onChange={(event) => replaceDocument(event.target.value)} className="access-input mt-2 resize-y font-mono text-xs" placeholder={'{ "openapi": "3.1.0", "paths": { } }'}/>
      <p id={`${id}-hint`} className="mt-1.5 text-2xs leading-4 text-muted-foreground">{fileName && `已读取 ${fileName}。`}最大 2 MB、200 个操作。YAML 请先转换为 JSON；外部 $ref 不会被请求。</p>
      <div className="mt-4 grid grid-cols-1 gap-4 sm:grid-cols-2">
        <label className="block"><span className="mb-2 block text-xs font-medium text-muted-foreground">默认单次计费次数</span><input type="number" min="0" max="10000" disabled={busy !== null} className="access-input tabular-nums" value={usageUnits} onChange={(event) => setUsageUnits(event.target.value)}/><span className="mt-1.5 block text-2xs text-muted-foreground">0 表示免费调用，不消耗任何配额</span></label>
        <label className="block"><span className="mb-2 block text-xs font-medium text-muted-foreground">默认上游超时（毫秒）</span><input type="number" min="1000" max="120000" step="1000" disabled={busy !== null} className="access-input tabular-nums" value={timeoutMs} onChange={(event) => setTimeoutMs(event.target.value)}/></label>
      </div>
      <div className="mt-4 flex justify-end"><button type="button" onClick={() => void runPreview()} disabled={!document.trim() || !defaultsReady || busy !== null} className={`rounded-xl bg-primary px-5 py-2.5 text-sm font-medium text-primary-foreground disabled:opacity-40 ${focusRing}`}>{busy === 'preview' ? '解析中…' : preview ? '重新预览' : '预览 API'}</button></div>

      <div aria-live="polite">
        {error && <p role="alert" className="mt-4 flex items-start gap-2 rounded-xl bg-danger-soft px-3 py-2.5 text-xs text-danger"><CircleOff size={14} className="shrink-0"/>{error}</p>}
        {busy === 'preview' && <div className="mt-4 h-28 animate-pulse rounded-xl bg-muted/60"><span className="sr-only">正在解析文档</span></div>}
        {result && <div className={`mt-4 rounded-xl px-3 py-2.5 text-xs leading-5 ${result.apis.length ? 'bg-success-soft text-success' : 'bg-warning-soft text-warning'}`}><p className="flex items-center gap-2"><CheckCircle2 size={14} className="shrink-0"/>{result.apis.length ? `已导入 ${result.apis.length} 个 API${result.apis.some((api) => !api.enabled) ? '，当前为停用状态，请逐个检查后启用' : '，已启用'}。` : '没有导入新的 API。'}</p>{result.conflicts.length > 0 && <p className="mt-1 break-all">以下编码已存在，已跳过：{result.conflicts.join('、')}</p>}</div>}
      </div>

      {preview && <div className="mt-6 border-t border-border pt-5">
        <h4 className="text-sm font-medium">{preview.document.title || '未命名文档'}<span className="ml-2 font-mono text-2xs font-normal text-muted-foreground">OpenAPI {preview.document.version}</span></h4>
        {preview.document.servers.length > 0 && <p className="mt-1 break-all font-mono text-2xs text-muted-foreground">{preview.document.servers.join('、')}</p>}
        <Messages items={preview.warnings}/>

        {preview.operations.length === 0 ? <p className="mt-4 rounded-xl bg-muted/60 px-4 py-8 text-center text-xs text-muted-foreground">文档中没有可导入的 API。</p> : <fieldset disabled={busy !== null} className="mt-4">
          <legend className="sr-only">选择要导入的 API</legend>
          <div className="mb-3 flex flex-wrap items-center justify-between gap-2 text-xs text-muted-foreground">
            <span aria-live="polite">可导入 {selectable.length} 个，已选 {selected.size} 个</span>
            <span className="flex gap-2"><button type="button" onClick={() => setSelected(new Set(selectable.map((item) => item.code)))} className={`rounded-lg border border-border px-3 py-1.5 ${focusRing}`}>全选</button><button type="button" onClick={() => setSelected(new Set())} className={`rounded-lg border border-border px-3 py-1.5 ${focusRing}`}>清空</button></span>
          </div>
          <ul className="max-h-[32rem] space-y-2 overflow-y-auto">{preview.operations.map((item) => <li key={item.code} className="rounded-xl bg-muted/60 p-3">
            <label className={`flex items-start gap-3 ${item.conflict ? 'cursor-not-allowed' : 'cursor-pointer'}`}>
              <input type="checkbox" checked={selected.has(item.code)} disabled={item.conflict} onChange={(event) => toggle(item.code, event.target.checked)} className="mt-0.5 size-4 shrink-0 accent-primary"/>
              <span className="min-w-0 flex-1"><span className="flex flex-wrap items-center gap-2"><strong className="text-sm font-medium">{item.name}</strong>{item.conflict && <span className="rounded-md bg-warning-soft px-2 py-0.5 text-2xs text-warning">编码已存在，将跳过</span>}</span><code className="mt-1 block break-all text-2xs text-muted-foreground"><span className="font-semibold text-primary">{item.method}</span> {item.path} → {item.code}</code></span>
            </label>
            {item.parameters.length > 0 && <details className="ml-7 mt-2 text-2xs text-muted-foreground"><summary className={`w-fit cursor-pointer rounded ${focusRing}`}>{item.parameters.length} 个参数</summary><ul className="mt-1.5 space-y-1">{item.parameters.map((parameter) => <li key={`${parameter.location}:${parameter.name}`} className="break-words"><code>{parameter.name}</code> · {parameter.location} · {parameter.dataType}{parameter.required && ' · 必填'}{parameter.description && ` · ${parameter.description}`}</li>)}</ul></details>}
            <div className="ml-7"><Messages items={item.warnings}/></div>
          </li>)}</ul>
        </fieldset>}

        {preview.skipped.length > 0 && <div className="mt-5"><h4 className="text-xs font-medium text-foreground/80">无法导入的操作（{preview.skipped.length}）</h4><ul className="mt-2 max-h-60 space-y-1.5 overflow-y-auto text-2xs leading-5 text-muted-foreground">{preview.skipped.map((item, index) => <li key={index} className="break-all rounded-lg border border-border px-3 py-2"><code>{item.method} {item.path}</code><span className="block text-warning">{item.reason}</span></li>)}</ul></div>}

        {selectable.length > 0 && <>
          <label className={`mt-5 flex items-center justify-between gap-4 rounded-xl border px-4 py-3 ${enabled ? 'border-warning/30 bg-warning-soft' : 'border-border'}`}><span><strong className="block text-sm font-medium">导入后立即启用</strong><span className="mt-1 block text-xs text-muted-foreground">{enabled ? '用户将可以立即调用这些 API，请确认参数与计费次数无误。' : '默认停用；检查参数与计费次数后再逐个启用。'}</span></span><input type="checkbox" checked={enabled} disabled={busy !== null} onChange={(event) => setEnabled(event.target.checked)} className="size-4 shrink-0 accent-primary"/></label>
          <div className="mt-4 flex justify-end"><button type="button" onClick={() => void runImport()} disabled={selected.size === 0 || !defaultsReady || busy !== null} className={`rounded-xl bg-primary px-5 py-2.5 text-sm font-medium text-primary-foreground disabled:opacity-40 ${focusRing}`}>{busy === 'import' ? '导入中…' : `导入 ${selected.size} 个 API`}</button></div>
        </>}
      </div>}
    </div>
  </section>
}

function Messages({ items }: { items: string[] }) {
  if (!items.length) return null
  return <ul className="mt-2 space-y-1 text-2xs leading-5 text-warning">{items.map((item) => <li key={item} className="flex items-start gap-1.5"><AlertTriangle size={12} className="mt-1 shrink-0"/><span className="break-words">{item}</span></li>)}</ul>
}
