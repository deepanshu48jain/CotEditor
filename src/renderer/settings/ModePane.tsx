import { useEffect, useState } from 'react'
import { Invoke } from '@shared/ipc/channels'
import type {
  CompletionWordType,
  FontType,
  ModeOptions,
  Modes,
} from '@shared/settings/types'
import { DEFAULT_MODE_OPTIONS } from '@shared/settings/defaults'
import { setSetting, useSettingsStore } from '@renderer/app/stores/settingsStore'
import { cotInvoke } from '@renderer/app/useWindowState'
import styles from './ModePane.module.css'

/**
 * The Mode settings pane (Swift: ModeSettingsView): per-file-kind editor
 * behavior — the General (prose) and Code base modes plus optional per-syntax
 * override sets that layer on their kind's base.
 */

type Target = { kind: 'general' } | { kind: 'code' } | { kind: 'syntax'; name: string }

const FLAG_LABELS: Array<[keyof ModeOptions & string, string]> = [
  ['smartInsertDelete', 'Smart insert and delete'],
  ['automaticQuoteSubstitution', 'Smart quotes'],
  ['automaticDashSubstitution', 'Smart dashes'],
  ['automaticTextReplacement', 'Text replacement'],
  ['automaticPeriodSubstitution', 'Add period with double space'],
  ['automaticSymbolBalancing', 'Automatically insert closing brackets and quotes'],
  ['automaticCompletion', 'Suggest completions while typing'],
]

const WORD_TYPES: Array<[CompletionWordType, string]> = [
  ['standard', 'Standard words'],
  ['document', 'Words in document'],
  ['syntax', 'Words defined in syntax'],
]

