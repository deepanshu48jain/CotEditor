import { useEffect, useState } from 'react'
import { Invoke, Push, type WindowState } from '@shared/ipc/channels'

interface CotBridge {
  invoke(channel: string, payload?: unknown): Promise<unknown>
  on(channel: string, callback: (payload: unknown) => void): () => void
}

function bridge(): CotBridge {
  return (window as unknown as { cot: CotBridge }).cot
}

/** Convenience wrapper over the preload bridge for fire-and-forget window commands. */
export function cotInvoke(channel: string, payload?: unknown): Promise<unknown> {
  return bridge().invoke(channel, payload)
}

/** System beep (Swift: NSSound.beep). */
export function beep(): void {
  void cotInvoke(Invoke.appBeep)
}

const defaultState: WindowState = {
  maximized: false,
  focused: true,
  fullscreen: false,
  effectiveDark: false,
  appearance: 'system',
  alwaysOnTop: false,
  opacity: 1,
}

/**
 * Live window state pushed from the main process. Also mirrors the state onto
 * <html>: .window-maximized, .window-blurred, and data-appearance='light'|'dark'.
 */
export function useWindowState(): WindowState {
  const [state, setState] = useState<WindowState>(defaultState)

  useEffect(() => {
    let cancelled = false
    void cotInvoke(Invoke.winGetState).then((initial) => {
      if (!cancelled && initial) setState(initial as WindowState)
    })
    const unsubscribe = bridge().on(Push.winStateChanged, (payload) => {
      setState(payload as WindowState)
    })
    return () => {
      cancelled = true
      unsubscribe()
    }
  }, [])

  useEffect(() => {
    const root = document.documentElement
    root.classList.toggle('window-maximized', state.maximized)
    root.classList.toggle('window-blurred', !state.focused)
    root.setAttribute('data-appearance', state.effectiveDark ? 'dark' : 'light')
  }, [state.maximized, state.focused, state.effectiveDark])

  return state
}
