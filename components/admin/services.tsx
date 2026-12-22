'use client'

import Link from 'next/link'
import { Plus } from 'lucide-react'
import type { ApiService } from '@/components/access-hub/types'
import type { Catalog } from './catalog'
import { formatNumber } from './format'
import { pageOf, useApi, useListState } from './hooks'
import { PageHeader } from './page'
import { Badge, enabledStatus, StatusBadge } from './status'
import { Day, Filter, ListView, NameCell, Toolbar } from './table'
import type { Column } from './table'

export const serviceHref = (service: { id: string }) => `/admin/services/${encodeURIComponent(service.id)}`
const newService = <Link href="/admin/services/new" className="btn btn-primary"><Plus size={16} aria-hidden/>新增服务</Link>

export function ServicesPage() {
  const list = useListState('/admin/services')
  const { data, error, loading, reload } = useApi<Catalog>('/api/admin/services')
  const [status, project] = [list.get('status'), list.get('project')]
  const projectName = (id: string | null) => data?.projects.find((item) => item.id === id)?.name
  const page = data && pageOf(data.services, list, (service) => `${service.name} ${service.code} ${service.description} ${service.baseUrl} ${service.bindingName ?? ''}`, { name: (service) => service.name, apis: (service) => service.apis.length, updatedAt: (service) => service.updatedAt }, (service) => (!status || String(service.enabled) === status) && (!project || (service.projectId ?? 'none') === project))
  const columns: Column<ApiService>[] = [
    { label: '服务', sort: 'name', cell: (service) => <NameCell href={serviceHref(service)} name={service.name} detail={<code>{service.code}</code>}/> },
    { label: '状态', cell: (service) => <div className="flex flex-wrap gap-1"><StatusBadge of={enabledStatus} value={String(service.enabled)}/>{service.authType !== 'none' && !service.authConfigured && <Badge tone="warning">缺少密钥</Badge>}</div> },
    { label: '谁能调用', cell: (service) => service.requiredPermissionName ? `有“${service.requiredPermissionName}”的用户` : '所有用户' },
    { label: '所属项目', cell: (service) => projectName(service.projectId) ?? <span className="text-muted-foreground">—</span> },
    { label: 'API', sort: 'apis', numeric: true, cell: (service) => formatNumber(service.apis.length) },
    { label: '更新时间', sort: 'updatedAt', cell: (service) => <Day value={service.updatedAt}/> },
  ]
  return <>
    <PageHeader title="服务" description="连接上游服务，定义用户能通过网关调用的 API。" action={newService}/>
    <Toolbar list={list} placeholder="搜索服务名称、编码或地址" total={page?.total}>
      <Filter list={list} name="status" label="状态" all="全部状态" options={[{ value: 'true', label: '启用' }, { value: 'false', label: '停用' }]}/>
      {Boolean(data?.projects.length) && <Filter list={list} name="project" label="所属项目" all="全部项目" options={[...data!.projects.map((item) => ({ value: item.id, label: item.name })), { value: 'none', label: '不属于项目' }]}/>}
    </Toolbar>
    <ListView label="服务" list={list} data={page} error={error} loading={loading} onRetry={() => void reload()} columns={columns} defaultSort="-updatedAt" href={serviceHref} empty={{ title: '还没有服务', detail: '先连接一个上游服务，再为它定义用户可以调用的 API。', action: newService }}/>
  </>
}
