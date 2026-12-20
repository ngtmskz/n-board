// 図形の形を SVG で描く（ボードの図形・置く前のプレビュー・ツールバーのアイコンで使う）
import type { ShapeKind } from '../types';

/** 図形の形（外枠いっぱいに描く。線が欠けないよう、線の太さの半分だけ内側に描く） */
export function ShapeOutline({
  shape,
  w,
  h,
  fill,
  stroke,
  strokeWidth = 2,
  className = 'shape-outline',
}: {
  shape: ShapeKind;
  w: number;
  h: number;
  fill: string;
  stroke: string;
  strokeWidth?: number;
  className?: string;
}) {
  const sw = strokeWidth;
  const i = sw / 2;
  const common = { fill, stroke, strokeWidth: sw, strokeLinejoin: 'round' as const };
  return (
    <svg className={className} width={w} height={h} viewBox={`0 0 ${w} ${h}`} aria-hidden="true">
      {shape === 'rect' && <rect x={i} y={i} width={w - sw} height={h - sw} rx={Math.min(4, Math.min(w, h) * 0.08)} {...common} />}
      {shape === 'rounded' && <rect x={i} y={i} width={w - sw} height={h - sw} rx={Math.min(w, h) / 2 - i} {...common} />}
      {shape === 'diamond' && <polygon points={`${w / 2},${i} ${w - i},${h / 2} ${w / 2},${h - i} ${i},${h / 2}`} {...common} />}
      {shape === 'ellipse' && <ellipse cx={w / 2} cy={h / 2} rx={w / 2 - i} ry={h / 2 - i} {...common} />}
    </svg>
  );
}
