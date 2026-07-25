import { useCallback, useEffect, useRef, useState } from 'react'
import { Invoke, Push } from '@shared/ipc/channels'
import type {
  SyntaxFilesPayload,
  SyntaxListItem,
  UserDataCreateResult,
  UserDataWriteResult,
} from '@shared/ipc/channels'
import { compileICURegex } from '@shared/syntax/regexTranslate'
import { orderSyntaxNames } from '@shared/syntax/syntaxMenu'
import { setSetting, useSettingsStore } from '@renderer/app/stores/settingsStore'
import { cotInvoke } from '@renderer/app/useWindowState'
import styles from './SyntaxEditorPane.module.css'

/**
 * The syntax list + definition editor (Swift: SyntaxListView / SyntaxEditView).
 * The list lives inline in the Format settings pane; the definition editor
 * opens over it as a sheet, matching upstream's Format pane.
 *
 * Bundled syntaxes are read-only ground truth: the first edit writes a user
 * copy ("customized"); Restore deletes it. The editor works on the raw package
 * JSON documents, patching only the parts it edits so unknown fields survive
 * the round-trip. Regex rules validate live via the ICU->JS translator.
 */

const TERM_TYPES = [
  'keywords',
  'commands',
  'types',
  'attributes',
  'variables',
  'values',
  'numbers',
  'strings',
  'characters',
  'comments',
] as const

type TermType = (typeof TERM_TYPES)[number]

interface RuleRow {
  begin: string
  end: string
  regularExpression: boolean
  ignoreCase: boolean
}

interface OutlineRow {
  pattern: string
  template: string
  ignoreCase: boolean
}

/** the editor's working model, lifted out of the raw JSON documents */
interface Working {
  kind: 'general' | 'code'
  extensions: string
  filenames: string
  interpreters: string
  highlights: Record<TermType, RuleRow[]>
  outlines: OutlineRow[]
  completions: string
  inlineComment: string
  blockCommentBegin: string
  blockCommentEnd: string
  /** untouched raw documents, to preserve fields the editor does not surface */
  rawInfo: Record<string, unknown>
  rawEdit: Record<string, unknown>
}

function asRecord(value: unknown): Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {}
}

function parseWorking(files: SyntaxFilesPayload): Working {
  const rawInfo = asRecord(safeParse(files.info))
  const rawEdit = asRecord(safeParse(files.edit))
  const fileMap = asRecord(rawInfo.fileMap)
  const rawHighlights = asRecord(safeParse(files.highlights))
  const rawOutlines = safeParse(files.outlines)
  const rawCompletion = safeParse(files.completion)
  const comment = asRecord(rawEdit.comment)
  const inlines = Array.isArray(comment.inlines) ? comment.inlines : []
  const blocks = Array.isArray(comment.blocks) ? comment.blocks : []

  const highlights = {} as Record<TermType, RuleRow[]>
  for (const type of TERM_TYPES) {
    const rules = Array.isArray(rawHighlights[type]) ? (rawHighlights[type] as unknown[]) : []
    highlights[type] = rules.map((rule) => {
      const record = asRecord(rule)
      return {
        begin: typeof record.begin === 'string' ? record.begin : '',
        end: typeof record.end === 'string' ? record.end : '',
        regularExpression: record.regularExpression === true,
        ignoreCase: record.ignoreCase === true,
      }
    })
  }

  return {
    kind: rawInfo.kind === 'code' ? 'code' : 'general',
    extensions: stringList(fileMap.extensions),
    filenames: stringList(fileMap.filenames),
    interpreters: stringList(fileMap.interpreters),
    highlights,
    outlines: (Array.isArray(rawOutlines) ? rawOutlines : []).map((rule) => {
      const record = asRecord(rule)
      return {
        pattern: typeof record.pattern === 'string' ? record.pattern : '',
        template: typeof record.template === 'string' ? record.template : '',
        ignoreCase: record.ignoreCase === true,
      }
    }),
    completions: (Array.isArray(rawCompletion) ? rawCompletion : [])
      .map((item) => (typeof item === 'string' ? item : asRecord(item).text))
      .filter((word): word is string => typeof word === 'string')
      .join('\n'),
    inlineComment: typeof asRecord(inlines[0]).begin === 'string' ? (asRecord(inlines[0]).begin as string) : '',
    blockCommentBegin: typeof asRecord(blocks[0]).begin === 'string' ? (asRecord(blocks[0]).begin as string) : '',
    blockCommentEnd: typeof asRecord(blocks[0]).end === 'string' ? (asRecord(blocks[0]).end as string) : '',
    rawInfo,
    rawEdit,
  }
}

