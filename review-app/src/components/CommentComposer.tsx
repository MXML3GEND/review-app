import { useState } from 'react'
import type { CommentComposerDraft } from './reviewTypes'

interface CommentComposerProps {
  draft: CommentComposerDraft
  onSubmit: (body: string) => void
  onCancel: () => void
}

export function CommentComposer({ draft, onSubmit, onCancel }: CommentComposerProps) {
  const [body, setBody] = useState('')

  return (
    <form
      className="composer"
      style={{
        left: `${draft.anchorX + 16}px`,
        top: `${draft.anchorY + 16}px`,
      }}
      onSubmit={(event) => {
        event.preventDefault()
        onSubmit(body.trim())
      }}
    >
      <div className="composer__header">
        <div>
          <p className="eyebrow">Leave a note</p>
          <strong>
            {draft.slot} · {draft.routeKey || 'route pending'}
          </strong>
        </div>
        <button className="icon-button" type="button" onClick={onCancel} aria-label="Cancel comment">
          ×
        </button>
      </div>

      <p className="composer__meta">
        {draft.branch} · {draft.xPercent.toFixed(1)}%, {draft.yPercent.toFixed(1)}%
      </p>

      <textarea
        value={body}
        onChange={(event) => setBody(event.target.value)}
        placeholder="This button feels cramped..."
        rows={4}
        autoFocus
      />

      <div className="composer__actions">
        <button className="secondary-button" type="button" onClick={onCancel}>
          Cancel
        </button>
        <button className="primary-button" type="submit" disabled={!body.trim()}>
          Save note
        </button>
      </div>
    </form>
  )
}
