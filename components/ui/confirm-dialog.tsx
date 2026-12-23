'use client'

import { useState } from 'react'
import type { ReactNode } from 'react'
import { AlertDialog } from '@base-ui/react/alert-dialog'

type Props = {
  trigger: React.ReactElement
  title: string
  description: ReactNode
  /** 写具体动作，例如“重放消息”，不写“确定” */
  confirmLabel: string
  pendingLabel: string
  tone?: 'primary' | 'danger'
  /** 抛出错误时弹窗保持打开并显示错误文字 */
  onConfirm: () => Promise<void>
  /** 确认前要选的内容，显示在说明下面 */
  children?: ReactNode
}

export function ConfirmDialog({ trigger, title, description, confirmLabel, pendingLabel, tone = 'danger', onConfirm, children }: Props) {
  const [open, setOpen] = useState(false)
  const [pending, setPending] = useState(false)
  const [error, setError] = useState('')
  const confirm = async () => {
    setPending(true); setError('')
    try { await onConfirm(); setOpen(false) }
    catch (reason) { setError(reason instanceof Error ? reason.message : '操作没有完成，请稍后重试') }
    finally { setPending(false) }
  }
  return <AlertDialog.Root open={open} onOpenChange={(next) => { if (pending) return; setError(''); setOpen(next) }}>
    <AlertDialog.Trigger render={trigger}/>
    <AlertDialog.Portal>
      <AlertDialog.Backdrop className="fixed inset-0 z-40 bg-overlay transition-opacity duration-200 data-ending-style:opacity-0 data-starting-style:opacity-0"/>
      <AlertDialog.Popup className="glass glass-strong fixed! inset-x-3 bottom-3 z-50 rounded-3xl p-6 transition-[translate,scale,opacity] duration-200 ease-(--ease) outline-none data-ending-style:opacity-0 data-ending-style:duration-100 data-starting-style:opacity-0 max-sm:data-starting-style:translate-y-6 sm:inset-x-auto sm:bottom-auto sm:left-1/2 sm:top-1/2 sm:w-[28rem] sm:-translate-x-1/2 sm:-translate-y-1/2 sm:data-starting-style:scale-95">
        <AlertDialog.Title className="text-base font-semibold">{title}</AlertDialog.Title>
        <AlertDialog.Description className="mt-2 break-words text-sm text-muted-foreground">{description}</AlertDialog.Description>
        {children}
        {error && <p role="alert" className="mt-4 rounded-xl bg-danger-soft px-3 py-2.5 text-sm text-danger">{error}</p>}
        <div className="mt-6 grid gap-2 sm:flex sm:justify-end"><AlertDialog.Close disabled={pending} className="btn btn-secondary">取消</AlertDialog.Close><button type="button" disabled={pending} onClick={() => void confirm()} className={`btn max-sm:order-first ${tone === 'danger' ? 'btn-danger' : 'btn-primary'}`}>{pending ? pendingLabel : confirmLabel}</button></div>
      </AlertDialog.Popup>
    </AlertDialog.Portal>
  </AlertDialog.Root>
}
