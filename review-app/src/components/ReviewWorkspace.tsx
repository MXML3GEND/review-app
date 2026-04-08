import { useEffect, useState } from 'react'
import {
  addComment,
  deleteComment,
  loadProject,
  listComments,
  selectProjectFolder,
  startVersion,
  stopVersion,
  type CommentRecord,
  type ProjectSummary,
  type Slot,
} from '../services/reviewApi'
import { CommentSidebar } from './CommentSidebar'
import { PreviewPane } from './PreviewPane'
import { ProjectPanel } from './ProjectPanel'
import { VersionPanel } from './VersionPanel'
import type { CommentComposerDraft, RouteUpdate, VersionRuntime } from './reviewTypes'

const slots: Slot[] = ['A', 'B']

function createVersion(branch = ''): VersionRuntime {
  return {
    branch,
    status: 'stopped',
    port: null,
    url: '',
    routeKey: '',
  }
}

function pickInitialBranches(branches: string[]) {
  const preferredPrimary =
    branches.find((branch) => branch === 'main') ??
    branches.find((branch) => branch === 'master') ??
    branches[0]

  const preferredSecondary = branches.find((branch) => branch !== preferredPrimary) ?? preferredPrimary

  if (branches.length === 0) {
    return { A: '', B: '' }
  }

  if (branches.length === 1) {
    return { A: branches[0], B: branches[0] }
  }

  return { A: preferredPrimary, B: preferredSecondary }
}

function formatRoute(routeKey: string) {
  if (!routeKey) {
    return 'Route pending'
  }

  return routeKey.length > 48 ? `${routeKey.slice(0, 45)}…` : routeKey
}

function uniqueRoutes(routes: string[]) {
  return Array.from(new Set(routes.filter(Boolean)))
}