function safeParse(text: string | undefined): unknown {
  if (text === undefined) return undefined
  try {
    return JSON.parse(text)
  } catch {
    return undefined
  }
}

function stringList(value: unknown): string {
  return Array.isArray(value) ? value.filter((v): v is string => typeof v === 'string').join(', ') : ''
}

function listFrom(text: string): string[] {
  return text
    .split(',')
    .map((part) => part.trim().replace(/^\./, ''))
    .filter((part) => part.length > 0)
}

/** serialize the working model back into raw package documents */
function serializeWorking(working: Working): SyntaxFilesPayload {
  const fileMap: Record<string, string[]> = {}
  const extensions = listFrom(working.extensions)
  const filenames = listFrom(working.filenames)
  const interpreters = listFrom(working.interpreters)
  if (extensions.length > 0) fileMap.extensions = extensions
  if (filenames.length > 0) fileMap.filenames = filenames
  if (interpreters.length > 0) fileMap.interpreters = interpreters

  const info = { ...working.rawInfo, kind: working.kind, fileMap }

  const highlights: Record<string, unknown[]> = {}
  for (const type of TERM_TYPES) {
    const rules = working.highlights[type]
      .filter((rule) => rule.begin.length > 0)
      .map((rule) => ({
        begin: rule.begin,
        ...(rule.end.length > 0 ? { end: rule.end } : {}),
        ...(rule.regularExpression ? { regularExpression: true } : {}),
        ...(rule.ignoreCase ? { ignoreCase: true } : {}),
      }))
    if (rules.length > 0) highlights[type] = rules
  }

  const outlines = working.outlines
    .filter((rule) => rule.pattern.length > 0)
    .map((rule) => ({
      pattern: rule.pattern,
      template: rule.template,
      ...(rule.ignoreCase ? { ignoreCase: true } : {}),
    }))

  const completions = working.completions
    .split('\n')
    .map((word) => word.trim())
    .filter((word) => word.length > 0)

  const comment: Record<string, unknown> = {}
  if (working.inlineComment.length > 0) comment.inlines = [{ begin: working.inlineComment }]
  if (working.blockCommentBegin.length > 0 && working.blockCommentEnd.length > 0) {
    comment.blocks = [{ begin: working.blockCommentBegin, end: working.blockCommentEnd }]
  }
  const edit = { ...working.rawEdit, comment }

  return {
    info: JSON.stringify(info, null, 2),
    edit: JSON.stringify(edit, null, 2),
    completion: completions.length > 0 ? JSON.stringify(completions, null, 2) : undefined,
    highlights: Object.keys(highlights).length > 0 ? JSON.stringify(highlights, null, 2) : undefined,
    outlines: outlines.length > 0 ? JSON.stringify(outlines, null, 2) : undefined,
  }
}

/** validation message for a regex rule, or null when it compiles */
function regexIssue(pattern: string): string | null {
  try {
    compileICURegex(pattern)
    return null
  } catch (error) {
    return error instanceof Error ? error.message : String(error)
  }
}

