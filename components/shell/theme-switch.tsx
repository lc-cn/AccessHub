'use client'

import { useSyncExternalStore } from 'react'
import { Monitor, Moon, Sun } from 'lucide-react'
import { THEME_STORAGE_KEY, type ThemePreference } from './theme'

const options = [
  { value: 'light', label: '浅色', icon: Sun },
  { value: 'dark', label: '深色', icon: Moon },
  { value: 'system', label: '跟随系统', icon: Monitor },
] as const

function subscribe(notify: () => void) {
  window.addEventListener('storage', notify)
  window.addEventListener(THEME_STORAGE_KEY, notify)
  return () => { window.removeEventListener('storage', notify); window.removeEventListener(THEME_STORAGE_KEY, notify) }
}
function read(): ThemePreference {
  try { const value = localStorage.getItem(THEME_STORAGE_KEY); return value === 'light' || value === 'dark' ? value : 'system' } catch { return 'system' }
}

export function ThemeSwitch() {
  const current = useSyncExternalStore(subscribe, read, () => 'system' as const)
  const choose = (value: ThemePreference) => {
    // 浏览器禁用存储时无法记住选择，保持跟随系统。
    try { localStorage.setItem(THEME_STORAGE_KEY, value) } catch { return }
    window.dispatchEvent(new Event(THEME_STORAGE_KEY))
  }
  return <div role="group" aria-label="外观" className="grid grid-cols-3 gap-1 rounded-xl bg-foreground/5 p-1">
    {options.map(({ value, label, icon: Icon }) => <button key={value} type="button" title={label} aria-label={label} aria-pressed={current === value} onClick={() => choose(value)} className={`grid h-8 place-items-center rounded-lg transition-colors pointer-coarse:h-11 ${current === value ? 'bg-card text-primary shadow-sm' : 'text-muted-foreground hover:text-foreground'}`}><Icon size={15} aria-hidden/></button>)}
  </div>
}
