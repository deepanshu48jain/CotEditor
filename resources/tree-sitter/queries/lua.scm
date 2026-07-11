;
;  outline.scm
;  for Lua
;
;  CotEditor
;  https://coteditor.com
;
;  © 2026 1024jp
;
;  Windows port note: rewritten for the bundled tree-sitter-lua grammar
;  (tree-sitter-wasms 0.1.13), whose node vocabulary differs from upstream's
;  (function_definition_statement / variable_assignment instead of
;  function_declaration / assignment_statement). Same outline intent.

; Named function statements (function foo() / function foo.bar() / function M:m())
(function_definition_statement
  name: [
    (identifier) @outline.function
    (variable) @outline.function
  ]
  parameters: (parameter_list)? @outline.signature.parameters)

(local_function_definition_statement
  name: (identifier) @outline.function
  parameters: (parameter_list)? @outline.signature.parameters)

; Assigned callables (f = function() / local f = function())
(variable_assignment
  (variable_list
    .
    (variable) @outline.function)
  (expression_list
    .
    value: (function_definition
      parameters: (parameter_list)? @outline.signature.parameters)))

(local_variable_declaration
  (variable_list
    .
    (variable) @outline.function)
  (expression_list
    .
    value: (function_definition
      parameters: (parameter_list)? @outline.signature.parameters)))

; Table field functions (t = { f = function() })
(field
  key: (identifier) @outline.function
  value: (function_definition
    parameters: (parameter_list)? @outline.signature.parameters))
