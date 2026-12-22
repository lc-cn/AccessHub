export const THEME_STORAGE_KEY = 'accesshub-theme'
export type ThemePreference = 'system' | 'light' | 'dark'

/** 在首次绘制前执行，避免深色用户看到一闪而过的浅色页面。 */
export const themeScript = `(function(){var m=matchMedia('(prefers-color-scheme: dark)');function a(){var p;try{p=localStorage.getItem('${THEME_STORAGE_KEY}')}catch(e){}document.documentElement.classList.toggle('dark',p==='dark'||(p!=='light'&&m.matches))}a();m.addEventListener('change',a);addEventListener('storage',a);addEventListener('${THEME_STORAGE_KEY}',a)})()`
