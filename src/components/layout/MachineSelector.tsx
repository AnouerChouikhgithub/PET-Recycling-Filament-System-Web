import type { Machine } from '../../types/api'

interface MachineSelectorProps {
  machines: Machine[]
  selectedId: string | null
  onSelect: (id: string) => void
}

/**
 * Visible machine picker. Every machine is listed with its identifier and an
 * explicit "(offline)" marker, because the app never claims a live connection
 * it does not have.
 */
export function MachineSelector({ machines, selectedId, onSelect }: MachineSelectorProps) {
  return (
    <label className="machine-selector">
      <span className="machine-selector-label">Machine</span>
      <select
        className="select machine-selector-select"
        aria-label="Select machine"
        value={selectedId ?? ''}
        disabled={machines.length === 0}
        onChange={(event) => {
          if (event.target.value) onSelect(event.target.value)
        }}
      >
        {machines.length === 0 && <option value="">No machines</option>}
        {machines.map((machine) => (
          <option key={machine.id} value={machine.id}>
            {machine.name} · {machine.identifier}
            {machine.status === 'offline' ? ' (offline)' : ''}
          </option>
        ))}
      </select>
    </label>
  )
}
