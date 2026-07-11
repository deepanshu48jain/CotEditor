import { create } from 'zustand'
import type { Syntax } from '@shared/syntax/model'
import { parseTheme, themeToCssVars } from '@shared/theme/model'
import { resolveThemeName } from '@shared/theme/resolve'
import { Invoke, Push, type WindowState } from '@shared/ipc/channels'
import { DEFAULT_SETTINGS } from '@shared/settings/defaults'
import { cotInvoke } from '@renderer/app/useWindowState'
import { getSetting, setSetting, useSettingsStore } from '@renderer/app/stores/settingsStore'
import { useDocStore } from '@renderer/app/stores/docStore'
import { applyThemeVars, syntaxHighlightCss } from '@renderer/theme/applyTheme'

/**
 * Renderer-side catalog + live theming for the syntax/theme engine.
 *
 * `init()` loads the bundled syntax and theme name lists once, applies the
 * active theme's CSS variables to the document, and injects the `cm-cot-*`
 * stylesheet once. The Syntax/Theme menus read `syntaxNames`/`themeNames`/
 * `activeTheme` and drive `setActiveTheme`/`setDocumentSyntax`; the editor hook
 * (`useSyntaxHighlighting`) uses `getSyntax`/`resolveSyntaxForDocument`.
 *
 * `setDocumentSyntax` and `setLists` are retained from the menu-only stub so the
 * navigation/inspector UI keeps compiling unchanged.
 */

const SYNTAX_STYLE_ID = 'cot-syntax-css'

/** per-name syntax promises (dedupes concurrent lookups, caches results) */
const syntaxCache = new Map<string, Promise<Syntax | null>>()
const resolvedSyntaxCache = new Map<string, Syntax | null>()

/** Return a syntax already resolved for this renderer, without starting I/O. */
export function peekSyntax(name: string): Syntax | null | undefined {
  return resolvedSyntaxCache.get(name)
}

let initialized = false

/** the window's effective appearance, mirrored from main's state pushes */
let usesDarkAppearance = false

/** re-resolve and apply the theme for the current appearance (bound in init) */
let reapplyTheme: () => void = () => {}

export interface SyntaxThemeStore {
  /** all installed syntax names ('None' is represented separately in the menu) */
  syntaxNames: string[]
  /** all installed theme names */
  themeNames: string[]
  /** the active theme name (mirrors settings.theme) */
  activeTheme: string
  /** the name lists have been loaded */
  ready: boolean
  /** load lists once, apply the active theme, inject the highlight stylesheet */
  init(): void
  /** switch the app-wide theme, persist it, and re-apply its CSS variables */
  setActiveTheme(name: string): void
  /** fetch (and cache) the normalized Syntax for a name, or null if missing */
  getSyntax(name: string): Promise<Syntax | null>
  /** resolve the syntax name for a document from its filename and first line */
  resolveSyntaxForDocument(filename: string | null, firstLine: string): Promise<string | null>
  /** assign a syntax to a document; `null` clears it ("None") */
  setDocumentSyntax(docId: string, name: string | null): void
  /** publish discovered name lists (additive; `init` also fills these) */
  setLists(syntaxNames: string[], themeNames: string[]): void
  /** re-fetch the libraries after a user-data change and re-apply the theme */
  refresh(): Promise<void>
}

function injectSyntaxCss(): void {
  if (document.getElementById(SYNTAX_STYLE_ID)) return
  const style = document.createElement('style')
  style.id = SYNTAX_STYLE_ID
  style.textContent = syntaxHighlightCss()
  document.head.appendChild(style)
}

async function applyTheme(name: string): Promise<void> {
  const raw = (await cotInvoke(Invoke.themeGet, { name })) as string | null
  if (raw === null) return
  try {
    applyThemeVars(themeToCssVars(parseTheme(name, raw)))
  } catch (error) {
    console.error(`[theme] failed to apply "${name}":`, error)
  }
}

