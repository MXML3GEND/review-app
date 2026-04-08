import type { CommentRecord, Slot } from '../services/reviewApi'

interface RouteOption {
  value: string
  label: string
}

interface CommentSidebarProps {
  comments: CommentRecord[]
  slotFilter: 'all' | Slot
  routeFilter: string
  routeOptions: RouteOption[]
  onSlotFilterChange: (slot: 'all' | Slot) => void
  onRouteFilterChange: (route: string) => void
  onDeleteComment: (commentId: string) => void
}

function formatTimestamp(value: string) {
  return new Date(value).toLocaleString([], {
    dateStyle: 'medium',
    timeStyle: 'short',
  })
}

export function CommentSidebar({
  comments,
  slotFilter,
  routeFilter,
  routeOptions,
  onSlotFilterChange,
  onRouteFilterChange,
  onDeleteComment,
}: CommentSidebarProps) {
  return (
    <aside className="panel comment-panel">
      <div className="comment-panel__header">
        <div>
          <p className="eyebrow">Review notes</p>
          <h3>Local comments</h3>
        </div>
        <span className="meta-pill">{comments.length}</span>
      </div>

      <div className="filter-group">
        <label className="field">
          <span>Slot</span>
          <select value={slotFilter} onChange={(event) => onSlotFilterChange(event.target.value as 'all' | Slot)}>
            <option value="all">All versions</option>
            <option value="A">Version A</option>
            <option value="B">Version B</option>
          </select>
        </label>

        <label className="field">
          <span>Route</span>
          <select value={routeFilter} onChange={(event) => onRouteFilterChange(event.target.value)}>
            {routeOptions.map((option) => (
              <option key={option.value} value={option.value}>
                {option.label}
              </option>
            ))}
          </select>
        </label>
      </div>

      <div className="comment-list">
        {comments.length === 0 ? (
          <div className="empty-state">
            <strong>No comments yet</strong>
            <p>Click a preview in comment mode to create the first note.</p>
          </div>
        ) : (
          comments.map((comment) => (
            <article className="comment-card" key={comment.id}>
              <div className="comment-card__header">
                <div className="comment-card__badges">
                  <span className={`slot-badge slot-badge--${comment.slot}`}>{comment.slot}</span>
                  <span className="route-badge">{comment.routeKey || 'route pending'}</span>
                </div>
                <button className="icon-button" type="button" onClick={() => onDeleteComment(comment.id)}>
                  ×
                </button>
              </div>

              <p className="comment-card__body">{comment.body}</p>

              <div className="comment-card__meta">
                <span>{comment.branch}</span>
                <span>{formatTimestamp(comment.createdAt)}</span>
                <span>
                  {comment.xPercent.toFixed(1)}%, {comment.yPercent.toFixed(1)}%
                </span>
              </div>
            </article>
          ))
        )}
      </div>
    </aside>
  )
}