/**
 * Count of invalid regular expressions across the loaded definition — every
 * regex-bearing highlight rule (begin/end) plus all outline patterns. Mirrors
 * upstream's per-open-definition validation; only the selected syntax is loaded,
 * so the badge is inherently selected-syntax-only.
 */
function definitionIssueCount(working: Working): number {
  let count = 0
  for (const type of TERM_TYPES) {
    for (const rule of working.highlights[type]) {
      if (!rule.regularExpression) continue
      if (rule.begin && regexIssue(rule.begin)) count++
      if (rule.end && regexIssue(rule.end)) count++
    }
  }
  for (const rule of working.outlines) {
    if (rule.pattern && regexIssue(rule.pattern)) count++
  }
  return count
}

type EditorTab = 'highlighting' | 'outline' | 'completion' | 'fileMapping' | 'comments'

export function SyntaxEditorPane() {
  const [items, setItems] = useState<SyntaxListItem[]>([])
  const [selected, setSelected] = useState<string | null>(null)
  const [working, setWorking] = useState<Working | null>(null)
  const [tab, setTab] = useState<EditorTab>('highlighting')
  const [termType, setTermType] = useState<TermType>('keywords')
  const [error, setError] = useState<string | null>(null)
  const [renaming, setRenaming] = useState(false)
  /** the definition editor sheet (Swift: SyntaxEditView presented over the list) */
  const [editing, setEditing] = useState(false)
  const hiddenSyntaxes = useSettingsStore((s) => s.settings.hiddenSyntaxes)
  const syntaxOrder = useSettingsStore((s) => s.settings.syntaxOrder)
  const saveTimer = useRef<number | null>(null)

  const refreshList = useCallback(async () => {
    const list = (await cotInvoke(Invoke.syntaxListDetailed)) as SyntaxListItem[]
    setItems(list)
    setSelected((current) =>
      current && list.some((item) => item.name === current) ? current : (list[0]?.name ?? null),
    )
  }, [])

  useEffect(() => {
    void refreshList()
    const bridge = (
      window as unknown as { cot: { on: (ch: string, cb: (p: unknown) => void) => () => void } }
    ).cot
    return bridge.on(Push.syntaxesChanged, () => void refreshList())
  }, [refreshList])

  useEffect(() => {
    if (selected === null) {
      setWorking(null)
      return
    }
    let canceled = false
    void cotInvoke(Invoke.syntaxGetFiles, { name: selected }).then((files) => {
      if (!canceled) setWorking(files ? parseWorking(files as SyntaxFilesPayload) : null)
    })
    return () => {
      canceled = true
    }
  }, [selected])

  const scheduleSave = useCallback(
    (next: Working) => {
      if (selected === null) return
      setWorking(next)
      if (saveTimer.current !== null) window.clearTimeout(saveTimer.current)
      saveTimer.current = window.setTimeout(() => {
        void (
          cotInvoke(Invoke.syntaxSave, {
            name: selected,
            files: serializeWorking(next),
          }) as Promise<UserDataWriteResult>
        ).then((result) => setError(result.ok ? null : result.error))
      }, 400)
    },
    [selected],
  )

  const item = items.find((entry) => entry.name === selected)

  // invalid-regex count for the loaded (selected) definition; drives the ⚠ badge
  const issueCount = working ? definitionIssueCount(working) : 0

  // display the list in the same custom order the Syntax menu uses
  const orderedNames = orderSyntaxNames(
    items.map((entry) => entry.name),
    syntaxOrder,
  )
  const orderedItems = orderedNames
    .map((name) => items.find((entry) => entry.name === name))
    .filter((entry): entry is SyntaxListItem => entry !== undefined)
  const selectedIndex = selected === null ? -1 : orderedNames.indexOf(selected)

  /** move the selected syntax up/down, materializing the full order on first move */
  const moveSelected = (delta: number) => {
    if (selectedIndex < 0) return
    const target = selectedIndex + delta
    if (target < 0 || target >= orderedNames.length) return
    const next = [...orderedNames]
    ;[next[selectedIndex], next[target]] = [next[target]!, next[selectedIndex]!]
    setSetting('syntaxOrder', next)
  }

  const run = async (promise: Promise<unknown>) => {
    const result = (await promise) as UserDataWriteResult | UserDataCreateResult
    if (!result.ok && result.error !== 'canceled') setError(result.error)
    else setError(null)
    return result
  }

  const toggleHidden = (name: string) => {
    const hidden = hiddenSyntaxes.includes(name)
      ? hiddenSyntaxes.filter((entry) => entry !== name)
      : [...hiddenSyntaxes, name]
    setSetting('hiddenSyntaxes', hidden)
  }

  return (
    <div className={styles.editor}>
      <div className={`${styles.listColumn} ${styles.listColumnWide}`}>
        <ul className={styles.list} role="listbox" aria-label="Syntaxes">
          {orderedItems.map((entry) => (
            <li key={entry.name}>
              <button
                type="button"
                role="option"
                aria-selected={entry.name === selected}
                className={
                  entry.name === selected ? `${styles.listRow} ${styles.listRowSelected}` : styles.listRow
                }
                onClick={() => {
                  setSelected(entry.name)
                  setRenaming(false)
                }}
                onDoubleClick={() => {
                  setSelected(entry.name)
                  setRenaming(false)
                  setEditing(true)
                }}
              >
                <span
                  className={
                    hiddenSyntaxes.includes(entry.name)
                      ? `${styles.listName} ${styles.listNameHidden}`
                      : styles.listName
                  }
                >
                  {entry.name}
                </span>
                {entry.origin !== 'bundled' ? (
                  <span className={styles.badge}>
                    {entry.origin === 'customized' ? 'customized' : 'custom'}
                  </span>
                ) : null}
                {entry.name === selected && issueCount > 0 ? (
                  <span
                    className={styles.issueBadge}
                    title={`${issueCount} invalid regular expression${issueCount === 1 ? '' : 's'}`}
                  >
                    ⚠ {issueCount}
                  </span>
                ) : null}
              </button>
            </li>
          ))}
        </ul>
        {renaming && item ? (
          <div className={styles.renameRow}>
            <RenameField
              name={item.name}
              onDone={(newName) => {
                setRenaming(false)
                if (newName !== null && newName !== item.name) {
                  void run(cotInvoke(Invoke.syntaxRename, { name: item.name, newName })).then(
                    (result) => {
                      if (result.ok) setSelected(newName)
                    },
                  )
                }
              }}
            />
          </div>
        ) : null}
        <div className={styles.listActions}>
          <button
            type="button"
            title="New syntax"
            aria-label="New Syntax"
            onClick={() => {
              void run(cotInvoke(Invoke.syntaxCreate)).then((result) => {
                if (result.ok && 'name' in result) setSelected(result.name)
              })
            }}
          >
            +
          </button>
          <button
            type="button"
            title="Duplicate"
            aria-label="Duplicate Syntax"
            disabled={selected === null}
            onClick={() => {
              void run(cotInvoke(Invoke.syntaxDuplicate, { name: selected })).then((result) => {
                if (result.ok && 'name' in result) setSelected(result.name)
              })
            }}
          >
            ⧉
          </button>
          <button
            type="button"
            title={item?.origin === 'customized' ? 'Restore defaults' : 'Delete'}
            aria-label={item?.origin === 'customized' ? 'Restore Defaults' : 'Delete Syntax'}
            disabled={!item || item.origin === 'bundled'}
            onClick={() => void run(cotInvoke(Invoke.syntaxDelete, { name: selected }))}
          >
            −
          </button>
          <button
            type="button"
            title="Rename"
            aria-label="Rename Syntax"
            disabled={!item || item.origin !== 'user'}
            onClick={() => setRenaming(true)}
          >
            ✎
          </button>
          <button
            type="button"
            title={item && hiddenSyntaxes.includes(item.name) ? 'Show in menu' : 'Hide from menu'}
            aria-label="Toggle Syntax Visibility"
            disabled={!item}
            onClick={() => item && toggleHidden(item.name)}
          >
            {item && hiddenSyntaxes.includes(item.name) ? '◌' : '👁'}
          </button>
          <button
            type="button"
            title="Move up in menu"
            aria-label="Move Syntax Up"
            disabled={selectedIndex <= 0}
            onClick={() => moveSelected(-1)}
          >
            ↑
          </button>
          <button
            type="button"
            title="Move down in menu"
            aria-label="Move Syntax Down"
            disabled={selectedIndex < 0 || selectedIndex >= orderedNames.length - 1}
            onClick={() => moveSelected(1)}
          >
            ↓
          </button>
          <span className={styles.actionSpacer} />
          <button
            type="button"
            title="Edit the syntax definition"
            aria-label="Edit Syntax"
            disabled={selected === null}
            onClick={() => setEditing(true)}
          >
            Edit…
          </button>
          <button type="button" onClick={() => void run(cotInvoke(Invoke.syntaxImportDialog))}>
            Import…
          </button>
          <button
            type="button"
            disabled={selected === null}
            onClick={() => void run(cotInvoke(Invoke.syntaxExportDialog, { name: selected }))}
          >
            Export…
          </button>
        </div>
      </div>

      {error && !editing ? <p className={styles.error}>{error}</p> : null}

      {editing ? (
        <div
          className={styles.sheetBackdrop}
          onPointerDown={(event) => {
            if (event.target === event.currentTarget) setEditing(false)
          }}
        >
          <div
            className={styles.sheet}
            role="dialog"
            aria-modal
            aria-label={item ? `Edit ${item.name}` : 'Edit Syntax'}
            onKeyDown={(event) => {
              if (event.key === 'Escape') {
                event.stopPropagation()
                setEditing(false)
              }
            }}
          >
            <div className={styles.sheetHeader}>
              <strong className={styles.sheetTitle}>{item?.name ?? 'Syntax'}</strong>
              <button type="button" className={styles.doneButton} onClick={() => setEditing(false)}>
                Done
              </button>
            </div>
            <div className={styles.detailColumn}>
              {working && item ? (
          <>
            <div className={styles.detailHeader}>
              <label className={styles.kindField}>
                Kind
                <select
                  value={working.kind}
                  onChange={(e) =>
                    scheduleSave({ ...working, kind: e.target.value as 'general' | 'code' })
                  }
                >
                  <option value="general">General</option>
                  <option value="code">Code</option>
                </select>
              </label>
              {item.origin === 'bundled' ? (
                <span className={styles.hint}>Editing creates a customized copy.</span>
              ) : null}
            </div>
            <div className={styles.tabBar} role="tablist">
              {(
                [
                  ['highlighting', 'Highlighting'],
                  ['outline', 'Outline'],
                  ['completion', 'Completion'],
                  ['fileMapping', 'File Mapping'],
                  ['comments', 'Comments'],
                ] as Array<[EditorTab, string]>
              ).map(([id, label]) => (
                <button
                  key={id}
                  type="button"
                  role="tab"
                  aria-selected={tab === id}
                  className={tab === id ? `${styles.tab} ${styles.tabActive}` : styles.tab}
                  onClick={() => setTab(id)}
                >
                  {label}
                </button>
              ))}
            </div>

            {tab === 'highlighting' ? (
              <HighlightingTab
                working={working}
                termType={termType}
                onSelectTermType={setTermType}
                onChange={scheduleSave}
              />
            ) : tab === 'outline' ? (
              <OutlineTab working={working} onChange={scheduleSave} />
            ) : tab === 'completion' ? (
              <label className={styles.completionField}>
                <span>Completion words (one per line)</span>
                <textarea
                  rows={10}
                  value={working.completions}
                  onChange={(e) => scheduleSave({ ...working, completions: e.target.value })}
                />
              </label>
            ) : tab === 'fileMapping' ? (
              <div className={styles.mapFields}>
                <label>
                  <span>Extensions</span>
                  <input
                    placeholder="js, mjs, cjs"
                    value={working.extensions}
                    onChange={(e) => scheduleSave({ ...working, extensions: e.target.value })}
                  />
                </label>
                <label>
                  <span>Filenames</span>
                  <input
                    placeholder="Makefile, .gitignore"
                    value={working.filenames}
                    onChange={(e) => scheduleSave({ ...working, filenames: e.target.value })}
                  />
                </label>
                <label>
                  <span>Interpreters</span>
                  <input
                    placeholder="node, python3"
                    value={working.interpreters}
                    onChange={(e) => scheduleSave({ ...working, interpreters: e.target.value })}
                  />
                </label>
              </div>
            ) : (
              <div className={styles.mapFields}>
                <label>
                  <span>Inline comment</span>
                  <input
                    placeholder="//"
                    value={working.inlineComment}
                    onChange={(e) => scheduleSave({ ...working, inlineComment: e.target.value })}
                  />
                </label>
                <label>
                  <span>Block comment begin</span>
                  <input
                    placeholder="/*"
                    value={working.blockCommentBegin}
                    onChange={(e) => scheduleSave({ ...working, blockCommentBegin: e.target.value })}
                  />
                </label>
                <label>
                  <span>Block comment end</span>
                  <input
                    placeholder="*/"
                    value={working.blockCommentEnd}
                    onChange={(e) => scheduleSave({ ...working, blockCommentEnd: e.target.value })}
                  />
                </label>
              </div>
            )}
            {error ? <p className={styles.error}>{error}</p> : null}
                </>
              ) : (
                <p className={styles.hint}>Select a syntax to edit.</p>
              )}
            </div>
          </div>
        </div>
      ) : null}
    </div>
  )
}