export const useSyntaxThemeStore = create<SyntaxThemeStore>((set, get) => ({
  syntaxNames: [],
  themeNames: [],
  activeTheme: getSetting('theme'),
  ready: false,

  init: () => {
    if (initialized) return
    initialized = true

    injectSyntaxCss()

    // apply the resolved theme for the current appearance (Swift:
    // ThemeManager.userDefaultSettingName(inDarkMode:)); until the installed
    // list arrives, the raw setting applies as-is
    const reapply = (): void => {
      const setting = getSetting('theme')
      const installed = get().themeNames
      const resolved =
        installed.length === 0
          ? setting
          : resolveThemeName(
              setting,
              usesDarkAppearance,
              getSetting('pinsThemeAppearance'),
              installed,
              DEFAULT_SETTINGS.theme,
            )
      if (resolved !== get().activeTheme) set({ activeTheme: resolved })
      void applyTheme(resolved)
    }
    reapplyTheme = reapply

    void Promise.all([
      cotInvoke(Invoke.syntaxList) as Promise<string[]>,
      cotInvoke(Invoke.themeList) as Promise<string[]>,
    ]).then(([syntaxNames, themeNames]) => {
      set({ syntaxNames, themeNames, ready: true })
      reapply()
    })

    set({ activeTheme: getSetting('theme') })
    reapply()

    // the appearance flips with the OS (or a window override): swap to the
    // paired theme variant, like upstream document windows do
    void cotInvoke(Invoke.winGetState).then((initial) => {
      const dark = (initial as WindowState | null)?.effectiveDark ?? false
      if (dark !== usesDarkAppearance) {
        usesDarkAppearance = dark
        reapply()
      }
    })

    // settings may finish loading after init(); mirror externally-changed
    // theme choices and the pin toggle
    useSettingsStore.subscribe((state, previous) => {
      if (
        state.settings.theme !== previous.settings.theme ||
        state.settings.pinsThemeAppearance !== previous.settings.pinsThemeAppearance
      ) {
        reapply()
      }
    })

    const bridge = (
      window as unknown as { cot?: { on: (ch: string, cb: (p: unknown) => void) => () => void } }
    ).cot
    bridge?.on(Push.winStateChanged, (payload) => {
      const dark = (payload as WindowState).effectiveDark
      if (dark !== usesDarkAppearance) {
        usesDarkAppearance = dark
        reapply()
      }
    })
    // user-library edits from any window (settings editors) re-sync this one
    bridge?.on(Push.syntaxesChanged, () => void get().refresh())
    bridge?.on(Push.themesChanged, () => void get().refresh())
  },

  setActiveTheme: (name) => {
    // persist the pick; the settings subscription resolves the appearance
    // variant and applies it (picking "Anura" in a dark window shows
    // "Anura (Dark)", exactly like upstream)
    if (name === getSetting('theme')) return
    setSetting('theme', name)
  },

  getSyntax: (name) => {
    const cached = syntaxCache.get(name)
    if (cached) return cached
    const promise = (cotInvoke(Invoke.syntaxGet, { name }) as Promise<Syntax | null>)
      .catch(() => null)
      .then((syntax) => {
        resolvedSyntaxCache.set(name, syntax)
        return syntax
      })
    syntaxCache.set(name, promise)
    return promise
  },

  resolveSyntaxForDocument: (filename, firstLine) =>
    (
      cotInvoke(Invoke.syntaxResolve, { filename, firstLine }) as Promise<string | null>
    ).catch(() => null),

  setDocumentSyntax: (docId, name) => {
    const store = useDocStore.getState()
    const meta = store.metas[docId]
    if (!meta) return
    store.updateMeta({ ...meta, syntaxName: name })
  },

  setLists: (syntaxNames, themeNames) => set({ syntaxNames, themeNames }),

  refresh: async () => {
    const previouslyResolved = [...syntaxCache.keys()]
    syntaxCache.clear()
    resolvedSyntaxCache.clear()
    const [syntaxNames, themeNames] = await Promise.all([
      cotInvoke(Invoke.syntaxList) as Promise<string[]>,
      cotInvoke(Invoke.themeList) as Promise<string[]>,
    ])
    set({ syntaxNames, themeNames })
    reapplyTheme() // the installed list changed; the resolved variant may too
    // re-warm syntaxes that were resolved before the clear, so synchronous
    // consumers (peekSyntax → Format-menu font state) stay correct for open
    // documents instead of falling back to the 'general' profile indefinitely
    for (const name of previouslyResolved) {
      if (syntaxNames.includes(name)) void get().getSyntax(name)
    }
  },
}))
