/**
 * Procedural avatars: six shapes x six colours. The same geometry draws in Phaser (scenes) and
 * as inline SVG (DOM dialogs), so the picker and the game always match.
 */
import type * as Phaser from 'phaser';
import { AVATAR_COLORS, cssColor } from '../config/palette';
import type { Avatar, AvatarShape } from '../logic/profile';

export interface Point {
  readonly x: number;
  readonly y: number;
}

function regular(
  n: number,
  cx: number,
  cy: number,
  r: number,
  rotation: number,
  inner = 0,
): Point[] {
  const points: Point[] = [];
  const count = inner > 0 ? n * 2 : n;
  for (let i = 0; i < count; i++) {
    const radius = inner > 0 && i % 2 === 1 ? inner : r;
    const a = rotation + (i * Math.PI * 2) / count;
    points.push({ x: cx + Math.cos(a) * radius, y: cy + Math.sin(a) * radius });
  }
  return points;
}

/** Outline points for polygon shapes; null for the circle. */
export function avatarPoints(
  shape: AvatarShape,
  cx: number,
  cy: number,
  r: number,
): Point[] | null {
  const up = -Math.PI / 2;
  switch (shape) {
    case 'circle':
      return null;
    case 'square':
      return regular(4, cx, cy, r * 1.05, Math.PI / 4);
    case 'diamond':
      return regular(4, cx, cy, r * 1.1, up);
    case 'triangle':
      return regular(3, cx, cy + r * 0.15, r * 1.15, up);
    case 'hexagon':
      return regular(6, cx, cy, r, 0);
    case 'star':
      return regular(5, cx, cy, r * 1.1, up, r * 0.5);
  }
}

export function avatarColor(avatar: Avatar): number {
  return AVATAR_COLORS[avatar.color] ?? AVATAR_COLORS[0] ?? 0xffffff;
}

export function drawAvatar(
  g: Phaser.GameObjects.Graphics,
  avatar: Avatar,
  cx: number,
  cy: number,
  r: number,
  edge: number,
): void {
  const color = avatarColor(avatar);
  const points = avatarPoints(avatar.shape, cx, cy, r);
  const stroke = Math.max(1.5, r * 0.12);
  if (points === null) {
    g.fillStyle(color, 1).fillCircle(cx, cy, r);
    g.lineStyle(stroke, edge, 1).strokeCircle(cx, cy, r);
    return;
  }
  g.fillStyle(color, 1).fillPoints(
    points.map((p) => ({ x: p.x, y: p.y })),
    true,
  );
  g.lineStyle(stroke, edge, 1).strokePoints(
    points.map((p) => ({ x: p.x, y: p.y })),
    true,
    true,
  );
}

export function avatarSvg(avatar: Avatar, size: number): string {
  const c = size / 2;
  const r = size * 0.36;
  const fill = cssColor(avatarColor(avatar));
  const points = avatarPoints(avatar.shape, c, c, r);
  const shape =
    points === null
      ? `<circle cx="${c}" cy="${c}" r="${r}"/>`
      : `<polygon points="${points.map((p) => `${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(' ')}"/>`;
  return `<svg viewBox="0 0 ${size} ${size}" width="${size}" height="${size}" aria-hidden="true"><g fill="${fill}" stroke="#1a1206" stroke-width="${(r * 0.12).toFixed(1)}" stroke-linejoin="round">${shape}</g></svg>`;
}
