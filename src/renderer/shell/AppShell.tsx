/** Document-window shell. Phase 0: placeholder chrome proving the frameless window renders. */
export function AppShell() {
  return (
    <div className="window-chrome" data-testid="window-chrome">
      <div
        style={{
          height: 28,
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          // @ts-expect-error non-standard Electron drag property
          WebkitAppRegion: 'drag',
          fontSize: 13,
          fontWeight: 600,
        }}
      >
        Untitled
      </div>
      <div style={{ flex: 1, display: 'grid', placeItems: 'center', opacity: 0.5 }}>
        CotEditor for Windows — Phase 0 scaffold
      </div>
    </div>
  )
}
