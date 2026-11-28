import type { Hazard } from '../core/types';

export interface SimState {
  enabled: boolean;
  left: number;
  center: number;
  right: number;
  hazard: Hazard | '';
  targetVisible: boolean;
  targetX: number;
  targetY: number;
  targetSize: number;
  handVisible: boolean;
  handX: number;
  handY: number;
}

export const DEFAULT_SIM: SimState = {
  enabled: false,
  left: 0.1,
  center: 0.1,
  right: 0.1,
  hazard: '',
  targetVisible: true,
  targetX: 0.75,
  targetY: 0.5,
  targetSize: 0.15,
  handVisible: true,
  handX: 0.4,
  handY: 0.7,
};

interface Props {
  open: boolean;
  sim: SimState;
  onSim: (s: SimState) => void;
  onCommand: (text: string) => void;
  onClose: () => void;
  modelState: string;
  speechSupported: boolean;
  vibrateSupported: boolean;
}

function Slider({ label, value, onChange }: { label: string; value: number; onChange: (v: number) => void }) {
  return (
    <label className="dev-row">
      <span>
        {label} <b>{value.toFixed(2)}</b>
      </span>
      <input type="range" min={0} max={1} step={0.01} value={value} onChange={(e) => onChange(Number(e.target.value))} />
    </label>
  );
}

/** Sighted helper / developer panel. Not needed by the blind user. */
export function DevPanel({ open, sim, onSim, onCommand, onClose, modelState, speechSupported, vibrateSupported }: Props) {
  if (!open) return null;
  const set = (patch: Partial<SimState>) => onSim({ ...sim, ...patch });

  return (
    <aside className="dev" onTouchStart={(e) => e.stopPropagation()} onTouchEnd={(e) => e.stopPropagation()}>
      <header>
        <h2>Helper panel</h2>
        <button onClick={onClose} aria-label="Close helper panel">
          ✕
        </button>
      </header>

      <p className="dev-status">
        Models: <b>{modelState}</b> · Voice: <b>{speechSupported ? 'yes' : 'no'}</b> · Vibration API:{' '}
        <b>{vibrateSupported ? 'yes' : 'no (iPhone uses sound)'}</b>
      </p>

      <form
        className="dev-command"
        onSubmit={(e) => {
          e.preventDefault();
          const input = e.currentTarget.elements.namedItem('cmd') as HTMLInputElement;
          onCommand(input.value);
          input.value = '';
        }}
      >
        <input name="cmd" placeholder='Type a command, e.g. "find my keys"' autoComplete="off" />
        <button type="submit">Send</button>
      </form>

      <label className="dev-row dev-toggle">
        <input type="checkbox" checked={sim.enabled} onChange={(e) => set({ enabled: e.target.checked })} />
        <span>Simulate camera input</span>
      </label>

      {sim.enabled && (
        <>
          <h3>Walking</h3>
          <Slider label="Left obstacle" value={sim.left} onChange={(left) => set({ left })} />
          <Slider label="Centre obstacle" value={sim.center} onChange={(center) => set({ center })} />
          <Slider label="Right obstacle" value={sim.right} onChange={(right) => set({ right })} />
          <label className="dev-row">
            <span>Hazard</span>
            <select value={sim.hazard} onChange={(e) => set({ hazard: e.target.value as SimState['hazard'] })}>
              <option value="">None</option>
              <option value="wall">Wall</option>
              <option value="drop-off">Drop-off / hole</option>
              <option value="traffic">Traffic</option>
            </select>
          </label>

          <h3>Reaching</h3>
          <label className="dev-row dev-toggle">
            <input type="checkbox" checked={sim.targetVisible} onChange={(e) => set({ targetVisible: e.target.checked })} />
            <span>Target visible</span>
          </label>
          <Slider label="Target X" value={sim.targetX} onChange={(targetX) => set({ targetX })} />
          <Slider label="Target Y" value={sim.targetY} onChange={(targetY) => set({ targetY })} />
          <Slider label="Target size" value={sim.targetSize} onChange={(targetSize) => set({ targetSize })} />
          <label className="dev-row dev-toggle">
            <input type="checkbox" checked={sim.handVisible} onChange={(e) => set({ handVisible: e.target.checked })} />
            <span>Hand visible</span>
          </label>
          <Slider label="Hand X" value={sim.handX} onChange={(handX) => set({ handX })} />
          <Slider label="Hand Y" value={sim.handY} onChange={(handY) => set({ handY })} />
        </>
      )}
    </aside>
  );
}
