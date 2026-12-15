import * as monaco from 'monaco-editor'
import editorWorker from 'monaco-editor/esm/vs/editor/editor.worker?worker'
import jsonWorker from 'monaco-editor/esm/vs/language/json/json.worker?worker'
import cssWorker from 'monaco-editor/esm/vs/language/css/css.worker?worker'
import htmlWorker from 'monaco-editor/esm/vs/language/html/html.worker?worker'
import tsWorker from 'monaco-editor/esm/vs/language/typescript/ts.worker?worker'

declare global {
  interface Window {
    MonacoEnvironment?: monaco.Environment
  }
}

window.MonacoEnvironment = {
  getWorker(_workerId: string, label: string) {
    switch (label) {
      case 'json':
        return new jsonWorker()
      case 'css':
      case 'scss':
      case 'less':
        return new cssWorker()
      case 'html':
      case 'handlebars':
      case 'razor':
        return new htmlWorker()
      case 'typescript':
      case 'javascript':
        return new tsWorker()
      default:
        return new editorWorker()
    }
  },
}

// The spike measures rendering cost, not type-checking cost. Leaving semantic
// validation on would have the TS worker eagerly cross-check every open model
// and muddy the frame-time numbers. Monarch syntax highlighting is unaffected.
monaco.languages.typescript.typescriptDefaults.setDiagnosticsOptions({
  noSemanticValidation: true,
  noSyntaxValidation: true,
  noSuggestionDiagnostics: true,
})
monaco.languages.typescript.javascriptDefaults.setDiagnosticsOptions({
  noSemanticValidation: true,
  noSyntaxValidation: true,
  noSuggestionDiagnostics: true,
})

monaco.editor.defineTheme('canvascode', {
  base: 'vs-dark',
  inherit: true,
  rules: [],
  colors: {
    'editor.background': '#111824',
    'editorGutter.background': '#111824',
    'editor.lineHighlightBackground': '#182233',
    'editorLineNumber.foreground': '#52627c',
    'editorLineNumber.activeForeground': '#c6d4ea',
  },
})

monaco.editor.defineTheme('canvascode-light', {
  base: 'vs',
  inherit: true,
  rules: [],
  colors: {
    'editor.background': '#f8f4ea',
    'editorGutter.background': '#f8f4ea',
    'editor.lineHighlightBackground': '#efe8d8',
    'editorLineNumber.foreground': '#b0a58f',
    'editorLineNumber.activeForeground': '#4a5064',
  },
})
monaco.editor.setTheme('canvascode')

export { monaco }
