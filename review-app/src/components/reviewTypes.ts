import type { Slot, VersionStatus } from '../services/reviewApi'

export type CommentComposerDraft = {
  slot: Slot
  branch: string
  routeKey: string
  xPercent: number
  yPercent: number
  anchorX: number
  anchorY: number
}

export type RouteUpdate = {
  routeKey: string
  url: string
}

export type VersionRuntime = {
  branch: string
  status: VersionStatus
  port: number | null
  url: string
  routeKey: string
  error?: string
}
