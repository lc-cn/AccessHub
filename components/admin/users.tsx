'use client'

import { useAdminList, useListState } from './hooks'
import type { ListItem } from './hooks'
import { PageHeader } from './page'
import { StatusBadge, userFilters, userRoles } from './status'
import { Day, Filter, ListView, NameCell, statusOptions, Toolbar } from './table'
import type { Column } from './table'

type User = ListItem<'users'>
const userHref = (user: { id: string }) => `/admin/users/${encodeURIComponent(user.id)}`
const columns: Column<User>[] = [
  { label: '用户', sort: 'name', cell: (user) => <NameCell href={userHref(user)} name={user.name || '未命名用户'} detail={user.email}/> },
  { label: '身份', cell: (user) => <span className="inline-flex flex-wrap justify-end gap-1.5"><StatusBadge of={userRoles} value={user.role}/>{user.suspendedAt && <StatusBadge of={userFilters} value="suspended"/>}</span> },
  { label: '注册时间', sort: 'createdAt', cell: (user) => <Day value={user.createdAt}/> },
]

export function UsersPage() {
  const list = useListState('/admin/users')
  const { data, error, loading, reload } = useAdminList('users', list)
  return <>
    <PageHeader title="用户" description="查看用户的权益、API Key、订单和调用记录，也可以补发权益。"/>
    <Toolbar list={list} placeholder="搜索姓名、邮箱或用户 ID" total={data?.total}><Filter list={list} name="status" label="身份或状态" all="全部用户" options={statusOptions(userFilters, data?.counts)}/></Toolbar>
    <ListView label="用户" list={list} data={data} error={error} loading={loading} onRetry={() => void reload()} columns={columns} defaultSort="-createdAt" href={userHref} empty={{ title: '还没有用户', detail: '用户第一次登录后会出现在这里。' }}/>
  </>
}
