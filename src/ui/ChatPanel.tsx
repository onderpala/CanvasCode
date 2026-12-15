import { useEffect, useRef, useState } from 'react'

export interface ChatMessage {
  id: string
  role: 'user' | 'assistant'
  text: string
}

interface ChatPanelProps {
  messages: ChatMessage[]
  onSend: (text: string) => Promise<void>
}

const SUGGESTIONS = ['status', 'test clicks', 'switch to overlay mode', '/help']

export function ChatPanel({ messages, onSend }: ChatPanelProps) {
  const [input, setInput] = useState('')
  const [busy, setBusy] = useState(false)
  const listRef = useRef<HTMLDivElement | null>(null)

  useEffect(() => {
    const el = listRef.current
    if (el) el.scrollTop = el.scrollHeight
  }, [messages, busy])

  const submit = async (text: string) => {
    const trimmed = text.trim()
    if (!trimmed || busy) return
    setInput('')
    setBusy(true)
    try {
      await onSend(trimmed)
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="chat">
      <div className="chat__meta">
        <span className="chat__badge">Local interpreter</span>
        <span className="chat__meta-text">LLM provider slot: chat/assistant.ts</span>
      </div>

      <div className="chat__messages" ref={listRef} aria-live="polite">
        {messages.map((m) => (
          <div key={m.id} className={`chat__msg is-${m.role}`}>
            <div className="chat__bubble">{m.text}</div>
          </div>
        ))}
        {busy && (
          <div className="chat__msg is-assistant">
            <div className="chat__bubble chat__typing">Thinking…</div>
          </div>
        )}
      </div>

      <div className="chat__suggestions">
        {SUGGESTIONS.map((s) => (
          <button
            key={s}
            type="button"
            className="chat__chip"
            disabled={busy}
            onClick={() => void submit(s)}
          >
            {s}
          </button>
        ))}
      </div>

      <form
        className="chat__composer"
        onSubmit={(e) => {
          e.preventDefault()
          void submit(input)
        }}
      >
        <textarea
          value={input}
          onChange={(e) => setInput(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.shiftKey) {
              e.preventDefault()
              void submit(input)
            }
          }}
          placeholder="Ask the canvas assistant… (/help)"
          rows={2}
          aria-label="Message the assistant"
        />
        <button type="submit" className="chat__send" disabled={busy || !input.trim()}>
          Send
        </button>
      </form>
    </div>
  )
}
