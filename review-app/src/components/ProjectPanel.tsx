import type { ProjectSummary } from '../services/reviewApi'

interface ProjectPanelProps {
  summary: ProjectSummary | null
  commentCount: number
  loading: boolean
  statusMessage: string
  onSelectProject: () => void
}

export function ProjectPanel({
  summary,
  commentCount,
  loading,
  statusMessage,
  onSelectProject,
}: ProjectPanelProps) {
  const supportState = summary ? (summary.supported ? 'Supported' : 'Unsupported') : 'No project'

  return (
    <section className="panel project-panel">
      <div className="project-panel__copy">
        <p className="eyebrow">Project loader</p>
        <h2>Pick a local repo and prepare the review surface</h2>
        <p className="lede">
          Select one folder, load supported branches, and start two independent versions without
          opening a terminal.
        </p>
      </div>

      <div className="project-panel__actions">
        <button className="primary-button" type="button" onClick={onSelectProject} disabled={loading}>
          {loading ? 'Loading project...' : 'Select project folder'}
        </button>

        <div className="project-panel__meta">
          <span className="meta-pill">{supportState}</span>
          <span className="meta-pill">{summary?.framework ?? 'unknown'} stack</span>
          <span className="meta-pill">{commentCount} notes</span>
        </div>
      </div>

      <div className="project-panel__status">
        <div>
          <span className="status-label">Project</span>
          <strong>{summary?.projectPath ?? 'No folder selected'}</strong>
        </div>
        <div>
          <span className="status-label">Branches</span>
          <strong>{summary?.branches.length ?? 0}</strong>
        </div>
        <div>
          <span className="status-label">Status</span>
          <strong>{statusMessage}</strong>
        </div>
      </div>

      {summary?.reason ? <p className="warning-text">{summary.reason}</p> : null}
    </section>
  )
}
