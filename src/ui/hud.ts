import type { Box, Corridors, Guidance, Hand, Mode } from '../core/types';

export interface HudFrame {
  boxes: Box[];
  target: Box | null;
  hand: Hand | null;
  corridors: Corridors | null;
}

const SIGNAL_COLOR: Record<string, string> = {
  stop: '#ff3b3b',
  right: '#4aa8ff',
  left: '#ffb020',
  aligned: '#3ddc84',
  grasp: '#3ddc84',
  clear: '#3ddc84',
  scan: '#9aa4b8',
  none: '#9aa4b8',
};

export const signalColor = (s: string) => SIGNAL_COLOR[s] ?? '#9aa4b8';

/** Draw overlay in normalized frame coordinates onto a canvas sized like the video. */
export function drawHud(
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number,
  frame: HudFrame,
  g: Guidance,
  mode: Mode
): void {
  ctx.clearRect(0, 0, w, h);
  const lw = Math.max(2, w / 220);
  ctx.lineWidth = lw;
  ctx.font = `${Math.round(w / 32)}px system-ui, sans-serif`;

  for (const b of frame.boxes) {
    ctx.strokeStyle = 'rgba(255,255,255,0.35)';
    ctx.strokeRect((b.x - b.w / 2) * w, (b.y - b.h / 2) * h, b.w * w, b.h * h);
  }

  if (mode === 'walk' && frame.corridors) {
    const c = frame.corridors;
    const vals = [c.left, c.center, c.right];
    vals.forEach((v, i) => {
      const x = (i / 3) * w;
      const barH = h * 0.06;
      ctx.fillStyle = v >= 0.78 ? 'rgba(255,59,59,0.55)' : v >= 0.45 ? 'rgba(255,176,32,0.5)' : 'rgba(61,220,132,0.35)';
      ctx.fillRect(x + 4, h - barH - 4, (w / 3) * Math.max(0.05, v) - 8, barH);
    });
  }

  const color = signalColor(g.signal);
  if (frame.target) {
    const t = frame.target;
    ctx.strokeStyle = color;
    ctx.lineWidth = lw * 2;
    ctx.setLineDash(t.tentative ? [lw * 4, lw * 3] : []);
    ctx.strokeRect((t.x - t.w / 2) * w, (t.y - t.h / 2) * h, t.w * w, t.h * h);
    ctx.setLineDash([]);
    ctx.fillStyle = color;
    ctx.fillText(t.tentative ? `${t.label}?` : t.label, (t.x - t.w / 2) * w, (t.y - t.h / 2) * h - lw * 2);
  }

  if (mode === 'reach') {
    const ref = frame.hand ?? { x: 0.5, y: 0.5 };
    ctx.strokeStyle = frame.hand ? '#ffffff' : 'rgba(255,255,255,0.6)';
    ctx.lineWidth = lw;
    ctx.beginPath();
    ctx.arc(ref.x * w, ref.y * h, w * 0.03, 0, Math.PI * 2);
    ctx.moveTo(ref.x * w - w * 0.05, ref.y * h);
    ctx.lineTo(ref.x * w + w * 0.05, ref.y * h);
    ctx.moveTo(ref.x * w, ref.y * h - w * 0.05);
    ctx.lineTo(ref.x * w, ref.y * h + w * 0.05);
    ctx.stroke();
    if (frame.target) {
      ctx.strokeStyle = color;
      ctx.setLineDash([lw * 3, lw * 3]);
      ctx.beginPath();
      ctx.moveTo(ref.x * w, ref.y * h);
      ctx.lineTo(frame.target.x * w, frame.target.y * h);
      ctx.stroke();
      ctx.setLineDash([]);
    }
  }

  if (g.signal === 'stop') {
    ctx.strokeStyle = 'rgba(255,59,59,0.9)';
    ctx.lineWidth = lw * 6;
    ctx.strokeRect(0, 0, w, h);
  }
}