export function ReviewWorkspace() {
  const [project, setProject] = useState<ProjectSummary | null>(null)
  const [versions, setVersions] = useState<Record<Slot, VersionRuntime>>({
    A: createVersion(),
    B: createVersion(),
  })
  const [comments, setComments] = useState<CommentRecord[]>([])
  const [slotFilter, setSlotFilter] = useState<'all' | Slot>('all')
  const [routeFilter, setRouteFilter] = useState('all')
  const [commentModeSlot, setCommentModeSlot] = useState<Slot | null>(null)
  const [composerDraft, setComposerDraft] = useState<CommentComposerDraft | null>(null)
  const [loadingProject, setLoadingProject] = useState(false)
  const [statusMessage, setStatusMessage] = useState('Select a project folder to begin.')

  const selectProject = async () => {
    try {
      setLoadingProject(true)
      setStatusMessage('Selecting project folder...')

      const projectPath = await selectProjectFolder()
      if (!projectPath) {
        setStatusMessage('Project selection cancelled.')
        return
      }

      if (project?.projectPath) {
        await Promise.allSettled(
          slots.map((slot) =>
            stopVersion({
              projectPath: project.projectPath,
              slot,
            }),
          ),
        )
      }

      const summary = await loadProject(projectPath)
      const nextComments = await listComments(summary.projectPath)
      const nextBranches = pickInitialBranches(summary.branches)

      setProject(summary)
      setComments(nextComments)
      setVersions({
        A: createVersion(nextBranches.A),
        B: createVersion(nextBranches.B),
      })
      setCommentModeSlot(null)
      setComposerDraft(null)
      setSlotFilter('all')
      setRouteFilter('all')
      setStatusMessage(
        summary.supported
          ? `Loaded ${summary.framework} project with ${summary.branches.length} branches.`
          : summary.reason ?? 'This project is not supported yet.',
      )
    } catch (error) {
      setStatusMessage(error instanceof Error ? error.message : 'Unable to load the project.')
    } finally {
      setLoadingProject(false)
    }
  }

  useEffect(() => {
    if (routeFilter === 'all') {
      return
    }

    const routeValues = new Set<string>([
      `current:A:${versions.A.routeKey}`,
      `current:B:${versions.B.routeKey}`,
      ...comments.map((comment) => comment.routeKey),
    ])

    if (!routeValues.has(routeFilter)) {
      setRouteFilter('all')
    }
  }, [comments, routeFilter, versions.A.routeKey, versions.B.routeKey])

  const handleBranchChange = (slot: Slot, branch: string) => {
    setVersions((current) => ({
      ...current,
      [slot]: {
        ...current[slot],
        branch,
      },
    }))
  }

  const handleStart = async (slot: Slot) => {
    if (!project) {
      setStatusMessage('Load a project before starting a version.')
      return
    }

    if (!project.supported) {
      setStatusMessage(project.reason ?? 'This project is unsupported.')
      return
    }

    const branch = versions[slot].branch
    if (!branch) {
      setStatusMessage(`Choose a branch for version ${slot}.`)
      return
    }

    setVersions((current) => ({
      ...current,
      [slot]: {
        ...current[slot],
        status: 'starting',
        error: undefined,
      },
    }))
    setStatusMessage(`Starting version ${slot}...`)

    try {
      const launched = await startVersion({
        projectPath: project.projectPath,
        slot,
        branch,
      })

      setVersions((current) => ({
        ...current,
        [slot]: {
          ...current[slot],
          status: 'running',
          port: launched.port,
          url: launched.url,
          routeKey: launched.routeKey,
          error: undefined,
        },
      }))
      setStatusMessage(`Version ${slot} is live on port ${launched.port}.`)
    } catch (error) {
      setVersions((current) => ({
        ...current,
        [slot]: {
          ...current[slot],
          status: 'error',
          error: error instanceof Error ? error.message : `Unable to start version ${slot}.`,
        },
      }))
      setStatusMessage(error instanceof Error ? error.message : `Unable to start version ${slot}.`)
    }
  }

  const handleStop = async (slot: Slot) => {
    if (!project) {
      return
    }

    setVersions((current) => ({
      ...current,
      [slot]: {
        ...current[slot],
        status: 'stopping',
        error: undefined,
      },
    }))
    setStatusMessage(`Stopping version ${slot}...`)

    try {
      await stopVersion({
        projectPath: project.projectPath,
        slot,
      })

      setVersions((current) => ({
        ...current,
        [slot]: {
          ...current[slot],
          status: 'stopped',
          port: null,
          url: '',
          routeKey: '',
          error: undefined,
        },
      }))

      if (commentModeSlot === slot) {
        setCommentModeSlot(null)
        setComposerDraft(null)
      }

      setStatusMessage(`Version ${slot} stopped.`)
    } catch (error) {
      setVersions((current) => ({
        ...current,
        [slot]: {
          ...current[slot],
          status: 'error',
          error: error instanceof Error ? error.message : `Unable to stop version ${slot}.`,
        },
      }))
      setStatusMessage(error instanceof Error ? error.message : `Unable to stop version ${slot}.`)
    }
  }

  const handleRouteChange = (slot: Slot, update: RouteUpdate) => {
    setVersions((current) => ({
      ...current,
      [slot]: {
        ...current[slot],
        routeKey: update.routeKey,
        url: update.url,
        status: current[slot].status === 'starting' ? 'running' : current[slot].status,
      },
    }))
  }

  const openComposer = (draft: CommentComposerDraft) => {
    setCommentModeSlot(draft.slot)
    setComposerDraft(draft)
  }

  const closeComposer = () => {
    setComposerDraft(null)
  }

  const submitComment = async (body: string) => {
    if (!project || !composerDraft || !body.trim()) {
      return
    }

    try {
      const saved = await addComment({
        projectPath: project.projectPath,
        slot: composerDraft.slot,
        branch: composerDraft.branch,
        routeKey: composerDraft.routeKey,
        xPercent: composerDraft.xPercent,
        yPercent: composerDraft.yPercent,
        body,
      })

      setComments((current) => [saved, ...current.filter((comment) => comment.id !== saved.id)])
      setStatusMessage('Comment saved locally.')
      setComposerDraft(null)
    } catch (error) {
      setStatusMessage(error instanceof Error ? error.message : 'Unable to save comment.')
    }
  }

  const removeComment = async (commentId: string) => {
    if (!project) {
      return
    }

    try {
      await deleteComment(project.projectPath, commentId)
      setComments((current) => current.filter((comment) => comment.id !== commentId))
      setStatusMessage('Comment deleted.')
    } catch (error) {
      setStatusMessage(error instanceof Error ? error.message : 'Unable to delete comment.')
    }
  }

  const routeOptions = [
    { value: 'all', label: 'All routes' },
    versions.A.routeKey
      ? { value: `current:A:${versions.A.routeKey}`, label: `Current A · ${formatRoute(versions.A.routeKey)}` }
      : null,
    versions.B.routeKey
      ? { value: `current:B:${versions.B.routeKey}`, label: `Current B · ${formatRoute(versions.B.routeKey)}` }
      : null,
    ...uniqueRoutes(comments.map((comment) => comment.routeKey))
      .filter((routeKey) => routeKey !== versions.A.routeKey && routeKey !== versions.B.routeKey)
      .map((routeKey) => ({
        value: routeKey,
        label: formatRoute(routeKey),
      })),
  ].filter(Boolean) as Array<{ value: string; label: string }>

  const filteredComments = comments.filter((comment) => {
    const slotMatches = slotFilter === 'all' || comment.slot === slotFilter
    const routeMatches =
      routeFilter === 'all'
        ? true
        : routeFilter.startsWith('current:A:')
          ? comment.routeKey === versions.A.routeKey
          : routeFilter.startsWith('current:B:')
            ? comment.routeKey === versions.B.routeKey
            : comment.routeKey === routeFilter

    return slotMatches && routeMatches
  })

  const currentCommentCounts = {
    A: comments.filter((comment) => comment.slot === 'A').length,
    B: comments.filter((comment) => comment.slot === 'B').length,
  }

  const visibleCommentsForPane = (slot: Slot) =>
    comments.filter((comment) => comment.slot === slot && comment.routeKey === versions[slot].routeKey)

  return (
    <main className="app-shell">
      <header className="hero">
        <div className="hero__copy">
          <p className="eyebrow">Review workspace</p>
          <h1>Compare two local branches and leave notes in place</h1>
          <p className="lede">
            Start two versions, review them side by side, and attach comments to the exact route
            and screen position you are looking at.
          </p>
        </div>

        <div className="hero__stats">
          <div className="meta-pill meta-pill--strong">
            {project ? project.framework : 'No project loaded'}
          </div>
          <div className="meta-pill">{comments.length} total notes</div>
          <div className="meta-pill">
            A: {currentCommentCounts.A} · B: {currentCommentCounts.B}
          </div>
        </div>
      </header>

      <ProjectPanel
        summary={project}
        commentCount={comments.length}
        loading={loadingProject}
        statusMessage={statusMessage}
        onSelectProject={selectProject}
      />

      <section className="workspace">
        <aside className="workspace__rail workspace__rail--left">
          {slots.map((slot) => (
            <VersionPanel
              key={slot}
              slot={slot}
              version={versions[slot]}
              branches={project?.branches ?? []}
              supported={project?.supported ?? false}
              disabled={!project || loadingProject}
              onBranchChange={handleBranchChange}
              onStart={handleStart}
              onStop={handleStop}
            />
          ))}
        </aside>

        <section className="workspace__stage">
          <div className="preview-grid">
            {slots.map((slot) => (
              <PreviewPane
                key={slot}
                slot={slot}
                version={versions[slot]}
                commentModeActive={commentModeSlot === slot}
                comments={visibleCommentsForPane(slot)}
                composerDraft={composerDraft}
                onToggleCommentMode={(targetSlot) => {
                  setCommentModeSlot((current) => (current === targetSlot ? null : targetSlot))
                  setComposerDraft(null)
                }}
                onOpenComposer={openComposer}
                onRouteChange={handleRouteChange}
                onSubmitComment={submitComment}
                onCancelComposer={closeComposer}
              />
            ))}
          </div>
        </section>

        <CommentSidebar
          comments={filteredComments}
          slotFilter={slotFilter}
          routeFilter={routeFilter}
          routeOptions={routeOptions}
          onSlotFilterChange={setSlotFilter}
          onRouteFilterChange={setRouteFilter}
          onDeleteComment={removeComment}
        />
      </section>
    </main>
  )
}
