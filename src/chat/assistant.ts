import { useApp, type ZoomMode } from '../store'
import { PLUGIN_LIST, getPlugin } from '../plugins/registry'

/**
 * Built-in local assistant: a small command interpreter over app state.
 *
 * It is deliberately behind a single `respondToChat` function so a real LLM
 * provider can replace it later (tool calls map 1:1 to `useApp` actions plus
 * the viewport callbacks in AssistantContext).
 */
export interface AssistantContext {
  zoomIn: () => void
  zoomOut: () => void
  resetZoom: () => void
  fitView: () => void
  openFolder: () => Promise<void>
  resetBoard: () => void
  runSelfTest: () => void
  /** Focus the node whose name/path best matches; returns the matched name. */
  focusByName: (query: string) => string | null
}

const MODE_LABELS: Record<ZoomMode, string> = {
  naive: 'Naive',
  counter: 'Counter-scale',
  overlay: 'Overlay',
}

const HELP = [
  'Things I can do right now:',
  '• mode naive | counter | overlay — switch zoom strategy',
  '• zoom in / zoom out / fit view / reset zoom',
  '• stats on | stats off / status — canvas & frame stats',
  '• test clicks — run the click-to-caret check',
  '• open folder / reset board',
  '• show explorer | chat | plugins, hide <panel>',
  '• plugins / enable <id> / disable <id>',
  '• focus <file name> — centre a node on the canvas',
  '• theme — switch light / dark theme',
].join('\n')

