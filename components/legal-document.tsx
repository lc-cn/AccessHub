import Link from 'next/link'
import type { ReactNode } from 'react'
import { ArrowLeft, ShieldCheck, Zap } from 'lucide-react'

export type LegalSection = {
  id: string
  title: string
  content: ReactNode
}

export function LegalDocument({ eyebrow, title, summary, sections }: {
  eyebrow: string
  title: string
  summary: string
  sections: LegalSection[]
}) {
  return <main className="min-h-dvh text-foreground">
    <header className="border-b border-border bg-card/80 backdrop-blur">
      <div className="mx-auto flex max-w-6xl items-center justify-between px-6 py-4 lg:px-8">
        <Link href="/login" className="flex items-center gap-3" aria-label="返回 AccessHub">
          <span className="grid size-9 place-items-center rounded-xl bg-primary text-primary-foreground"><Zap size={16} fill="currentColor"/></span>
          <span><strong className="block text-sm font-semibold text-foreground">AccessHub</strong><span className="block text-2xs text-muted-foreground">L2CL API ACCESS</span></span>
        </Link>
        <Link href="/login" className="inline-flex items-center gap-2 text-xs font-medium text-muted-foreground transition hover:text-primary"><ArrowLeft size={14}/>返回登录</Link>
      </div>
    </header>

    <div className="mx-auto max-w-6xl px-6 py-12 lg:px-8 lg:py-16">
      <section className="overflow-hidden dark deep-card px-7 py-10 text-white sm:px-10 lg:px-12">
        <div className="flex items-center gap-2 text-xs font-medium text-primary"><ShieldCheck size={15}/>{eyebrow}</div>
        <h1 className="mt-5 text-3xl font-semibold tracking-[-.04em] sm:text-5xl">{title}</h1>
        <p className="mt-5 max-w-3xl text-sm leading-7 text-muted-foreground">{summary}</p>
        <p className="mt-8 text-xs text-muted-foreground">生效日期：2026 年 9 月 14 日 · 最近更新：2026 年 9 月 14 日</p>
      </section>

      <div className="mt-8 grid grid-cols-1 gap-8 lg:grid-cols-[230px_minmax(0,1fr)]">
        <aside className="h-fit soft-card p-5 lg:sticky lg:top-6">
          <p className="text-2xs font-medium text-primary">目录</p>
          <nav className="mt-4 space-y-1" aria-label={`${title}目录`}>
            {sections.map((section, index) => <a key={section.id} href={`#${section.id}`} className="flex gap-3 rounded-lg px-2 py-2 text-xs leading-5 text-muted-foreground transition hover:bg-muted/60 hover:text-foreground"><span className="font-mono text-muted-foreground">{String(index + 1).padStart(2, '0')}</span>{section.title}</a>)}
          </nav>
        </aside>

        <article className="soft-card px-6 py-3 sm:px-9">
          {sections.map((section) => <section key={section.id} id={section.id} className="scroll-mt-8 border-b border-border py-8 last:border-0">
            <h2 className="text-lg font-semibold tracking-[-.02em] text-foreground">{section.title}</h2>
            <div className="mt-4 space-y-4 text-sm leading-7 text-foreground/80 [&_a]:font-medium [&_a]:text-primary [&_a]:underline-offset-4 hover:[&_a]:underline [&_li]:pl-1 [&_ul]:ml-5 [&_ul]:list-disc [&_ul]:space-y-2">{section.content}</div>
          </section>)}
        </article>
      </div>

      <footer className="mt-10 flex flex-wrap items-center justify-between gap-4 border-t border-border pt-6 text-xs text-muted-foreground">
        <span>© 2026 L2CL AccessHub</span>
        <div className="flex gap-5"><Link href="/privacy" className="hover:text-foreground">隐私政策</Link><Link href="/terms" className="hover:text-foreground">服务条款</Link><a href="https://afdian.com/a/lc-cn" target="_blank" rel="noreferrer" className="hover:text-foreground">联系运营者</a></div>
      </footer>
    </div>
  </main>
}