export function ModePane() {
  const modes = useSettingsStore((s) => s.settings.modes)
  const [target, setTarget] = useState<Target>({ kind: 'general' })
  const [syntaxNames, setSyntaxNames] = useState<string[]>([])

  useEffect(() => {
    void cotInvoke(Invoke.syntaxList).then((list) => setSyntaxNames(list as string[]))
  }, [])

  const overrideNames = Object.keys(modes.syntaxes ?? {}).sort((a, b) => a.localeCompare(b))

  /** effective options of the current target (base ⊕ override for syntax targets) */
  const effective: ModeOptions =
    target.kind === 'syntax'
      ? { ...modes.code, ...(modes.syntaxes?.[target.name] ?? {}) }
      : modes[target.kind]

  const apply = (patch: Partial<ModeOptions>) => {
    let next: Modes
    if (target.kind === 'syntax') {
      next = {
        ...modes,
        syntaxes: {
          ...(modes.syntaxes ?? {}),
          [target.name]: { ...(modes.syntaxes?.[target.name] ?? {}), ...patch },
        },
      }
    } else {
      next = { ...modes, [target.kind]: { ...modes[target.kind], ...patch } }
    }
    setSetting('modes', next)
  }

  const addOverride = (name: string) => {
    if (!name || (modes.syntaxes && name in modes.syntaxes)) return
    setSetting('modes', { ...modes, syntaxes: { ...(modes.syntaxes ?? {}), [name]: {} } })
    setTarget({ kind: 'syntax', name })
  }

  const removeOverride = (name: string) => {
    const syntaxes = { ...(modes.syntaxes ?? {}) }
    delete syntaxes[name]
    setSetting('modes', { ...modes, syntaxes })
    setTarget({ kind: 'code' })
  }

  const restoreDefaults = () => {
    if (target.kind === 'syntax') {
      setSetting('modes', {
        ...modes,
        syntaxes: { ...(modes.syntaxes ?? {}), [target.name]: {} },
      })
    } else {
      setSetting('modes', { ...modes, [target.kind]: DEFAULT_MODE_OPTIONS[target.kind] })
    }
  }

  const targetKey = target.kind === 'syntax' ? `syntax:${target.name}` : target.kind

  return (
    <div className={styles.pane}>
      <div className={styles.listColumn}>
        <ul className={styles.list} role="listbox" aria-label="Modes">
          <ModeRow
            label="General"
            selected={targetKey === 'general'}
            onSelect={() => setTarget({ kind: 'general' })}
          />
          <ModeRow
            label="Code"
            selected={targetKey === 'code'}
            onSelect={() => setTarget({ kind: 'code' })}
          />
          {overrideNames.map((name) => (
            <ModeRow
              key={name}
              label={name}
              indent
              selected={targetKey === `syntax:${name}`}
              onSelect={() => setTarget({ kind: 'syntax', name })}
            />
          ))}
        </ul>
        <div className={styles.listActions}>
          <select
            aria-label="Add syntax mode"
            value=""
            onChange={(e) => addOverride(e.target.value)}
          >
            <option value="">Add syntax…</option>
            {syntaxNames
              .filter((name) => !overrideNames.includes(name))
              .map((name) => (
                <option key={name} value={name}>
                  {name}
                </option>
              ))}
          </select>
          <button
            type="button"
            aria-label="Remove syntax mode"
            disabled={target.kind !== 'syntax'}
            onClick={() => {
              if (target.kind === 'syntax') removeOverride(target.name)
            }}
          >
            −
          </button>
        </div>
      </div>

      <div className={styles.detail}>
        <label className={styles.fieldRow}>
          <span>Font</span>
          <select
            value={effective.fontType}
            onChange={(e) => apply({ fontType: e.target.value as FontType })}
          >
            <option value="standard">Standard</option>
            <option value="monospaced">Monospaced</option>
          </select>
        </label>
        <label className={styles.fieldRow}>
          <span>Indentation</span>
          <select
            value={effective.indentStyle ?? 'inherit'}
            onChange={(e) => apply({ indentStyle: e.target.value as ModeOptions['indentStyle'] })}
          >
            <option value="inherit">Use default</option>
            <option value="space">Spaces</option>
            <option value="tab">Tabs</option>
          </select>
        </label>
        <label className={styles.fieldRow}>
          <span>Indent width</span>
          <select
            value={String(effective.indentWidth ?? 0)}
            onChange={(e) => apply({ indentWidth: Number(e.target.value) })}
          >
            <option value="0">Use default</option>
            <option value="2">2</option>
            <option value="3">3</option>
            <option value="4">4</option>
            <option value="8">8</option>
          </select>
        </label>
        {FLAG_LABELS.map(([key, label]) => (
          <label key={key} className={styles.checkRow}>
            <input
              type="checkbox"
              checked={Boolean(effective[key])}
              onChange={(e) => apply({ [key]: e.target.checked } as Partial<ModeOptions>)}
            />
            <span>{label}</span>
          </label>
        ))}
        <fieldset className={styles.group}>
          <legend>Completion list includes</legend>
          {WORD_TYPES.map(([type, label]) => (
            <label key={type} className={styles.checkRow}>
              <input
                type="checkbox"
                checked={effective.completionWordTypes.includes(type)}
                onChange={(e) => {
                  const set = new Set(effective.completionWordTypes)
                  if (e.target.checked) set.add(type)
                  else set.delete(type)
                  apply({ completionWordTypes: WORD_TYPES.map(([t]) => t).filter((t) => set.has(t)) })
                }}
              />
              <span>{label}</span>
            </label>
          ))}
        </fieldset>
        <div>
          <button type="button" onClick={restoreDefaults}>
            {target.kind === 'syntax' ? 'Clear Overrides' : 'Restore Defaults'}
          </button>
        </div>
      </div>
    </div>
  )
}

function ModeRow({
  label,
  selected,
  indent = false,
  onSelect,
}: {
  label: string
  selected: boolean
  indent?: boolean
  onSelect: () => void
}) {
  return (
    <li>
      <button
        type="button"
        role="option"
        aria-selected={selected}
        className={selected ? `${styles.listRow} ${styles.listRowSelected}` : styles.listRow}
        style={indent ? { paddingLeft: 20 } : undefined}
        onClick={onSelect}
      >
        {label}
      </button>
    </li>
  )
}