function HighlightingTab({
  working,
  termType,
  onSelectTermType,
  onChange,
}: {
  working: Working
  termType: TermType
  onSelectTermType: (type: TermType) => void
  onChange: (next: Working) => void
}) {
  const rules = working.highlights[termType]

  const update = (index: number, patch: Partial<RuleRow>) => {
    const nextRules = rules.map((rule, i) => (i === index ? { ...rule, ...patch } : rule))
    onChange({ ...working, highlights: { ...working.highlights, [termType]: nextRules } })
  }

  return (
    <div className={styles.highlighting}>
      <div className={styles.termList} role="tablist" aria-label="Term Types">
        {TERM_TYPES.map((type) => (
          <button
            key={type}
            type="button"
            role="tab"
            aria-selected={type === termType}
            className={type === termType ? `${styles.termRow} ${styles.termRowActive}` : styles.termRow}
            onClick={() => onSelectTermType(type)}
          >
            <span className={styles.termName}>{type}</span>
            <span className={styles.termCount}>{working.highlights[type].length || ''}</span>
          </button>
        ))}
      </div>
      <div className={styles.ruleTableWrap}>
        <div className={styles.ruleTable} role="table" aria-label={`${termType} rules`}>
          <div className={styles.ruleHead} role="row">
            <span>RE</span>
            <span>IC</span>
            <span>Begin</span>
            <span>End</span>
          </div>
          {rules.map((rule, index) => {
            const issue = rule.regularExpression && rule.begin ? regexIssue(rule.begin) : null
            return (
              <div key={index} className={styles.ruleRow} role="row">
                <input
                  type="checkbox"
                  aria-label="Regular expression"
                  checked={rule.regularExpression}
                  onChange={(e) => update(index, { regularExpression: e.target.checked })}
                />
                <input
                  type="checkbox"
                  aria-label="Ignore case"
                  checked={rule.ignoreCase}
                  onChange={(e) => update(index, { ignoreCase: e.target.checked })}
                />
                <input
                  className={issue ? `${styles.ruleField} ${styles.ruleFieldInvalid}` : styles.ruleField}
                  title={issue ?? undefined}
                  value={rule.begin}
                  aria-label="Begin"
                  onChange={(e) => update(index, { begin: e.target.value })}
                />
                <input
                  className={styles.ruleField}
                  value={rule.end}
                  aria-label="End"
                  onChange={(e) => update(index, { end: e.target.value })}
                />
              </div>
            )
          })}
        </div>
        <div className={styles.ruleActions}>
          <button
            type="button"
            aria-label="Add Rule"
            onClick={() =>
              onChange({
                ...working,
                highlights: {
                  ...working.highlights,
                  [termType]: [
                    ...rules,
                    { begin: '', end: '', regularExpression: false, ignoreCase: false },
                  ],
                },
              })
            }
          >
            +
          </button>
          <button
            type="button"
            aria-label="Remove Last Rule"
            disabled={rules.length === 0}
            onClick={() =>
              onChange({
                ...working,
                highlights: { ...working.highlights, [termType]: rules.slice(0, -1) },
              })
            }
          >
            −
          </button>
        </div>
      </div>
    </div>
  )
}

