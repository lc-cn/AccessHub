'use client'

import { useState } from 'react'
import { Plus } from 'lucide-react'
import type { Project } from '@/components/access-hub/types'
import { Field } from '@/components/access-hub/ui'
import { FormDialog } from './dialogs'
import { pageOf, sendJson, useApi, useListState, useOpen } from './hooks'
import { PageHeader } from './page'
import { Badge, enabledStatus, StatusBadge } from './status'
import { Day, Filter, ListView, NameCell, Toolbar } from './table'
import type { Column } from './table'

export const projectHref = (project: { id: string }) => `/admin/projects/${encodeURIComponent(project.id)}`
const columns: Column<Project>[] = [
  { label: '项目', sort: 'name', cell: (project) => <NameCell href={projectHref(project)} name={project.name} detail={<code>{project.code}</code>}/> },
  { label: '状态', cell: (project) => <StatusBadge of={enabledStatus} value={String(project.enabled)}/> },
  { label: '凭据', cell: (project) => project.tokenPrefix ? <code className="text-xs">{project.tokenPrefix}</code> : <Badge tone="warning">还没有生成</Badge> },
  { label: '接收方式', cell: (project) => project.webhookUrl ? '主动通知' : '项目自行拉取' },
  { label: '更新时间', sort: 'updatedAt', cell: (project) => <Day value={project.updatedAt}/> },
]

export function ProjectsPage() {
  const list = useListState('/admin/projects')
  const { data, error, loading, reload } = useApi<{ projects: Project[] }>('/api/admin/projects')
  const status = list.get('status')
  const page = data && pageOf(data.projects, list, (project) => `${project.name} ${project.code}`, { name: (project) => project.name, updatedAt: (project) => project.updatedAt }, (project) => !status || String(project.enabled) === status)
  return <>
    <PageHeader title="项目" description="接收购买结果的下游应用。用户买了项目商品后，AccessHub 会通知对应的项目开通。" action={<NewProject/>}/>
    <Toolbar list={list} placeholder="搜索项目名称或编码" total={page?.total}><Filter list={list} name="status" label="状态" all="全部状态" options={[{ value: 'true', label: '启用' }, { value: 'false', label: '停用' }]}/></Toolbar>
    <ListView label="项目" list={list} data={page} error={error} loading={loading} onRetry={() => void reload()} columns={columns} href={projectHref} empty={{ title: '还没有项目', detail: '新增项目并生成凭据后，就可以出售由它开通的商品。', action: <NewProject/> }}/>
  </>
}

const emptyProject = { name: '', code: '', webhookUrl: '' }
function NewProject() {
  const open = useOpen()
  const [form, setForm] = useState(emptyProject)
  const create = async () => {
    const { project } = await sendJson<{ project: Project }>('/api/admin/projects', 'POST', { ...form, enabled: true })
    open(projectHref(project))
  }
  return <FormDialog title="新增项目" description="创建后按页面上的步骤完成接入。" submitLabel="新增项目" pendingLabel="正在新增…" onOpen={() => setForm(emptyProject)} onSubmit={create} trigger={<button type="button" className="btn btn-primary"><Plus size={16} aria-hidden/>新增项目</button>}>
    <Field label="名称" hint="用户兑换成功后会看到这个名称"><input required maxLength={80} className="access-input" value={form.name} onChange={(event) => setForm({ ...form, name: event.target.value })} placeholder="示例应用"/></Field>
    <Field label="编码" hint="小写字母、数字、横线或下划线。随每个通知发给项目，用来识别来源"><input required className="access-input font-mono" value={form.code} onChange={(event) => setForm({ ...form, code: event.target.value.toLowerCase() })} placeholder="example-app"/></Field>
    <Field label="通知地址（可选）" hint="项目接收购买通知的完整地址，在项目的接入说明里查找。可以创建后再填。"><input className="access-input font-mono" inputMode="url" value={form.webhookUrl} onChange={(event) => setForm({ ...form, webhookUrl: event.target.value })} placeholder="https://app.example.com/webhooks/accesshub"/></Field>
  </FormDialog>
}