export async function respondToChat(raw: string, ctx: AssistantContext): Promise<string> {
  const text = raw.trim()
  const lower = text.toLowerCase()
  const store = useApp.getState()

  if (!text) return 'Say something, or type /help for commands.'
  if (lower === '/help' || lower === 'help' || lower === '?' || lower.includes('what can you do')) {
    return HELP
  }

  // --- Zoom mode -----------------------------------------------------------
  const modeMatch = lower.match(/\b(naive|counter(?:-scale)?|overlay)\b/)
  if (modeMatch && /\b(mode|switch|set|use|strategy)\b|^\/(mode|m)\b|^(naive|counter|overlay)$/.test(lower)) {
    const mode: ZoomMode = modeMatch[1].startsWith('counter') ? 'counter' : (modeMatch[1] as ZoomMode)
    store.setMode(mode)
    return `Zoom mode is now ${MODE_LABELS[mode]}.`
  }

  // --- Viewport ------------------------------------------------------------
  if (/\breset zoom\b|\bzoom reset\b|\b100%\b|\bactual size\b/.test(lower)) {
    ctx.resetZoom()
    return 'Zoom reset to 100%.'
  }
  if (/\bzoom in\b|\bzoomin\b|^\+$/.test(lower)) {
    ctx.zoomIn()
    return 'Zoomed in.'
  }
  if (/\bzoom out\b|\bzoomout\b|^-$/.test(lower)) {
    ctx.zoomOut()
    return 'Zoomed out.'
  }
  if (/\bfit( view| board| canvas)?\b|\bfitview\b/.test(lower)) {
    ctx.fitView()
    return 'Fitted the board to the viewport.'
  }

  // --- Self-test -----------------------------------------------------------
  if (/\b(test clicks?|hit[- ]?test|self[- ]?test|run (the )?test)\b/.test(lower)) {
    ctx.runSelfTest()
    const report = useApp.getState().selfTest
    if (!report) return 'Ran the click-to-caret check.'
    if (report.tested === 0) {
      return 'Click test ran, but no live editor had on-screen text to click. Zoom in or pan a node into view.'
    }
    return report.failed === 0
      ? `Click test: ${report.passed}/${report.tested} passed at ${report.zoom.toFixed(2)}× (${MODE_LABELS[report.mode]}), max drift ${report.maxErrorPx.toFixed(1)} px.`
      : `Click test: ${report.failed}/${report.tested} drifted at ${report.zoom.toFixed(2)}× (${MODE_LABELS[report.mode]}) — check the stats panel for details.`
  }

  // --- Board ---------------------------------------------------------------
  if (/\bopen folder\b|\bopen workspace\b/.test(lower)) {
    await ctx.openFolder()
    return 'Folder picker closed.'
  }
  if (/^(reset|reset board|reset canvas)$/.test(lower)) {
    ctx.resetBoard()
    return 'Board reset to the sample workspace.'
  }

  // --- Stats / status ------------------------------------------------------
  if (/^stats?\??$|\bstatus\b|\bhow many\b|\bsummary\b/.test(lower)) {
    const s = useApp.getState()
    return [
      `${MODE_LABELS[s.mode]} mode · zoom ${s.zoom.toFixed(2)}× (settled ${s.settledZoom.toFixed(2)}×)`,
      `${s.stats.liveEditors}/${s.stats.poolSlots} live editors · ${s.stats.models} models · live tier ${s.stats.tierCounts.live}`,
      `FPS ${s.stats.fps} · frame p95 ${s.stats.frameP95.toFixed(1)} ms · slow frames ${s.stats.slowFrames}`,
    ].join('\n')
  }
  if (/\b(stats|hud)\b/.test(lower) && /\b(show|hide|toggle|on|off)\b/.test(lower)) {
    const wantOn = !/\b(hide|off)\b/.test(lower)
    if (store.showStats !== wantOn) store.toggleStats()
    return wantOn ? 'Stats HUD shown.' : 'Stats HUD hidden.'
  }

  if (/\b(theme|light theme|dark theme|light mode|dark mode)\b/.test(lower)) {
    const wantLight = /\blight\b/.test(lower) && !/\bdark\b/.test(lower)
    const wantDark = /\bdark\b/.test(lower) && !/\blight\b/.test(lower)
    const next = wantLight ? 'light' : wantDark ? 'dark' : store.theme === 'dark' ? 'light' : 'dark'
    if (store.theme !== next) store.setTheme(next)
    return `Theme switched to ${next}.`
  }

  // --- Panels --------------------------------------------------------------
  if (/\b(show|open|toggle)\b.*\bexplorer\b/.test(lower)) {
    store.toggleExplorer()
    return useApp.getState().explorerOpen ? 'Explorer opened.' : 'Explorer closed.'
  }
  if (/\bhide\s+explorer\b/.test(lower)) {
    if (useApp.getState().explorerOpen) store.toggleExplorer()
    return 'Explorer closed.'
  }
  if (/\b(show|open)\b.*\b(chat|assistant)\b/.test(lower)) {
    store.openSidePanel('chat')
    return 'Chat panel opened.'
  }
  if (/\b(show|open|toggle)\b.*\bplugins?\b/.test(lower) && !/\b(enable|disable)\b/.test(lower)) {
    store.toggleSidePanel('plugins')
    return useApp.getState().sidePanelOpen && useApp.getState().sidePanelTab === 'plugins'
      ? 'Plugins panel opened.'
      : 'Plugins panel closed.'
  }
  if (/\bhide\s+(chat|assistant|plugins?|panel)\b/.test(lower)) {
    if (store.sidePanelOpen) store.toggleSidePanel()
    return 'Side panel closed.'
  }

  // --- Plugins -------------------------------------------------------------
  if (/^(plugins?|list plugins)$/.test(lower)) {
    const s = useApp.getState()
    return (
      `${PLUGIN_LIST.length} built-in plugins:\n` +
      PLUGIN_LIST.map((p) => `• ${p.id} [${s.plugins[p.id] ? 'on' : 'off'}] — ${p.name}`).join('\n')
    )
  }
  const pluginToggle = lower.match(/^(enable|disable|turn on|turn off)\s+(?:plugin\s+)?([\w-]+)$/)
  if (pluginToggle) {
    const enabled = pluginToggle[1] === 'enable' || pluginToggle[1] === 'turn on'
    const id = pluginToggle[2]
    const def = getPlugin(id)
    if (!def) return `Unknown plugin "${id}". Available: ${PLUGIN_LIST.map((p) => p.id).join(', ')}.`
    store.setPluginEnabled(id, enabled)
    return `${def.name} ${enabled ? 'enabled' : 'disabled'}.`
  }

  // --- Focus a node --------------------------------------------------------
  const focusMatch = text.match(/^(?:focus|go to|centre|center|show file)\s+(.+)$/i)
  if (focusMatch) {
    const found = ctx.focusByName(focusMatch[1].trim())
    return found ? `Centred ${found}.` : `No node matching "${focusMatch[1].trim()}".`
  }

  return (
    "I'm the built-in local assistant, so I only understand a fixed set of canvas commands. " +
    'Type /help to see them, or try "status". (A real LLM provider can be plugged in behind assistant.ts.)'
  )
}
