;
;  outline.scm
;  for CSS
;
;  CotEditor
;  https://coteditor.com
;
;  © 2026 1024jp
;

; at-rules with blocks
; (Windows port note: no scope_statement — the bundled grammar predates @scope)
(at_rule
  (block)) @outline.container
(media_statement) @outline.container
(keyframes_statement) @outline.container
(supports_statement) @outline.container
