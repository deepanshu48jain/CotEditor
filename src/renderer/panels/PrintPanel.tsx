import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { KeyboardEvent as ReactKeyboardEvent, ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { create } from 'zustand'
import {
  Invoke,
  type PrinterInfo,
  type PrintLayout,
  type PrintRenderRequest,
  type PrintRenderResult,
  type PrintSavePdfRequest,
  type PrintSendRequest,
} from '@shared/ipc/channels'
import {
  BLACK_AND_WHITE,
  PRINT_ALIGNMENT_LABELS,
  PRINT_INFO_LABELS,
  buildPrintHtml,
  printInfoMenuEntries,
  type PrintColors,
} from '@shared/text/printHtml'
import type { PrintAlignmentType, PrintInfoType, Settings } from '@shared/settings/types'
import { cotInvoke } from '@renderer/app/useWindowState'
import { getSetting, setSetting } from '@renderer/app/stores/settingsStore'
import { useSyntaxThemeStore } from '@renderer/app/stores/syntaxThemeStore'
import {
  defaultPrintThemeName,
  loadPrintColors,
  type PrintDocumentSource,
} from '@renderer/app/printCommands'
import { useMenuHost, type AnchorRect } from '@renderer/ui/Menu/MenuHost'
import type { ResolvedMenuEntry } from '@renderer/ui/Menu/model'
import styles from './PrintPanel.module.css'

/**
 * The print panel (Swift: the AppKit print panel plus
 * PrintPanelAccessoryController / PrintPanelAccessory.storyboard).
 *
 * macOS shows a paginated live preview beside the print options, which is what
 * lets a user notice — before spending paper — that a dark theme prints pale
 * text on an unpainted page. The port had no preview, so the same faithful
 * color rule printed blind. This panel restores the preview and replaces the
 * port's invented free-text theme box with upstream's real Color pop-up.
 *
 * Persistence follows the Swift accessory's `@objc dynamic var` setters
 * exactly: every setter writes the print info, and all of them except
 * `printsLineNumbers` / `printsInvisibles` additionally write UserDefaults.
 * Those two are per-job, seeded from the document's current view state.
 */

/** Named Chromium page sizes offered by the Paper Size pop-up. */
const PAPER_SIZES = ['A3', 'A4', 'A5', 'Letter', 'Legal', 'Tabloid'] as const

const ALIGNMENTS: readonly PrintAlignmentType[] = ['left', 'center', 'right']

/** ~4 frames of quiet before re-paginating, so dragging a stepper stays fluid. */
const PREVIEW_DEBOUNCE_MS = 250

interface PrintPanelStore {
  /** the document snapshot being printed, or null when the panel is closed */
  source: PrintDocumentSource | null
}

const usePrintPanelStore = create<PrintPanelStore>(() => ({ source: null }))

/** Open the print panel for a document snapshot. A second call while open is ignored. */
export function showPrintPanel(source: PrintDocumentSource): void {
  if (usePrintPanelStore.getState().source !== null) return
  usePrintPanelStore.setState({ source })
}

/** Mounted once by the AppShell beside the other dialog hosts. */
export function PrintPanelHost() {
  const source = usePrintPanelStore((s) => s.source)
  if (!source) return null
  return createPortal(
    <PrintPanel source={source} onClose={() => usePrintPanelStore.setState({ source: null })} />,
    document.body,
  )
}

/* -------------------------------------------------------------------------- */
/* controls                                                                    */
/* -------------------------------------------------------------------------- */

function anchorOf(element: HTMLElement): AnchorRect {
  const r = element.getBoundingClientRect()
  return { x: r.x, y: r.y, width: r.width, height: r.height }
}

/** AppKit NSPopUpButton: a titled button that drops the app's own menu. */
function PopUpButton({
  label,
  value,
  entries,
  disabled,
  wide,
}: {
  label: string
  value: string
  entries: () => ResolvedMenuEntry[]
  disabled?: boolean
  wide?: boolean
}) {
  const { openMenu } = useMenuHost()
  return (
    <button
      type="button"
      className={wide ? styles.popUpWide : styles.popUp}
      aria-label={label}
      disabled={disabled}
      onClick={(event) => openMenu({ entries: entries(), anchorRect: anchorOf(event.currentTarget), placement: 'below' })}
    >
      <span className={styles.popUpTitle}>{value}</span>
      <span className={styles.popUpChevron} aria-hidden>
        ⌄
      </span>
    </button>
  )
}

/** Build selectable pop-up items from a value list. */
function itemEntries<V extends string>(
  values: readonly V[],
  titleOf: (value: V) => string,
  selected: V,
  onSelect: (value: V) => void,
): ResolvedMenuEntry[] {
  return values.map((value) => ({
    kind: 'item',
    id: value,
    title: titleOf(value),
    enabled: true,
    state: value === selected ? 'on' : 'off',
    onSelect: () => onSelect(value),
  }))
}

/** NSTextField + NSStepper pair. */
function StepperField({
  label,
  value,
  min,
  max,
  step,
  fractionDigits = 0,
  unit,
  onChange,
}: {
  label: string
  value: number
  min: number
  max: number
  step: number
  fractionDigits?: number
  unit?: string
  onChange: (next: number) => void
}) {
  const clamp = (n: number) => Math.min(max, Math.max(min, n))
  const round = (n: number) => Number(n.toFixed(fractionDigits))
  return (
    <div className={styles.stepperField}>
      <input
        type="number"
        className={styles.numberInput}
        aria-label={label}
        min={min}
        max={max}
        step={step}
        value={round(value)}
        onChange={(event) => {
          const next = Number(event.currentTarget.value)
          if (Number.isFinite(next)) onChange(round(clamp(next)))
        }}
      />
      {unit ? <span className={styles.unit}>{unit}</span> : null}
      <span className={styles.stepper}>
        <button
          type="button"
          aria-label={`Increase ${label}`}
          disabled={value >= max}
          onClick={() => onChange(round(clamp(value + step)))}
        >
          ▲
        </button>
        <button
          type="button"
          aria-label={`Decrease ${label}`}
          disabled={value <= min}
          onClick={() => onChange(round(clamp(value - step)))}
        >
          ▼
        </button>
      </span>
    </div>
  )
}

/** AppKit NSSwitch. */
function SwitchRow({
  label,
  value,
  disabled,
  onChange,
}: {
  label: string
  value: boolean
  disabled?: boolean
  onChange: (next: boolean) => void
}) {
  return (
    <div className={styles.row}>
      <span className={disabled ? styles.labelDisabled : styles.label}>{label}</span>
      <label className={styles.switch}>
        <input
          type="checkbox"
          role="switch"
          aria-label={label}
          checked={value}
          disabled={disabled}
          onChange={(event) => onChange(event.currentTarget.checked)}
        />
        <span className={styles.switchTrack} aria-hidden />
      </label>
    </div>
  )
}

function Segmented({
  label,
  children,
}: {
  label: string
  children: ReactNode
}) {
  return (
    <div className={styles.segmented} role="radiogroup" aria-label={label}>
      {children}
    </div>
  )
}

function Segment({
  title,
  selected,
  disabled,
  iconOnly,
  onSelect,
  children,
}: {
  title: string
  selected: boolean
  disabled?: boolean
  iconOnly?: boolean
  onSelect: () => void
  children: ReactNode
}) {
  return (
    <button
      type="button"
      role="radio"
      aria-checked={selected}
      aria-label={title}
      title={title}
      disabled={disabled}
      className={[
        iconOnly ? styles.segmentIcon : styles.segment,
        selected ? styles.segmentActive : '',
      ]
        .filter(Boolean)
        .join(' ')}
      onClick={onSelect}
    >
      {children}
    </button>
  )
}

/**
 * The alignment glyphs, matching the SF Symbols the storyboard uses:
 * `arrow.left.to.line`, `arrow.right.and.line.vertical.and.arrow.left`,
 * `arrow.right.to.line`.
 */
function AlignmentIcon({ alignment }: { alignment: PrintAlignmentType }) {
  const common = { stroke: 'currentColor', strokeWidth: 1.3, strokeLinecap: 'round' as const, fill: 'none' }
  if (alignment === 'left') {
    return (
      <svg viewBox="0 0 16 16" width="15" height="15" aria-hidden>
        <path d="M2.6 3v10" {...common} />
        <path d="M13.4 8H5.2M8 4.8 5 8l3 3.2" {...common} strokeLinejoin="round" />
      </svg>
    )
  }
  if (alignment === 'right') {
    return (
      <svg viewBox="0 0 16 16" width="15" height="15" aria-hidden>
        <path d="M13.4 3v10" {...common} />
        <path d="M2.6 8h8.2M8 4.8 11 8l-3 3.2" {...common} strokeLinejoin="round" />
      </svg>
    )
  }
  return (
    <svg viewBox="0 0 16 16" width="15" height="15" aria-hidden>
      <path d="M8 3v10" {...common} />
      <path d="M1.6 8h4M3.8 6 1.6 8l2.2 2M14.4 8h-4M12.2 6l2.2 2-2.2 2" {...common} strokeLinejoin="round" />
    </svg>
  )
}

function AlignmentControl({
  label,
  value,
  disabled,
  onChange,
}: {
  label: string
  value: PrintAlignmentType
  disabled: boolean
  onChange: (next: PrintAlignmentType) => void
}) {
  return (
    <Segmented label={label}>
      {ALIGNMENTS.map((alignment) => (
        <Segment
          key={alignment}
          title={PRINT_ALIGNMENT_LABELS[alignment]}
          selected={value === alignment}
          disabled={disabled}
          iconOnly
          onSelect={() => onChange(alignment)}
        >
          <AlignmentIcon alignment={alignment} />
        </Segment>
      ))}
    </Segmented>
  )
}

/* -------------------------------------------------------------------------- */
/* panel                                                                       */
/* -------------------------------------------------------------------------- */

/** The 12 persisted accessory settings plus the 2 per-job ones. */
interface AccessoryState {
  fontSize: number
  theme: string
  printsBackground: boolean
  printsLineNumbers: boolean
  printsInvisibles: boolean
  printsHeaderAndFooter: boolean
  primaryHeaderContent: PrintInfoType
  primaryHeaderAlignment: PrintAlignmentType
  secondaryHeaderContent: PrintInfoType
  secondaryHeaderAlignment: PrintAlignmentType
  primaryFooterContent: PrintInfoType
  primaryFooterAlignment: PrintAlignmentType
  secondaryFooterContent: PrintInfoType
  secondaryFooterAlignment: PrintAlignmentType
}

/** The four header/footer content pop-ups. */
type ContentKey = Extract<keyof AccessoryState, `${string}Content`>
/** The four header/footer alignment capsules. */
type AlignmentKey = Extract<keyof AccessoryState, `${string}Alignment`>

/**
 * Which accessory keys persist, and under which settings key. Mirrors the Swift
 * `@objc dynamic var` setters: every one writes `self.printInfo[…]`, and all of
 * them except `printsLineNumbers` / `printsInvisibles` additionally write
 * `UserDefaults.standard[…]`. Those two are therefore absent here.
 */
const PERSISTED_KEYS = {
  fontSize: 'printFontSize',
  theme: 'printTheme',
  printsBackground: 'printBackground',
  printsHeaderAndFooter: 'printHeaderAndFooter',
  primaryHeaderContent: 'primaryHeaderContent',
  primaryHeaderAlignment: 'primaryHeaderAlignment',
  secondaryHeaderContent: 'secondaryHeaderContent',
  secondaryHeaderAlignment: 'secondaryHeaderAlignment',
  primaryFooterContent: 'primaryFooterContent',
  primaryFooterAlignment: 'primaryFooterAlignment',
  secondaryFooterContent: 'secondaryFooterContent',
  secondaryFooterAlignment: 'secondaryFooterAlignment',
} as const satisfies Partial<Record<keyof AccessoryState, keyof Settings>>

function PrintPanel({ source, onClose }: { source: PrintDocumentSource; onClose: () => void }) {
  const themeNames = useSyntaxThemeStore((s) => s.themeNames)
  const { openMenu, closeMenu } = useMenuHost()

  const [accessory, setAccessory] = useState<AccessoryState>(() => ({
    fontSize: getSetting('printFontSize'),
    theme: defaultPrintThemeName(),
    printsBackground: getSetting('printBackground'),
    // per-job seeds from the document's view state, never from a stored default
    printsLineNumbers: source.printsLineNumbers,
    printsInvisibles: source.printsInvisibles,
    printsHeaderAndFooter: getSetting('printHeaderAndFooter'),
    primaryHeaderContent: getSetting('primaryHeaderContent'),
    primaryHeaderAlignment: getSetting('primaryHeaderAlignment'),
    secondaryHeaderContent: getSetting('secondaryHeaderContent'),
    secondaryHeaderAlignment: getSetting('secondaryHeaderAlignment'),
    primaryFooterContent: getSetting('primaryFooterContent'),
    primaryFooterAlignment: getSetting('primaryFooterAlignment'),
    secondaryFooterContent: getSetting('secondaryFooterContent'),
    secondaryFooterAlignment: getSetting('secondaryFooterAlignment'),
  }))

  // print-job settings: macOS carries these on NSPrintInfo, so they are
  // per-job here too and never touch the settings store
  const [printers, setPrinters] = useState<PrinterInfo[]>([])
  const [printerName, setPrinterName] = useState('')
  const [copies, setCopies] = useState(1)
  const [allPages, setAllPages] = useState(true)
  const [fromPage, setFromPage] = useState(1)
  const [toPage, setToPage] = useState(1)
  const [pageSize, setPageSize] = useState<string>('Letter')
  const [landscape, setLandscape] = useState(false)
  const [scale, setScale] = useState(100)

  const [colors, setColors] = useState<PrintColors | null>(null)
  /** the Color choice has been resolved at least once, so the first preview is not a false B&W */
  const [colorsReady, setColorsReady] = useState(false)
  const [preview, setPreview] = useState<PrintRenderResult | null>(null)
  const [previewError, setPreviewError] = useState<string | null>(null)
  const [rendering, setRendering] = useState(false)
  const [page, setPage] = useState(1)
  const [busy, setBusy] = useState(false)

  /** Update one accessory value, persisting it exactly when Swift's setter does. */
  const put = useCallback(<K extends keyof AccessoryState>(key: K, value: AccessoryState[K]) => {
    setAccessory((current) => ({ ...current, [key]: value }))
    if (!(key in PERSISTED_KEYS)) return
    const settingsKey = PERSISTED_KEYS[key as keyof typeof PERSISTED_KEYS]
    setSetting(settingsKey, value as Settings[typeof settingsKey])
  }, [])

  useEffect(() => {
    let cancelled = false
    void (cotInvoke(Invoke.printPrinters) as Promise<PrinterInfo[]>)
      .then((list) => {
        if (cancelled) return
        setPrinters(list)
        setPrinterName(list.find((p) => p.isDefault)?.name ?? list[0]?.name ?? '')
      })
      .catch(() => {
        if (!cancelled) setPrinters([])
      })
    return () => {
      cancelled = true
    }
  }, [])

  // the Color pop-up drives an async theme fetch; a generation guard keeps a
  // slow fetch from overwriting a newer selection
  const themeGeneration = useRef(0)
  useEffect(() => {
    const generation = ++themeGeneration.current
    void loadPrintColors(accessory.theme).then((next) => {
      if (themeGeneration.current !== generation) return
      setColors(next)
      setColorsReady(true)
    })
  }, [accessory.theme])

  const layout = useMemo<PrintLayout>(
    () => ({
      pageSize,
      landscape,
      printBackground: accessory.printsBackground,
      scaleFactor: scale,
    }),
    [pageSize, landscape, accessory.printsBackground, scale],
  )

  const html = useMemo(
    () =>
      buildPrintHtml({
        text: source.text,
        documentName: source.documentName,
        filePath: source.filePath,
        syntaxName: source.syntaxName,
        modifiedAt: source.modifiedAt,
        fontFamily: source.fontFamily,
        fontSize: accessory.fontSize,
        lineHeight: source.lineHeight,
        tabWidth: source.tabWidth,
        printsLineNumbers: accessory.printsLineNumbers,
        printsInvisibles: accessory.printsInvisibles,
        colors,
        printsBackground: accessory.printsBackground,
        printsHeaderAndFooter: accessory.printsHeaderAndFooter,
        primaryHeader: accessory.primaryHeaderContent,
        primaryHeaderAlignment: accessory.primaryHeaderAlignment,
        secondaryHeader: accessory.secondaryHeaderContent,
        secondaryHeaderAlignment: accessory.secondaryHeaderAlignment,
        primaryFooter: accessory.primaryFooterContent,
        primaryFooterAlignment: accessory.primaryFooterAlignment,
        secondaryFooter: accessory.secondaryFooterContent,
        secondaryFooterAlignment: accessory.secondaryFooterAlignment,
        spans: source.spans,
      }),
    [source, accessory, colors],
  )

  // live preview (Swift: keyPathsForValuesAffectingPreview, which covers every
  // accessory setting); debounced so a held stepper does not thrash the printer
  // subsystem
  useEffect(() => {
    // hold the first render until the Color choice has resolved, so the panel
    // never flashes a Black-and-White page that is not what will be printed
    if (!colorsReady) return
    let cancelled = false
    setRendering(true)
    const timer = setTimeout(() => {
      const request: PrintRenderRequest = { html, layout }
      void (cotInvoke(Invoke.printRender, request) as Promise<PrintRenderResult | null>)
        .then((result) => {
          if (cancelled) return
          // main resolves null rather than rejecting when it cannot paginate
          if (result === null) {
            setPreview(null)
            setPreviewError('Preview is unavailable.')
            return
          }
          setPreview(result)
          setPreviewError(null)
          setPage((current) => Math.min(Math.max(1, current), Math.max(1, result.pageCount)))
        })
        .catch((error: unknown) => {
          if (cancelled) return
          setPreview(null)
          setPreviewError(error instanceof Error ? error.message : 'Preview is unavailable.')
        })
        .finally(() => {
          if (!cancelled) setRendering(false)
        })
    }, PREVIEW_DEBOUNCE_MS)
    return () => {
      cancelled = true
      clearTimeout(timer)
    }
  }, [html, layout, colorsReady])

  const pageCount = preview?.pageCount ?? 1
  useEffect(() => {
    if (allPages) {
      setFromPage(1)
      setToPage(pageCount)
    }
  }, [allPages, pageCount])

  const finish = useCallback(() => {
    closeMenu()
    onClose()
  }, [closeMenu, onClose])

  const doPrint = useCallback(() => {
    setBusy(true)
    const request: PrintSendRequest = {
      html,
      layout,
      deviceName: printerName,
      copies,
      // main takes either 0-based ranges or a printed-page range string; the
      // string form keeps the panel's own 1-based numbering unambiguous
      ...(allPages ? {} : { pageRanges: `${fromPage}-${toPage}` }),
    }
    void (cotInvoke(Invoke.printSend, request) as Promise<boolean>)
      .then(() => finish())
      .catch(() => setBusy(false))
  }, [html, layout, printerName, copies, allPages, fromPage, toPage, finish])

  const doSavePdf = useCallback(() => {
    setBusy(true)
    const request: PrintSavePdfRequest = {
      html,
      layout,
      suggestedName: source.documentName,
    }
    void (cotInvoke(Invoke.printSavePdf, request) as Promise<boolean>)
      .then((saved) => {
        if (saved) finish()
        else setBusy(false)
      })
      .catch(() => setBusy(false))
  }, [html, layout, source.documentName, finish])

  const onKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    if (event.key === 'Escape') {
      event.stopPropagation()
      finish()
    } else if (event.key === 'Enter' && !busy) {
      event.preventDefault()
      doPrint()
    }
  }

  /**
   * The title the Color pop-up shows. Swift's `setupColorMenu` selects item 0
   * when the stored theme name is not installed, and the resolution path turns
   * the same name into nil, so an unknown name reads *and* prints as Black and
   * White. (This also absorbs junk left by the port's old free-text field.)
   */
  const colorTitle =
    accessory.theme === BLACK_AND_WHITE || themeNames.includes(accessory.theme)
      ? accessory.theme
      : BLACK_AND_WHITE

  /** Color pop-up (Swift: setupColorMenu). */
  const colorEntries = (): ResolvedMenuEntry[] => [
    {
      kind: 'item',
      id: BLACK_AND_WHITE,
      title: BLACK_AND_WHITE,
      enabled: true,
      state: colorTitle === BLACK_AND_WHITE ? 'on' : 'off',
      onSelect: () => put('theme', BLACK_AND_WHITE),
    },
    { kind: 'separator' },
    { kind: 'header', title: 'Theme' },
    ...itemEntries(themeNames, (name) => name, colorTitle, (name) => put('theme', name)),
  ]

  /** Header/footer content pop-up (Swift: PrintInfoType menu with its separator after None). */
  const contentEntries = (key: ContentKey, selected: PrintInfoType): ResolvedMenuEntry[] =>
    printInfoMenuEntries().map((entry) =>
      entry.kind === 'separator'
        ? { kind: 'separator' }
        : {
            kind: 'item',
            id: entry.value,
            title: PRINT_INFO_LABELS[entry.value],
            enabled: true,
            state: entry.value === selected ? 'on' : 'off',
            onSelect: () => put(key, entry.value),
          },
    )

  const hfOff = !accessory.printsHeaderAndFooter

  /** One header/footer band row: content pop-up + alignment capsule. */
  const bandRow = (label: string, contentKey: ContentKey, alignmentKey: AlignmentKey) => {
    const content = accessory[contentKey]
    return (
      <div className={styles.row}>
        <span className={hfOff ? styles.labelDisabled : styles.label}>{label}</span>
        <div className={styles.bandControls}>
          <PopUpButton
            label={label || 'Content'}
            value={PRINT_INFO_LABELS[content]}
            disabled={hfOff}
            entries={() => contentEntries(contentKey, content)}
          />
          <AlignmentControl
            label={`${label || 'Secondary'} alignment`}
            value={accessory[alignmentKey]}
            // Swift gates the alignment control on BOTH the header/footer switch
            // and its own content pop-up not being None
            disabled={hfOff || content === 'none'}
            onChange={(next) => put(alignmentKey, next)}
          />
        </div>
      </div>
    )
  }

  const previewSrc = preview ? `${preview.fileUrl}#page=${page}&toolbar=0&view=Fit` : null

  return (
    <div className={styles.backdrop}>
      <div className={styles.panel} role="dialog" aria-modal aria-label="Print" onKeyDown={onKeyDown}>
        <div className={styles.body}>
          <section className={styles.previewPane} aria-label="Preview">
            <div className={styles.previewStage}>
              {previewSrc ? (
                <iframe className={styles.previewFrame} title="Print preview" src={previewSrc} />
              ) : (
                <p className={styles.previewPlaceholder}>
                  {previewError ?? (rendering ? 'Preparing preview…' : 'No preview')}
                </p>
              )}
            </div>
            <div className={styles.previewNav}>
              <button
                type="button"
                aria-label="Previous page"
                disabled={page <= 1}
                onClick={() => setPage((p) => Math.max(1, p - 1))}
              >
                ‹
              </button>
              <span className={styles.previewCount}>
                {page} of {pageCount}
              </span>
              <button
                type="button"
                aria-label="Next page"
                disabled={page >= pageCount}
                onClick={() => setPage((p) => Math.min(pageCount, p + 1))}
              >
                ›
              </button>
            </div>
          </section>

          <section className={styles.optionsPane} aria-label="Print Options">
            <div className={styles.row}>
              <span className={styles.label}>Printer</span>
              <PopUpButton
                label="Printer"
                wide
                value={
                  printers.find((p) => p.name === printerName)?.displayName ??
                  (printerName || 'No printers')
                }
                entries={() =>
                  itemEntries(
                    printers.map((p) => p.name),
                    (name) => printers.find((p) => p.name === name)?.displayName ?? name,
                    printerName,
                    setPrinterName,
                  )
                }
              />
            </div>

            <div className={styles.row}>
              <span className={styles.label}>Copies</span>
              <StepperField label="Copies" value={copies} min={1} max={999} step={1} onChange={setCopies} />
            </div>

            <div className={styles.row}>
              <span className={styles.label}>Pages</span>
              <div className={styles.pagesControls}>
                <Segmented label="Pages">
                  <Segment title="All" selected={allPages} onSelect={() => setAllPages(true)}>
                    All
                  </Segment>
                  <Segment title="Range" selected={!allPages} onSelect={() => setAllPages(false)}>
                    Range
                  </Segment>
                </Segmented>
                <div className={styles.rangeGroup}>
                  <span className={allPages ? styles.rangeLabelDisabled : styles.rangeLabel}>From</span>
                  <input
                    type="number"
                    className={styles.rangeInput}
                    aria-label="From page"
                    min={1}
                    max={pageCount}
                    disabled={allPages}
                    value={fromPage}
                    onChange={(event) => setFromPage(Math.max(1, Number(event.currentTarget.value) || 1))}
                  />
                  <span className={allPages ? styles.rangeLabelDisabled : styles.rangeLabel}>to</span>
                  <input
                    type="number"
                    className={styles.rangeInput}
                    aria-label="To page"
                    min={1}
                    max={pageCount}
                    disabled={allPages}
                    value={toPage}
                    onChange={(event) => setToPage(Math.max(1, Number(event.currentTarget.value) || 1))}
                  />
                </div>
              </div>
            </div>

            <div className={styles.row}>
              <span className={styles.label}>Paper Size</span>
              <PopUpButton
                label="Paper Size"
                value={pageSize}
                entries={() => itemEntries(PAPER_SIZES, (size) => size, pageSize, setPageSize)}
              />
            </div>

            <div className={styles.row}>
              <span className={styles.label}>Orientation</span>
              <Segmented label="Orientation">
                <Segment title="Portrait" selected={!landscape} onSelect={() => setLandscape(false)}>
                  Portrait
                </Segment>
                <Segment title="Landscape" selected={landscape} onSelect={() => setLandscape(true)}>
                  Landscape
                </Segment>
              </Segmented>
            </div>

            <div className={styles.row}>
              <span className={styles.label}>Scale</span>
              <StepperField label="Scale" value={scale} min={10} max={200} step={5} unit="%" onChange={setScale} />
            </div>

            <hr className={styles.divider} />

            {/* The accessory rows, in PrintPanelAccessory.storyboard order. */}
            <div className={styles.row}>
              <span className={styles.label}>Font Size</span>
              <StepperField
                label="Font Size"
                value={accessory.fontSize}
                min={4}
                max={100}
                step={1}
                fractionDigits={1}
                unit="pt"
                onChange={(next) => put('fontSize', next)}
              />
            </div>

            <div className={styles.row}>
              <span className={styles.label}>Color</span>
              <PopUpButton label="Color" wide value={colorTitle} entries={colorEntries} />
            </div>

            <SwitchRow
              label="Print Backgrounds"
              value={accessory.printsBackground}
              onChange={(next) => put('printsBackground', next)}
            />
            <SwitchRow
              label="Print Line Numbers"
              value={accessory.printsLineNumbers}
              onChange={(next) => put('printsLineNumbers', next)}
            />
            <SwitchRow
              label="Print Invisibles"
              value={accessory.printsInvisibles}
              onChange={(next) => put('printsInvisibles', next)}
            />
            <SwitchRow
              label="Print Headers and Footers"
              value={accessory.printsHeaderAndFooter}
              onChange={(next) => put('printsHeaderAndFooter', next)}
            />

            {/* Swift disables these four rows rather than hiding them. */}
            {bandRow('Header', 'primaryHeaderContent', 'primaryHeaderAlignment')}
            {bandRow('', 'secondaryHeaderContent', 'secondaryHeaderAlignment')}
            {bandRow('Footer', 'primaryFooterContent', 'primaryFooterAlignment')}
            {bandRow('', 'secondaryFooterContent', 'secondaryFooterAlignment')}
          </section>
        </div>

        <div className={styles.footer}>
          <button
            type="button"
            className={styles.push}
            disabled={busy}
            onClick={(event) =>
              openMenu({
                entries: [
                  {
                    kind: 'item',
                    id: 'save-pdf',
                    title: 'Save as PDF…',
                    enabled: !busy,
                    onSelect: doSavePdf,
                  },
                ],
                anchorRect: anchorOf(event.currentTarget),
                placement: 'below',
              })
            }
          >
            PDF ⌄
          </button>
          <span className={styles.footerSpacer} />
          <button type="button" className={styles.push} onClick={finish}>
            Cancel
          </button>
          <button type="button" className={styles.primary} autoFocus disabled={busy} onClick={doPrint}>
            Print
          </button>
        </div>
      </div>
    </div>
  )
}
