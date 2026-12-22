import { WorkspaceSkeleton } from '@/components/access-hub/workspace-shell'

export default function Loading() {
  return <div className="min-h-dvh">
    <aside aria-hidden className="glass fixed! inset-y-3 left-3 hidden w-64 rounded-3xl p-4 lg:block"><div className="animate-pulse"><div className="h-9 w-36 rounded-xl bg-muted"/><div className="mt-8 space-y-6">{[1, 3, 4].map((count) => <div key={count}><div className="mb-2 h-3 w-16 rounded bg-muted"/>{Array.from({ length: count }).map((_, index) => <div key={index} className="mb-1 h-10 rounded-xl bg-muted/70"/>)}</div>)}</div></div></aside>
    <div className="lg:pl-[17.5rem]"><div aria-hidden className="glass mx-3 mt-3 h-14 rounded-3xl lg:mx-8"/><main className="mx-auto max-w-[84rem] px-4 pt-6 sm:px-6 lg:px-8 lg:pt-8"><div aria-hidden className="mb-6 h-12 w-64 animate-pulse rounded-xl bg-muted"/><WorkspaceSkeleton/></main></div>
  </div>
}
