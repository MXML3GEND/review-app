import type { Slot } from '../services/reviewApi'
import type { VersionRuntime } from './reviewTypes'

interface VersionPanelProps {
  slot: Slot
  version: VersionRuntime
  branches: string[]
  supported: boolean
  disabled: boolean
  onBranchChange: (slot: Slot, branch: string) => void
  onStart: (slot: Slot) => void
  onStop: (slot: Slot) => void
}

const statusLabel: Record<VersionRuntime['status'], string> = {
  stopped: 'Stopped',
  starting: 'Starting',
  running: 'Running',
  stopping: 'Stopping',
  error: 'Error',
}

export function VersionPanel({
  slot,
  version,
  branches,
  supported,
  disabled,
  onBranchChange,
  onStart,
  onStop,
}: VersionPanelProps) {
  const canStart = supported && Boolean(version.branch) && !disabled && version.status !== 'running'
  const canStop = version.status === 'running' || version.status === 'starting'

  return (
    <section className="panel version-panel">
      <div className="version-panel__header">
        <div>
          <p className="eyebrow">Version {slot}</p>
          <h3>Branch controller</h3>
        </div>
        <span className={`status-pill status-pill--${version.status}`}>{statusLabel[version.status]}</span>
      </div>

      <label className="field">
        <span>Branch</span>
        <select
          value={version.branch}
          onChange={(event) => onBranchChange(slot, event.target.value)}
          disabled={branches.length === 0 || disabled}
        >
          <option value="">Select a branch</option>
          {branches.map((branch) => (
            <option key={branch} value={branch}>
              {branch}
            </option>
          ))}
        </select>
      </label>

      <div className="version-panel__stats">
        <div>
          <span className="status-label">Port</span>
          <strong>{version.port ?? 'idle'}</strong>
        </div>
        <div>
          <span className="status-label">Route</span>
          <strong>{version.routeKey || 'Waiting for start'}</strong>
        </div>
      </div>

      {version.error ? <p className="error-text">{version.error}</p> : null}

      <div className="card-actions">
        <button className="secondary-button" type="button" onClick={() => onStop(slot)} disabled={!canStop}>
          Stop {slot}
        </button>
        <button className="primary-button" type="button" onClick={() => onStart(slot)} disabled={!canStart}>
          Start {slot}
        </button>
      </div>
    </section>
  )
}
