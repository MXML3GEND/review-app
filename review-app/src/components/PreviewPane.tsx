import { useEffect, useRef } from 'react'
import type { MouseEvent } from 'react'
import type { CommentRecord, Slot } from '../services/reviewApi'
import { getGuestPreloadUrl, hasReviewApi } from '../services/reviewApi'
import { previewUrlChangedChannel } from '../services/review'
import type { CommentComposerDraft, RouteUpdate, VersionRuntime } from './reviewTypes'
import { CommentComposer } from './CommentComposer'

interface PreviewPaneProps {
  slot: Slot
  version: VersionRuntime
  commentModeActive: boolean
  comments: CommentRecord[]
  composerDraft: CommentComposerDraft | null
  onToggleCommentMode: (slot: Slot) => void
  onOpenComposer: (draft: CommentComposerDraft) => void
  onRouteChange: (slot: Slot, update: RouteUpdate) => void
  onSubmitComment: (body: string) => void
  onCancelComposer: () => void
}

function normalizeRouteKey(url: string) {
  try {
    const parsed = new URL(url)
    const route = `${parsed.pathname}${parsed.search}${parsed.hash}`
    return route || '/'
  } catch {
    return url || '/'
  }
}

function readRouteUpdate(payload: unknown): RouteUpdate | null {
  if (typeof payload === 'string') {
    return {
      url: payload,
      routeKey: normalizeRouteKey(payload),
    }
  }

  if (!payload || typeof payload !== 'object') {
    return null
  }

  const candidate = payload as {
    routeKey?: unknown
    url?: unknown
    href?: unknown
    location?: unknown
  }

  const url =
    typeof candidate.url === 'string'
      ? candidate.url
      : typeof candidate.href === 'string'
        ? candidate.href
        : typeof candidate.location === 'string'
          ? candidate.location
          : null

  const routeKey =
    typeof candidate.routeKey === 'string'
      ? candidate.routeKey
      : url
        ? normalizeRouteKey(url)
        : null

  if (!routeKey) {
    return null
  }

  return {
    routeKey,
    url: url ?? routeKey,
  }
}

export function PreviewPane({
  slot,
  version,
  commentModeActive,
  comments,
  composerDraft,
  onToggleCommentMode,
  onOpenComposer,
  onRouteChange,
  onSubmitComment,
  onCancelComposer,
}: PreviewPaneProps) {
  const webviewRef = useRef<HTMLElement | null>(null)
  const stageRef = useRef<HTMLDivElement | null>(null)
  const guestPreloadUrl = getGuestPreloadUrl()
  const apiAvailable = hasReviewApi()

  useEffect(() => {
    const webview = webviewRef.current
    if (!webview) {
      return
    }

    const handleIpcMessage = (event: Event) => {
      const ipcEvent = event as Event & { channel?: string; args?: unknown[] }
      if (ipcEvent.channel !== previewUrlChangedChannel) {
        return
      }

      const update = readRouteUpdate(ipcEvent.args?.[0])
      if (update) {
        onRouteChange(slot, update)
      }
    }

    const handleNavigate = (event: Event) => {
      const navigateEvent = event as Event & { url?: string }
      if (typeof navigateEvent.url !== 'string') {
        return
      }

      onRouteChange(slot, {
        routeKey: normalizeRouteKey(navigateEvent.url),
        url: navigateEvent.url,
      })
    }

    webview.addEventListener('ipc-message', handleIpcMessage as EventListener)
    webview.addEventListener('did-navigate', handleNavigate as EventListener)
    webview.addEventListener('did-navigate-in-page', handleNavigate as EventListener)

    return () => {
      webview.removeEventListener('ipc-message', handleIpcMessage as EventListener)
      webview.removeEventListener('did-navigate', handleNavigate as EventListener)
      webview.removeEventListener('did-navigate-in-page', handleNavigate as EventListener)
    }
  }, [onRouteChange, slot, version.url])

  const handleOverlayClick = (event: MouseEvent<HTMLDivElement>) => {
    if (!commentModeActive || !version.url) {
      return
    }

    const stage = stageRef.current
    if (!stage) {
      return
    }

    const rect = stage.getBoundingClientRect()
    if (rect.width === 0 || rect.height === 0) {
      return
    }

    const xPercent = Math.min(100, Math.max(0, ((event.clientX - rect.left) / rect.width) * 100))
    const yPercent = Math.min(100, Math.max(0, ((event.clientY - rect.top) / rect.height) * 100))

    onOpenComposer({
      slot,
      branch: version.branch,
      routeKey: version.routeKey || normalizeRouteKey(version.url),
      xPercent,
      yPercent,
      anchorX: event.clientX - rect.left,
      anchorY: event.clientY - rect.top,
    })
  }

  return (
    <section className="preview-pane panel">
      <div className="preview-pane__header">
        <div>
          <p className="eyebrow">Version {slot}</p>
          <h3>{version.branch || 'Select a branch'}</h3>
        </div>

        <div className="preview-pane__header-actions">
          <button
            className={`secondary-button ${commentModeActive ? 'is-active' : ''}`}
            type="button"
            onClick={() => onToggleCommentMode(slot)}
          >
            {commentModeActive ? 'Comment mode on' : 'Comment mode off'}
          </button>
          <span className={`status-pill status-pill--${version.status}`}>
            {version.status === 'stopped' ? 'Stopped' : version.status}
          </span>
        </div>
      </div>

      <div className="preview-pane__subhead">
        <span>Route {version.routeKey || 'waiting for navigation'}</span>
        <span>{version.port ? `localhost:${version.port}` : 'No port yet'}</span>
      </div>

      <div className={`preview-stage ${commentModeActive ? 'is-commenting' : ''}`} ref={stageRef}>
        {version.url && apiAvailable && guestPreloadUrl ? (
          <webview
            ref={webviewRef}
            className="preview-webview"
            src={version.url}
            preload={guestPreloadUrl}
            partition={`review-slot-${slot.toLowerCase()}`}
            allowpopups
          />
        ) : (
          <div className="preview-empty">
            <strong>{apiAvailable ? `Start version ${slot}` : 'Desktop bridge unavailable'}</strong>
            <p>
              {apiAvailable
                ? 'The preview will appear here once the selected branch is running.'
                : 'Electron preload did not attach, so the review workspace cannot talk to the main process yet.'}
            </p>
          </div>
        )}

        <div
          className={`preview-overlay ${commentModeActive ? 'is-active' : ''}`}
          onClick={handleOverlayClick}
        >
          {commentModeActive ? (
            <div className="preview-overlay__banner">Click anywhere to place a note.</div>
          ) : null}

          {comments.map((comment, index) => (
            <button
              key={comment.id}
              className="comment-marker"
              style={{
                left: `${comment.xPercent}%`,
                top: `${comment.yPercent}%`,
              }}
              type="button"
              title={comment.body}
              aria-label={`Comment ${index + 1}: ${comment.body}`}
            >
              {index + 1}
            </button>
          ))}
        </div>

        {composerDraft && composerDraft.slot === slot ? (
          <CommentComposer
            key={`${composerDraft.slot}-${composerDraft.branch}-${composerDraft.routeKey}-${composerDraft.anchorX}-${composerDraft.anchorY}`}
            draft={composerDraft}
            onSubmit={onSubmitComment}
            onCancel={onCancelComposer}
          />
        ) : null}
      </div>
    </section>
  )
}