function OutlineTab({ working, onChange }: { working: Working; onChange: (next: Working) => void }) {
  const update = (index: number, patch: Partial<OutlineRow>) => {
    const outlines = working.outlines.map((rule, i) => (i === index ? { ...rule, ...patch } : rule))
    onChange({ ...working, outlines })
  }

  return (
    <div className={styles.ruleTableWrap}>
      <div className={styles.ruleTable} role="table" aria-label="Outline rules">
        <div className={styles.outlineHead} role="row">
          <span>IC</span>
          <span>Pattern</span>
          <span>Template ($1…)</span>
        </div>
        {working.outlines.map((rule, index) => {
          const issue = rule.pattern ? regexIssue(rule.pattern) : null
          return (
            <div key={index} className={styles.outlineRow} role="row">
              <input
                type="checkbox"
                aria-label="Ignore case"
                checked={rule.ignoreCase}
                onChange={(e) => update(index, { ignoreCase: e.target.checked })}
              />
              <input
                className={issue ? `${styles.ruleField} ${styles.ruleFieldInvalid}` : styles.ruleField}
                title={issue ?? undefined}
                value={rule.pattern}
                aria-label="Pattern"
                onChange={(e) => update(index, { pattern: e.target.value })}
              />
              <input
                className={styles.ruleField}
                value={rule.template}
                aria-label="Template"
                onChange={(e) => update(index, { template: e.target.value })}
              />
            </div>
          )
        })}
      </div>
      <div className={styles.ruleActions}>
        <button
          type="button"
          aria-label="Add Outline Rule"
          onClick={() =>
            onChange({
              ...working,
              outlines: [...working.outlines, { pattern: '', template: '$1', ignoreCase: false }],
            })
          }
        >
          +
        </button>
        <button
          type="button"
          aria-label="Remove Last Outline Rule"
          disabled={working.outlines.length === 0}
          onClick={() => onChange({ ...working, outlines: working.outlines.slice(0, -1) })}
        >
          −
        </button>
      </div>
    </div>
  )
}

function RenameField({ name, onDone }: { name: string; onDone: (newName: string | null) => void }) {
  const [value, setValue] = useState(name)
  return (
    <>
      <input
        autoFocus
        value={value}
        aria-label="Syntax name"
        onChange={(e) => setValue(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter') onDone(value.trim() || null)
          if (e.key === 'Escape') onDone(null)
        }}
      />
      <button type="button" onClick={() => onDone(value.trim() || null)}>
        Rename
      </button>
      <button type="button" onClick={() => onDone(null)}>
        Cancel
      </button>
    </>
  )
}
