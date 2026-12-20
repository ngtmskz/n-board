import { STAMP_SIZE } from '../constants';
import type { BoardObject, BoxObject, ConnectorLineStyle, ConnectorObject, ConnectorSide, ImageObject, ObjectPatch, SectionObject, ShapeObject, StampObject, StickyObject, TextObject } from '../types';
import type { UndoChange } from './undo';

export interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}

export function contains(rect: Rect, px: number, py: number) {
  return px >= rect.x && px <= rect.x + rect.w && py >= rect.y && py <= rect.y + rect.h;
}

function area(r: Rect) {
  return r.w * r.h;
}

/**
 * 中心を含むセクションのうち一番内側のもの（面積が一番小さいもの。同じなら手前のもの）。
 * 付箋・テキスト・画像・セクションがどのセクションに入るかの判定に使う。exclude のセクションは選ばない。
 */
export function findParentSection(box: Rect, sections: SectionObject[], exclude?: ReadonlySet<string>): SectionObject | null {
  const cx = box.x + box.w / 2;
  const cy = box.y + box.h / 2;
  let best: SectionObject | null = null;
  for (const s of sections) {
    if (exclude?.has(s.id) || !contains(s, cx, cy)) continue;
    if (!best || area(s) < area(best) || (area(s) === area(best) && s.z > best.z)) best = s;
  }
  return best;
}

/**
 * セクションの親：中心を含み、自分より面積が大きいセクションのうち一番内側のもの。exclude（自分の子孫）は選ばない。
 * 親は必ず子より大きいので、すべてのセクションをこれで決め直しても親子が循環しない。
 */
export function findSectionParent(section: Rect, sections: SectionObject[], exclude?: ReadonlySet<string>): SectionObject | null {
  return findParentSection(section, sections.filter((s) => area(s) > area(section)), exclude);
}

/** セクションに入るもの（付箋・テキスト・画像・図形・セクション）の親のセクションの ID */
export function parentIdOf(o: BoardObject): string | null {
  return isMember(o) || o.type === 'section' ? (o.parentId ?? null) : null;
}

/** ids と、その中に入っているもの（入れ子のセクションの中身も含めてすべて）の ID */
export function withDescendants(ids: Iterable<string>, objects: Record<string, BoardObject>): Set<string> {
  const children = new Map<string, string[]>();
  for (const o of Object.values(objects)) {
    const p = parentIdOf(o);
    if (p) children.set(p, [...(children.get(p) ?? []), o.id]);
  }
  const result = new Set(ids);
  const queue = [...result];
  while (queue.length > 0) {
    for (const c of children.get(queue.pop()!) ?? []) {
      if (result.has(c)) continue;
      result.add(c);
      queue.push(c);
    }
  }
  return result;
}

/** セクションに入る付箋・テキスト・画像・図形（セクションも入れ子で入るが、親の決め方が違うので別に扱う） */
export function isMember(o: BoardObject): o is StickyObject | TextObject | ImageObject | ShapeObject {
  return o.type === 'sticky' || o.type === 'text' || o.type === 'image' || o.type === 'shape';
}

/**
 * 付箋・テキスト・画像・セクションがどのセクションに入っているかを位置から決め直し、変わるものの変更を返す。
 * objects には移動後の位置を反映しておく。onlyIds を渡したときはそのものだけ決め直す。
 */
export function membershipChanges(objects: Record<string, BoardObject>, onlyIds?: string[]): UndoChange[] {
  const sections = Object.values(objects).filter((o): o is SectionObject => o.type === 'section');
  const changes: UndoChange[] = [];
  for (const o of Object.values(objects)) {
    if (onlyIds && !onlyIds.includes(o.id)) continue;
    let parentId: string | null;
    if (isMember(o)) parentId = findParentSection(o, sections)?.id ?? null;
    // すべてのセクションを決め直すときは、親が必ず子より大きいので循環しない。一部だけのときは子孫も除く。
    else if (o.type === 'section') parentId = findSectionParent(o, sections, onlyIds ? withDescendants([o.id], objects) : undefined)?.id ?? null;
    else continue;
    const before = o.parentId ?? null;
    if (parentId !== before) changes.push({ id: o.id, before: { parentId: before }, after: { parentId } });
  }
  return changes;
}

/**
 * ids を削除するときに、消すセクションに入っていたもの（付箋・テキスト・画像・セクション）と付いていたスタンプを、
 * 残る一番近い親のセクション（なければボード）に入れ直す変更。スタンプは見た目の位置を変えない。
 */
export function reparentOnDelete(ids: string[], objects: Record<string, BoardObject>): UndoChange[] {
  const removing = new Set(ids);
  const changes: UndoChange[] = [];
  for (const id of ids) {
    if (objects[id]?.type !== 'section') continue;
    const seen = new Set<string>();
    let up = parentIdOf(objects[id]);
    while (up && removing.has(up) && !seen.has(up)) {
      seen.add(up);
      up = objects[up] ? parentIdOf(objects[up]) : null;
    }
    const parentId = up && objects[up] && !removing.has(up) ? up : null;
    const section = objects[id];
    const parent = parentId ? objects[parentId] : undefined;
    for (const o of Object.values(objects)) {
      if (removing.has(o.id)) continue;
      if (parentIdOf(o) === id) changes.push({ id: o.id, before: { parentId: id }, after: { parentId: parentId === o.id ? null : parentId } });
      else if (o.type === 'stamp' && o.targetId === id) {
        // スタンプの座標は付け先からの相対
        const x = section.x + o.x - (parent?.x ?? 0);
        const y = section.y + o.y - (parent?.y ?? 0);
        changes.push({ id: o.id, before: { x: o.x, y: o.y, targetId: id }, after: { x, y, targetId: parentId } });
      }
    }
  }
  return changes;
}

/**
 * セクションを描く順（奥から）。親のすぐ後にその子孫を描き、子を親より手前に出す。同じ親の中は z の順。
 * 親子が循環しているもの（ほかの人と同時に動かしたときなど）は最後に描く。
 */
export function sectionsInPaintOrder(sections: SectionObject[]): SectionObject[] {
  const ids = new Set(sections.map((s) => s.id));
  const children = new Map<string | null, SectionObject[]>();
  for (const s of [...sections].sort((a, b) => a.z - b.z)) {
    const key = s.parentId && s.parentId !== s.id && ids.has(s.parentId) ? s.parentId : null;
    children.set(key, [...(children.get(key) ?? []), s]);
  }
  const result: SectionObject[] = [];
  const seen = new Set<string>();
  const visit = (s: SectionObject) => {
    if (seen.has(s.id)) return;
    seen.add(s.id);
    result.push(s);
    for (const c of children.get(s.id) ?? []) visit(c);
  };
  for (const s of children.get(null) ?? []) visit(s);
  for (const s of [...sections].sort((a, b) => a.z - b.z)) visit(s);
  return result;
}

/** 一番外側のセクションから id のセクションまでの並び（入れ子の階層）。id がなければ空。 */
export function sectionPath(id: string, sections: ReadonlyMap<string, SectionObject>): SectionObject[] {
  const path: SectionObject[] = [];
  const seen = new Set<string>();
  for (let s = sections.get(id); s && !seen.has(s.id); s = s.parentId ? sections.get(s.parentId) : undefined) {
    seen.add(s.id);
    path.unshift(s);
  }
  return path;
}

/** スタンプが付箋に付く範囲：付箋の縁からこの距離までは、少し外にはみ出していても付く */
export const STAMP_ATTACH_MARGIN = 16;

/** 点から長方形までの距離（中にあれば 0） */
function distanceToRect(r: Rect, px: number, py: number) {
  const dx = Math.max(r.x - px, 0, px - (r.x + r.w));
  const dy = Math.max(r.y - py, 0, py - (r.y + r.h));
  return Math.hypot(dx, dy);
}

/**
 * スタンプを押す先（スタンプの中心の位置で決める）。
 * 1. 付箋の上なら、その付箋（重なっていれば一番手前）
 * 2. 付箋の縁から STAMP_ATTACH_MARGIN 以内なら、一番近い付箋
 * 3. どちらでもなければセクション、それもなければボード（null）
 */
export function findStampTarget(
  px: number,
  py: number,
  stickies: StickyObject[],
  sections: SectionObject[],
): StickyObject | SectionObject | null {
  const inside = stickies.filter((s) => contains(s, px, py)).sort((a, b) => b.z - a.z)[0];
  if (inside) return inside;
  let near: StickyObject | null = null;
  let nearest = STAMP_ATTACH_MARGIN;
  for (const s of stickies) {
    const d = distanceToRect(s, px, py);
    if (d <= nearest) {
      near = s;
      nearest = d;
    }
  }
  if (near) return near;
  return findParentSection({ x: px, y: py, w: 0, h: 0 }, sections);
}

/** 2つの長方形が重なっているか */
export function overlaps(a: Rect, b: Rect) {
  return a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
}

function inside(inner: Rect, outer: Rect) {
  return inner.x >= outer.x && inner.y >= outer.y && inner.x + inner.w <= outer.x + outer.w && inner.y + inner.h <= outer.y + outer.h;
}

/**
 * 付箋に付いていて、付け先の付箋も選ばれるスタンプか。付箋と一緒に動くので選択には入れない。
 * セクションに付いたスタンプはセクションを消しても残るので、一緒に消せるよう選ぶ。
 */
export function ridesWithSticky(o: BoardObject, objects: Record<string, BoardObject>, selected: ReadonlySet<string>): boolean {
  return o.type === 'stamp' && !!o.targetId && selected.has(o.targetId) && objects[o.targetId]?.type === 'sticky';
}

/** 付け先と一緒に選ばれているスタンプを除いたもの。ツールバーの種類や「1つだけ選んでいるか」の判定に使う。 */
export function withoutRidingStamps(selected: BoardObject[]): BoardObject[] {
  const ids = new Set(selected.map((o) => o.id));
  return selected.filter((o) => !(o.type === 'stamp' && o.targetId && ids.has(o.targetId)));
}

/**
 * 範囲選択の枠で選ぶもの。付箋・テキスト・スタンプは枠に少しでもかかれば選び、
 * セクションは全体が枠に入ったときだけ選ぶ（中の付箋を選びたいだけなのに、毎回セクションまで選ばれないように）。
 * 付け先の付箋も選ばれるスタンプは選ばない（ridesWithSticky）。
 */
export function marqueeHits(rect: Rect, objects: Record<string, BoardObject>): string[] {
  const hits = new Set<string>();
  for (const o of Object.values(objects)) {
    if (isBox(o) && (o.type === 'section' ? inside(o, rect) : overlaps(o, rect))) hits.add(o.id);
  }
  // 矢印は、両端がどちらも選ばれたときに選ぶ（一緒にコピー・削除できるように）
  for (const o of Object.values(objects)) {
    if (o.type === 'connector' && hits.has(o.fromId) && hits.has(o.toId)) hits.add(o.id);
  }
  for (const o of Object.values(objects)) {
    if (o.type !== 'stamp' || ridesWithSticky(o, objects, hits)) continue;
    const p = stampPosition(o, objects);
    if (p && overlaps({ x: p.x, y: p.y, w: STAMP_SIZE, h: STAMP_SIZE }, rect)) hits.add(o.id);
  }
  return [...hits];
}

/** スタンプのキャンバス上の絶対位置。押した先が消えている場合は null。 */
export function stampPosition(stamp: StampObject, objects: Record<string, BoardObject>) {
  if (!stamp.targetId) return { x: stamp.x, y: stamp.y };
  const target = objects[stamp.targetId];
  if (!target || target.type === 'stamp') return null;
  return { x: target.x + stamp.x, y: target.y + stamp.y };
}

/**
 * セクションかボードに付いたスタンプを、中心の位置にあるセクション（なければボード）に付け直す変更を返す。
 * 付箋に付いたスタンプは付箋と一緒に動くので見直さない。objects には移動後の位置を反映しておく。
 */
export function stampChanges(objects: Record<string, BoardObject>, skipIds: string[] = []): UndoChange[] {
  const secs = Object.values(objects).filter((o): o is SectionObject => o.type === 'section');
  const changes: UndoChange[] = [];
  for (const s of Object.values(objects)) {
    if (s.type !== 'stamp' || skipIds.includes(s.id)) continue;
    if (s.targetId && objects[s.targetId]?.type !== 'section') continue;
    const pos = stampPosition(s, objects);
    if (!pos) continue;
    const target = findStampTarget(pos.x + STAMP_SIZE / 2, pos.y + STAMP_SIZE / 2, [], secs);
    const targetId = target?.id ?? null;
    if (targetId === s.targetId) continue;
    const after = { x: Math.round(pos.x - (target?.x ?? 0)), y: Math.round(pos.y - (target?.y ?? 0)), targetId };
    changes.push({ id: s.id, before: { x: s.x, y: s.y, targetId: s.targetId }, after });
  }
  return changes;
}

/** 位置と大きさを持つもの（矢印でつなげるもの） */
export function isBox(o: BoardObject): o is BoxObject {
  return o.type === 'sticky' || o.type === 'section' || o.type === 'text' || o.type === 'image' || o.type === 'shape';
}

/** 矢印の端と、つないだものの縁との隙間 */
export const CONNECTOR_GAP = 6;

export interface Line {
  x1: number;
  y1: number;
  x2: number;
  y2: number;
}

/** r の中心から (tx, ty) へ向かう線が、r の縁から gap だけ外に出たところ */
function edgePoint(r: Rect, tx: number, ty: number, gap: number) {
  const cx = r.x + r.w / 2;
  const cy = r.y + r.h / 2;
  const dx = tx - cx;
  const dy = ty - cy;
  if (dx === 0 && dy === 0) return { x: cx, y: cy };
  if (outlineOf(r)) return exitPoint(r, { x: cx, y: cy }, { x: tx, y: ty }, gap);
  const sx = dx !== 0 ? (r.w / 2 + gap) / Math.abs(dx) : Infinity;
  const sy = dy !== 0 ? (r.h / 2 + gap) / Math.abs(dy) : Infinity;
  const s = Math.min(sx, sy);
  return { x: cx + dx * s, y: cy + dy * s };
}

/** ひし形・丸の図形なら、その形（四角い外枠と縁が違うもの）。それ以外は null。 */
function outlineOf(r: Rect): 'diamond' | 'ellipse' | null {
  const o = r as Partial<ShapeObject>;
  return o.type === 'shape' && (o.shape === 'diamond' || o.shape === 'ellipse') ? o.shape : null;
}

/** p がひし形・丸の内側にあるか */
function insideOutline(r: Rect, kind: 'diamond' | 'ellipse', p: Point) {
  const u = (p.x - (r.x + r.w / 2)) / (r.w / 2);
  const v = (p.y - (r.y + r.h / 2)) / (r.h / 2);
  return kind === 'diamond' ? Math.abs(u) + Math.abs(v) <= 1 : u * u + v * v <= 1;
}

/**
 * a から b への矢印の線。中心どうしを結び、それぞれの縁で止める（大きさ 0 の b は点として扱う）。
 * 2つが重なっていて線が引けないときは null。
 */
export function lineBetween(a: Rect, b: Rect): Line | null {
  const ac = { x: a.x + a.w / 2, y: a.y + a.h / 2 };
  const bc = { x: b.x + b.w / 2, y: b.y + b.h / 2 };
  const p1 = edgePoint(a, bc.x, bc.y, CONNECTOR_GAP);
  const p2 = b.w === 0 && b.h === 0 ? bc : edgePoint(b, ac.x, ac.y, CONNECTOR_GAP);
  // 縁で止めた結果、向きが逆になる（重なっている）なら描かない
  if ((p2.x - p1.x) * (bc.x - ac.x) + (p2.y - p1.y) * (bc.y - ac.y) <= 0) return null;
  return { x1: p1.x, y1: p1.y, x2: p2.x, y2: p2.y };
}

/** 矢印の線。両端のどちらかが消えている（または重なっている）ときは null。 */
export function connectorLine(c: ConnectorObject, objects: Record<string, BoardObject>): Line | null {
  const a = objects[c.fromId];
  const b = objects[c.toId];
  if (!a || !b || !isBox(a) || !isBox(b)) return null;
  return lineBetween(a, b);
}

export interface Point {
  x: number;
  y: number;
}

/** 曲がる線の角の丸み（半径） */
export const ELBOW_RADIUS = 12;

/** 長さ 0 の線分と、一直線に並んだ途中の点を除く */
function simplify(points: Point[]): Point[] {
  const out: Point[] = [];
  for (const p of points) {
    const last = out[out.length - 1];
    if (last && last.x === p.x && last.y === p.y) continue;
    const prev = out[out.length - 2];
    if (prev && last && ((prev.x === last.x && last.x === p.x) || (prev.y === last.y && last.y === p.y))) out.pop();
    out.push(p);
  }
  return out;
}

/** 辺から外へ向かう向き */
const SIDE_NORMAL: Record<ConnectorSide, Point> = {
  top: { x: 0, y: -1 },
  right: { x: 1, y: 0 },
  bottom: { x: 0, y: 1 },
  left: { x: -1, y: 0 },
};

/** 曲がる線が、つないだ辺からまっすぐ外へ出てから曲がるまでの長さ（すき間が狭いときは短くする） */
export const ELBOW_STUB = 32;

/** 自動で L 字にするのは、横にも縦にもこれより離れているとき（狭いと、相手の辺のすぐ手前で曲がって窮屈になる） */
const ELBOW_L_MIN_GAP = 40;

/** 折れる回数を減らすための重み（1回折れるごとに、この長さ分だけ遠回りとみなす） */
const ELBOW_BEND_COST = 30;

/** 自動で選ぶ辺が、相手と反対を向いているときの重み */
const ELBOW_BACKWARD_COST = 400;

const isPoint = (r: Rect) => r.w === 0 && r.h === 0;
const center = (r: Rect): Point => ({ x: r.x + r.w / 2, y: r.y + r.h / 2 });

/** 辺の真ん中（縁の上）。吸着の点を置く位置。 */
export function sideMidpoint(r: Rect, side: ConnectorSide): Point {
  const c = center(r);
  const n = SIDE_NORMAL[side];
  return { x: c.x + (n.x * r.w) / 2, y: c.y + (n.y * r.h) / 2 };
}

/**
 * 同じ2つをつなぐ矢印を平行にずらすときの情報。off はずらす量（符号つき）、
 * n・d は2つの ID の小さい方から大きい方への向き（d）と、それに直角な向き（n）。どちらも長さ 1。
 */
export interface Parallel {
  off: number;
  n: Point;
  d: Point;
}

/** 辺に沿う向き（上下の辺は横、左右の辺は縦） */
const sideTangent = (side: ConnectorSide): Point => (side === 'top' || side === 'bottom' ? { x: 1, y: 0 } : { x: 0, y: 1 });

/** 平行にずらすとき、辺の上で端をずらす量。どちら向きの矢印でも同じ側にずれるよう、2つの ID の向きを基準にする */
function alongSide(r: Rect, side: ConnectorSide, par: Parallel | undefined) {
  if (!par || par.off === 0) return 0;
  const t = sideTangent(side);
  let sgn = Math.sign(dot(par.n, t));
  if (Math.abs(dot(par.n, t)) < 0.3) sgn = Math.sign(dot(par.d, t)) || 1;
  const half = (t.x !== 0 ? r.w : r.h) / 2 - 8;
  return Math.max(-half, Math.min(half, par.off * sgn));
}

/** 両端を辺に沿ってずらす量（a は元の側、b は先の側）。同じ辺に集まる矢印の端を並べるときに使う。 */
export interface Alongs {
  a: number;
  b: number;
}

/** 矢印の端の位置：辺の真ん中（along だけ辺に沿ってずらす）から CONNECTOR_GAP だけ外 */
function sideAnchor(r: Rect, side: ConnectorSide, along = 0): Point {
  const c = center(r);
  const n = SIDE_NORMAL[side];
  const t = sideTangent(side);
  const halfN = Math.abs(n.x) * (r.w / 2) + Math.abs(n.y) * (r.h / 2);
  const halfT = Math.abs(t.x) * (r.w / 2) + Math.abs(t.y) * (r.h / 2);
  // ひし形・丸で端を辺に沿ってずらしたときは、外枠の辺ではなく形の縁に乗せる（縁から浮かないように）
  const kind = outlineOf(r);
  const k = halfT > 0 ? Math.min(1, Math.abs(along) / halfT) : 0;
  const depth = kind === 'ellipse' ? halfN * Math.sqrt(1 - k * k) : kind === 'diamond' ? halfN * (1 - k) : halfN;
  return {
    x: c.x + t.x * along + n.x * (depth + CONNECTOR_GAP),
    y: c.y + t.y * along + n.y * (depth + CONNECTOR_GAP),
  };
}

/** 線分が r の内側を通るか（縁に沿う・縁で止まるのはよい） */
function crossesRect(p: Point, q: Point, r: Rect) {
  if (isPoint(r)) return false;
  const [x1, x2] = p.x < q.x ? [p.x, q.x] : [q.x, p.x];
  const [y1, y2] = p.y < q.y ? [p.y, q.y] : [q.y, p.y];
  return x1 < r.x + r.w && x2 > r.x && y1 < r.y + r.h && y2 > r.y;
}

/** 付箋の上を通ってしまう候補の重み（ほかに候補がないときだけ選ばれる） */
const ELBOW_CROSS_COST = 100000;

/** p から n の向きにまっすぐ進んだとき、r に当たるまでの距離（当たらなければ Infinity） */
function roomAhead(p: Point, n: Point, r: Rect) {
  if (isPoint(r)) return Infinity;
  if (n.x !== 0) {
    if (p.y <= r.y || p.y >= r.y + r.h) return Infinity;
    const d = n.x > 0 ? r.x - p.x : p.x - (r.x + r.w);
    return d >= 0 ? d : Infinity;
  }
  if (p.x <= r.x || p.x >= r.x + r.w) return Infinity;
  const d = n.y > 0 ? r.y - p.y : p.y - (r.y + r.h);
  return d >= 0 ? d : Infinity;
}

const dot = (p: Point, q: Point) => p.x * q.x + p.y * q.y;
const sub = (p: Point, q: Point): Point => ({ x: p.x - q.x, y: p.y - q.y });

function routeCost(points: Point[]) {
  let len = 0;
  for (let i = 1; i < points.length; i++) len += Math.abs(points[i].x - points[i - 1].x) + Math.abs(points[i].y - points[i - 1].y);
  return len + (points.length - 2) * ELBOW_BEND_COST;
}

/**
 * a の辺 sa から、b の辺 sb（b が点なら null）へ、縦横の線分だけでつなぐ通り道と、その遠回りの度合い。
 * 両端はその辺からまっすぐ外へ少し出て（ELBOW_STUB）から曲がり、a・b の上は通らない。
 * L 字・Z 字・外側を回るコの字の候補から、短くて折れる回数の少ないものを選ぶ。候補がなければ null。
 */
function routeSides(
  a: Rect,
  sa: ConnectorSide,
  b: Rect,
  sb: ConnectorSide | null,
  par?: Parallel,
  alongs?: Alongs,
): { points: Point[]; cost: number } | null {
  const na = SIDE_NORMAL[sa];
  const nb = sb ? SIDE_NORMAL[sb] : null;
  const ps = sideAnchor(a, sa, alongs ? alongs.a : alongSide(a, sa, par));
  const pe = sb ? sideAnchor(b, sb, alongs ? alongs.b : alongSide(b, sb, par)) : center(b);
  // 向かい合っていてすき間が狭いときは、外へ出る長さを半分までに抑える（行き過ぎて戻らないように）。
  // 出た先に相手がいるときも、相手の手前までの半分に抑える（相手の中に入り込まないように）
  const ahead = dot(sub(pe, ps), na);
  const stubA = Math.min(ahead > 0 ? Math.min(ELBOW_STUB, ahead / 2) : ELBOW_STUB, roomAhead(ps, na, b) / 2);
  const back = nb ? dot(sub(ps, pe), nb) : 0;
  const stubB = nb ? Math.min(back > 0 ? Math.min(ELBOW_STUB, back / 2) : ELBOW_STUB, roomAhead(pe, nb, a) / 2) : 0;
  const s1 = { x: ps.x + na.x * stubA, y: ps.y + na.y * stubA };
  const e1 = nb ? { x: pe.x + nb.x * stubB, y: pe.y + nb.y * stubB } : pe;
  const left = Math.min(a.x, b.x) - ELBOW_STUB;
  const right = Math.max(a.x + a.w, b.x + b.w) + ELBOW_STUB;
  const top = Math.min(a.y, b.y) - ELBOW_STUB;
  const bottom = Math.max(a.y + a.h, b.y + b.h) + ELBOW_STUB;
  const mx = (s1.x + e1.x) / 2;
  const my = (s1.y + e1.y) / 2;
  // 同じ遠回りの度合いなら先の候補を選ぶ（Z 字は、間の真ん中で折れる形を優先）
  const middles: Point[][] = [
    [],
    [{ x: mx, y: s1.y }, { x: mx, y: e1.y }],
    [{ x: s1.x, y: my }, { x: e1.x, y: my }],
    [{ x: e1.x, y: s1.y }],
    [{ x: s1.x, y: e1.y }],
    ...[left, right].map((x) => [{ x, y: s1.y }, { x, y: e1.y }]),
    ...[top, bottom].map((y) => [{ x: s1.x, y }, { x: e1.x, y }]),
  ];
  let best: { points: Point[]; cost: number } | null = null;
  for (const middle of middles) {
    const inner = [s1, ...middle, e1];
    // 縦横の線分だけ
    if (inner.some((p, i) => i > 0 && p.x !== inner[i - 1].x && p.y !== inner[i - 1].y)) continue;
    // 外へ出たあと、元の辺の方へ引き返さない。入るときも、辺の内側から回り込まない
    const first = inner.find((p) => p.x !== s1.x || p.y !== s1.y);
    if (first && dot(sub(first, s1), na) < 0) continue;
    if (nb) {
      const prev = [...inner].reverse().find((p) => p.x !== e1.x || p.y !== e1.y);
      if (prev && dot(sub(e1, prev), nb) > 0) continue;
    }
    // a・b の上を通らない（どの候補も通ってしまうほど近いときは、通るものの中から選ぶ。線が消えないように）
    const crosses = inner.some((p, i) => i > 0 && (crossesRect(inner[i - 1], p, a) || crossesRect(inner[i - 1], p, b)));
    const points = simplify([ps, ...inner, pe]);
    if (points.length < 2) continue;
    const cost = routeCost(points) + (crosses ? ELBOW_CROSS_COST : 0);
    if (!best || cost < best.cost) best = { points, cost };
  }
  return best;
}

const SIDES: ConnectorSide[] = ['top', 'right', 'bottom', 'left'];

/** 両端とも自動のときの辺（位置関係で決める）。近すぎて曲がる線にしないときは null。 */
function autoSides(a: Rect, b: Rect): { sa: ConnectorSide; sb: ConnectorSide | null } | null {
  const ac = center(a);
  const bc = center(b);
  const point = isPoint(b);
  const minGap = CONNECTOR_GAP + (point ? 0 : CONNECTOR_GAP);
  const gapX = Math.max(b.x - (a.x + a.w), a.x - (b.x + b.w));
  const gapY = Math.max(b.y - (a.y + a.h), a.y - (b.y + b.h));
  const h: [ConnectorSide, ConnectorSide] = bc.x >= ac.x ? ['right', 'left'] : ['left', 'right'];
  const v: [ConnectorSide, ConnectorSide] = bc.y >= ac.y ? ['bottom', 'top'] : ['top', 'bottom'];
  const lMin = point ? minGap : ELBOW_L_MIN_GAP;
  // 斜めに離れている：大きく離れている向きに出て、先の上下（左右）の辺に入る L 字
  if (gapX > lMin && gapY > lMin) {
    if (gapX >= gapY) return { sa: h[0], sb: point ? null : v[1] };
    return { sa: v[0], sb: point ? null : h[1] };
  }
  // 片方の向きにだけ離れている（もう片方は狭い）：大きく離れている向きの、向かい合う辺どうしの Z 字
  if (Math.max(gapX, gapY) > minGap) {
    const [sa, sb] = gapX >= gapY ? h : v;
    return { sa, sb: point ? null : sb };
  }
  return null;
}

/** 自動の側の辺を、通り道が短く、相手の方を向くものから選ぶ */
function bestAutoSide(fixed: Rect, fixedSide: ConnectorSide, other: Rect, otherIsFrom: boolean, par?: Parallel): Point[] | null {
  let best: { points: Point[]; cost: number } | null = null;
  const fc = center(fixed);
  for (const side of SIDES) {
    const r = otherIsFrom ? routeSides(other, side, fixed, fixedSide, par) : routeSides(fixed, fixedSide, other, side, par);
    if (!r) continue;
    const facing = dot(sub(fc, sideMidpoint(other, side)), SIDE_NORMAL[side]) > 0;
    const cost = r.cost + (facing ? 0 : ELBOW_BACKWARD_COST);
    if (!best || cost < best.cost) best = { points: r.points, cost };
  }
  return best?.points ?? null;
}

/**
 * a から b への曲がる線（縦横の線分だけでつなぐ）。fromSide・toSide は、つなぐ辺（なければ自動）。
 * 両方とも自動のときは位置関係で辺を決める：
 * - 斜めに十分離れているとき：大きく離れている向き（横か縦）に a から出て、b の上下（または左右）の辺に入る L 字
 * - 片方の向きにだけ離れているとき：向かい合う辺から出入りし、間の真ん中で折れる Z 字（中心がそろっていれば直線）
 * - すき間がほとんどないときは直線（lineBetween）
 * 辺を決めてあるときは、その辺からまっすぐ外へ出て、必要なら a・b を回り込む。大きさ 0 の b は点として扱う。
 * par があれば、両端を辺に沿ってずらす（同じ2つをつなぐほかの矢印と重ならないように）。
 */
export function elbowRoute(
  a: Rect,
  b: Rect,
  fromSide?: ConnectorSide | null,
  toSide?: ConnectorSide | null,
  par?: Parallel,
  alongs?: Alongs,
): Point[] | null {
  const point = isPoint(b);
  const to = point ? null : (toSide ?? null);
  let points: Point[] | null = null;
  if (fromSide && (to || point)) points = routeSides(a, fromSide, b, to, par, alongs)?.points ?? null;
  else if (fromSide) points = bestAutoSide(a, fromSide, b, false, par);
  else if (to) points = bestAutoSide(b, to, a, true, par);
  else {
    const sides = autoSides(a, b);
    if (sides) points = routeSides(a, sides.sa, b, sides.sb, par)?.points ?? null;
  }
  if (points) return points;
  return straightRoute(a, b, par);
}

/** r の中にある from から to へ進んで、r の縁から gap だけ外に出たところ */
function exitPoint(r: Rect, from: Point, to: Point, gap: number): Point {
  const dx = to.x - from.x;
  const dy = to.y - from.y;
  const kind = outlineOf(r);
  // ひし形・丸は、四角い外枠の縁ではなく、形の縁で止める（外枠の縁で止めると、斜めの線が形から浮いて見える）
  const g = kind ? 0 : gap;
  const tx = dx > 0 ? (r.x + r.w + g - from.x) / dx : dx < 0 ? (r.x - g - from.x) / dx : Infinity;
  const ty = dy > 0 ? (r.y + r.h + g - from.y) / dy : dy < 0 ? (r.y - g - from.y) / dy : Infinity;
  let t = Math.max(0, Math.min(tx, ty));
  if (kind && insideOutline(r, kind, from)) {
    let lo = 0;
    let hi = t;
    for (let i = 0; i < 24; i++) {
      const mid = (lo + hi) / 2;
      if (insideOutline(r, kind, { x: from.x + dx * mid, y: from.y + dy * mid })) lo = mid;
      else hi = mid;
    }
    const len = Math.hypot(dx, dy);
    t = hi + (len > 0 ? gap / len : 0);
  }
  return { x: from.x + dx * t, y: from.y + dy * t };
}

/**
 * 直線の通り道。fromSide・toSide を決めてある側は、その辺の真ん中（の少し外）から（へ）まっすぐ結ぶ。
 * 決めていない側は、相手（決めてあればその点、なければ中心）へ向かう線が縁の少し外に出たところで止める。
 * par があれば、決めた側は辺に沿って、決めていない側は線に直角にずらす。2つが重なっていて線が引けないときは null。
 */
function straightRoute(
  a: Rect,
  b: Rect,
  par?: Parallel,
  fromSide?: ConnectorSide | null,
  toSide?: ConnectorSide | null,
  alongs?: Alongs,
): Point[] | null {
  const point = isPoint(b);
  const to = point ? null : (toSide ?? null);
  if (!fromSide && !to && (!par || par.off === 0 || point)) {
    const line = lineBetween(a, b);
    return line && [{ x: line.x1, y: line.y1 }, { x: line.x2, y: line.y2 }];
  }
  // 付箋の外までずれないよう、小さい方の付箋の半分より少し内側までに抑える
  const limit = Math.min(a.w, a.h, ...(point ? [] : [b.w, b.h])) / 2 - 8;
  const off = par ? Math.max(-limit, Math.min(limit, par.off)) : 0;
  const shift = par ? { x: par.n.x * off, y: par.n.y * off } : { x: 0, y: 0 };
  const ca = { x: center(a).x + shift.x, y: center(a).y + shift.y };
  const cb = point ? center(b) : { x: center(b).x + shift.x, y: center(b).y + shift.y };
  const fixedA = fromSide ? sideAnchor(a, fromSide, alongs ? alongs.a : alongSide(a, fromSide, par)) : null;
  const fixedB = to ? sideAnchor(b, to, alongs ? alongs.b : alongSide(b, to, par)) : null;
  const p1 = fixedA ?? exitPoint(a, ca, fixedB ?? cb, CONNECTOR_GAP);
  const p2 = fixedB ?? (point ? cb : exitPoint(b, cb, fixedA ?? ca, CONNECTOR_GAP));
  if (fixedA || fixedB) return p1.x === p2.x && p1.y === p2.y ? null : [p1, p2];
  // 縁で止めた結果、向きが逆になる（重なっている）なら描かない
  if (dot(sub(p2, p1), sub(cb, ca)) <= 0) return null;
  return [p1, p2];
}

/** a から b への矢印の通り道（折れ点の列）。線が引けないときは null。 */
export function routeBetween(
  a: Rect,
  b: Rect,
  style: ConnectorLineStyle = 'straight',
  fromSide?: ConnectorSide | null,
  toSide?: ConnectorSide | null,
  par?: Parallel,
  alongs?: Alongs,
): Point[] | null {
  if (style === 'elbow') return elbowRoute(a, b, fromSide, toSide, par, alongs);
  return straightRoute(a, b, par, fromSide, toSide, alongs);
}

/** 同じ2つをつなぐ矢印が何本かあるときの、平行にずらす間隔 */
export const PARALLEL_GAP = 28;

/**
 * 同じ2つをつなぐ矢印（向きは問わない）が2本以上あるとき、c を平行にずらす情報。1本だけなら null。
 * 「課金 →」「← 提供」のような行きと帰りの矢印が重ならないよう、PARALLEL_GAP ずつ等間隔に並べる。
 * 並び順は ID 順、ずらす向きは2つの ID の小さい方から大きい方への向きを基準にするので、
 * どちら向きの矢印でも、描くたびに入れ替わったりしない。
 * 直線は線に直角にずらし、曲がる線は両端を辺に沿ってずらす（端が付箋の縁から離れないように）。
 */
export function parallelOf(c: ConnectorObject, objects: Record<string, BoardObject>): Parallel | null {
  const siblings = Object.values(objects)
    .filter(
      (o): o is ConnectorObject =>
        o.type === 'connector' && ((o.fromId === c.fromId && o.toId === c.toId) || (o.fromId === c.toId && o.toId === c.fromId)),
    )
    .map((o) => o.id)
    .sort();
  if (siblings.length < 2) return null;
  const [pId, qId] = c.fromId < c.toId ? [c.fromId, c.toId] : [c.toId, c.fromId];
  const p = objects[pId];
  const q = objects[qId];
  if (!p || !q || !isBox(p) || !isBox(q)) return null;
  const v = sub(center(q), center(p));
  const len = Math.hypot(v.x, v.y);
  if (len === 0) return null;
  const d = { x: v.x / len, y: v.y / len };
  return { off: (siblings.indexOf(c.id) - (siblings.length - 1) / 2) * PARALLEL_GAP, n: { x: -d.y, y: d.x }, d };
}

/**
 * 同じ2つの間の矢印を並べたときに、テキストを線のどちら側に置くか（ほかの矢印と反対の外側）。
 * 並べていなければ null（線の真ん中に置く）。並べ方は connectorLayout で決める。
 */
export function connectorLabelSide(c: ConnectorObject, objects: Record<string, BoardObject>): ConnectorSide | null {
  if (objects[c.id] !== c) return null;
  connectorLayout(objects);
  return labelSideCache.get(objects)?.get(c.id) ?? null;
}

/** 同じ辺に何本かの矢印の端が集まるときの、端どうしの間隔（同じ2つをつなぐ矢印を平行に並べる間隔と同じ） */
export const PORT_GAP = PARALLEL_GAP;

/** r の縁（から CONNECTOR_GAP 外）の上の点 p が、どの辺にあるか */
export function sideOfPoint(r: Rect, p: Point): ConnectorSide {
  const d: [ConnectorSide, number][] = [
    ['left', Math.abs(p.x - (r.x - CONNECTOR_GAP))],
    ['right', Math.abs(p.x - (r.x + r.w + CONNECTOR_GAP))],
    ['top', Math.abs(p.y - (r.y - CONNECTOR_GAP))],
    ['bottom', Math.abs(p.y - (r.y + r.h + CONNECTOR_GAP))],
  ];
  return d.reduce((best, cur) => (cur[1] < best[1] ? cur : best))[0];
}

/** 並べる順番を決めるとき、端から通り道に沿ってこれだけ進んだところで、線がどこを通っているかを見る（近い順に比べる） */
const PORT_PROBES = [ELBOW_STUB * 1.5, ELBOW_STUB * 3, ELBOW_STUB * 6, ELBOW_STUB * 12];

/**
 * 辺 side についた端から通り道をたどり、決まった長さ（PORT_PROBES）だけ進んだところで、線が辺に沿ってどの位置にいるか。
 * 最後に、もう一方の端の位置も足す。並べる順番はこの値を近い方から比べて決める
 * （辺のそばで交差しないよう、相手の付箋の位置ではなく、線が実際にどちらへ向かうかで決める。
 * 最初はどちらも辺からまっすぐ出ていて同じ位置でも、少し先で上へ曲がる線を上に並べられる）。
 */
function approachKeys(route: Point[], fromEnd: boolean, side: ConnectorSide): number[] {
  const pts = fromEnd ? route : [...route].reverse();
  const t = sideTangent(side);
  const keys: number[] = [];
  let walked = 0;
  let probe = 0;
  for (let i = 1; i < pts.length && probe < PORT_PROBES.length; i++) {
    const len = Math.hypot(pts[i].x - pts[i - 1].x, pts[i].y - pts[i - 1].y);
    while (probe < PORT_PROBES.length && walked + len >= PORT_PROBES[probe]) {
      const k = len === 0 ? 0 : (PORT_PROBES[probe] - walked) / len;
      keys.push(dot({ x: pts[i - 1].x + (pts[i].x - pts[i - 1].x) * k, y: pts[i - 1].y + (pts[i].y - pts[i - 1].y) * k }, t));
      probe++;
    }
    walked += len;
  }
  keys.push(dot(pts[pts.length - 1], t));
  return keys;
}

/** 並べる順番の比べ方：approachKeys を近い方から比べ、0.5 より違えばそこで決める */
function compareKeys(p: number[], q: number[]) {
  for (let i = 0; i < Math.min(p.length, q.length); i++) {
    if (Math.abs(p[i] - q[i]) > 0.5) return p[i] - q[i];
  }
  return 0;
}

const layoutCache = new WeakMap<Record<string, BoardObject>, Map<string, Point[] | null>>();
const labelSideCache = new WeakMap<Record<string, BoardObject>, Map<string, ConnectorSide>>();

/**
 * すべての矢印の通り道。
 * 1. まずそれぞれを、つなぐ辺（決めてなければ自動）と、同じ2つをつなぐ矢印の平行のずらし（parallelOf）で描き、
 *    両端がどの辺についたかを調べる。
 * 2. 同じものの同じ辺に、2本以上の矢印の端が集まっていたら、線が辺からどちらへ向かうか（approachKeys）の順に、
 *    辺の上へ PORT_GAP ずつ並べ直す（辺の真ん中の1点に集まって重なったり、すぐそばで交差したりしないように）。
 *    同じ位置から来るもの（同じ2つの間の行きと帰りなど）は、平行のずらしの順で並べる。
 * 並べ直した端は、その辺に決めたものとして描き直す（直線で辺を決めていない側は、今までどおり相手の方へ向かう）。
 * 結果は objects ごとに覚えておく（操作パネルなどから何度呼ばれても計算は1回）。
 */
export function connectorLayout(objects: Record<string, BoardObject>): Map<string, Point[] | null> {
  const cached = layoutCache.get(objects);
  if (cached) return cached;
  const result = new Map<string, Point[] | null>();
  type End = { id: string; end: 'a' | 'b'; key: string; k1: number[]; k2: number };
  const firsts: { c: ConnectorObject; a: BoxObject; b: BoxObject; route: Point[]; sa: ConnectorSide; sb: ConnectorSide }[] = [];
  const groups = new Map<string, End[]>();
  for (const c of Object.values(objects)) {
    if (c.type !== 'connector') continue;
    const a = objects[c.fromId];
    const b = objects[c.toId];
    if (!a || !b || !isBox(a) || !isBox(b)) {
      result.set(c.id, null);
      continue;
    }
    // まずはずらさずに描き、両端がついた辺を調べる（同じ2つの間の矢印も、同じ辺に集まったときだけ下で並べる。
    // 違う辺につくなら重ならないので、ずらさない）。平行のずらし（par）は、同じ辺に並べるときの順番にだけ使う
    const par = parallelOf(c, objects) ?? undefined;
    const route = routeBetween(a, b, c.lineStyle, c.fromSide, c.toSide);
    result.set(c.id, route);
    if (!route) continue;
    const sa = sideOfPoint(a, route[0]);
    const sb = sideOfPoint(b, route[route.length - 1]);
    firsts.push({ c, a, b, route, sa, sb });
    for (const [end, box, side] of [
      ['a', a, sa],
      ['b', b, sb],
    ] as const) {
      const key = `${box.id}:${side}`;
      const list = groups.get(key) ?? [];
      // 線が辺からどちらへ向かうか（少しずつ先の位置）で並べ、同じ道すじどうしは平行のずらしの順にする
      list.push({ id: c.id, end, key, k1: approachKeys(route, end === 'a', side), k2: alongSide(box, side, par) });
      groups.set(key, list);
    }
  }
  const alongOf = new Map<string, number>();
  for (const [key, list] of groups) {
    if (list.length < 2) continue;
    const [boxId, side] = key.split(':') as [string, ConnectorSide];
    const box = objects[boxId] as BoxObject;
    const len = side === 'top' || side === 'bottom' ? box.w : box.h;
    const gap = Math.min(PORT_GAP, (len - 16) / (list.length - 1));
    list.sort((p, q) => compareKeys(p.k1, q.k1) || p.k2 - q.k2 || (p.id < q.id ? -1 : p.id > q.id ? 1 : 0));
    list.forEach((e, i) => alongOf.set(`${e.id}:${e.end}`, (i - (list.length - 1) / 2) * gap));
  }
  const labelSides = new Map<string, ConnectorSide>();
  for (const { c, a, b, sa, sb } of firsts) {
    const alongA = alongOf.get(`${c.id}:a`);
    const alongB = alongOf.get(`${c.id}:b`);
    if (alongA === undefined && alongB === undefined) continue;
    // 同じ2つの間の矢印を並べたときは、テキストを線の外側（並べてずらした向き）に置く
    if (alongA && parallelOf(c, objects)) {
      const t = sideTangent(sa);
      labelSides.set(c.id, t.x !== 0 ? (alongA < 0 ? 'left' : 'right') : alongA < 0 ? 'top' : 'bottom');
    }
    const alongs = { a: alongA ?? 0, b: alongB ?? 0 };
    // 曲がる線は、ついた辺に決めて描き直す。直線は、並べ直した側と、もともと辺を決めてあった側だけを決める
    const elbow = c.lineStyle === 'elbow';
    const fs = elbow || alongA !== undefined || c.fromSide ? sa : null;
    const ts = elbow || alongB !== undefined || c.toSide ? sb : null;
    result.set(c.id, routeBetween(a, b, c.lineStyle, fs, ts, undefined, alongs) ?? result.get(c.id) ?? null);
  }
  layoutCache.set(objects, result);
  labelSideCache.set(objects, labelSides);
  return result;
}

/** 矢印の通り道。両端のどちらかが消えている（または重なっている）ときは null。ほかの矢印との重なりを避けて並べた位置で描く（connectorLayout）。 */
export function connectorRoute(c: ConnectorObject, objects: Record<string, BoardObject>): Point[] | null {
  const layout = connectorLayout(objects);
  if (layout.has(c.id) && objects[c.id] === c) return layout.get(c.id) ?? null;
  // objects に入っていない（またはまだ反映されていない）矢印は、それだけで描く
  const a = objects[c.fromId];
  const b = objects[c.toId];
  if (!a || !b || !isBox(a) || !isBox(b)) return null;
  return routeBetween(a, b, c.lineStyle, c.fromSide, c.toSide, parallelOf(c, objects) ?? undefined);
}

/** 吸着の点（辺の真ん中）に吸い付く距離（画面上の px） */
export const SIDE_SNAP_PX = 14;

/**
 * (px, py) の近くにある、矢印でつなげるものの辺の真ん中（吸着の点）。いちばん近いものを返す。
 * 付箋の縁の少し外でも拾えるよう、boxAt とは別に探す。
 */
export function sideAt(
  px: number,
  py: number,
  objects: Record<string, BoardObject>,
  zoom: number,
  excludeId?: string,
): { id: string; side: ConnectorSide } | null {
  const reach = SIDE_SNAP_PX / zoom;
  let best: { id: string; side: ConnectorSide; d: number; z: number } | null = null;
  for (const o of Object.values(objects)) {
    if (!isConnectable(o) || o.id === excludeId) continue;
    for (const side of SIDES) {
      const m = sideMidpoint(o, side);
      const d = Math.hypot(m.x - px, m.y - py);
      if (d > reach) continue;
      if (!best || d < best.d - 0.5 || (Math.abs(d - best.d) <= 0.5 && o.z > best.z)) best = { id: o.id, side, d, z: o.z };
    }
  }
  return best && { id: best.id, side: best.side };
}

/** 矢じりが向く先（画面で見た向き）。通り道の端の線分の向きで決める。 */
export type HeadDirection = 'right' | 'left' | 'down' | 'up';

function headDirection(from: Point, to: Point): HeadDirection {
  const dx = to.x - from.x;
  const dy = to.y - from.y;
  if (Math.abs(dx) >= Math.abs(dy)) return dx >= 0 ? 'right' : 'left';
  return dy >= 0 ? 'down' : 'up';
}

/**
 * 矢印の両端の矢じりが、それぞれどちらを向くか。to は今の先（to 側）に付けたとき、from は元（from 側）に付けたとき。
 * 曲がる線では、両端の線分の向きが違うことがある（右に出て下に入る L 字なら、to は下・from は左）。
 */
export function connectorHeads(route: Point[]): { to: HeadDirection; from: HeadDirection } {
  const n = route.length;
  return { to: headDirection(route[n - 2], route[n - 1]), from: headDirection(route[1], route[0]) };
}

/** 通り道の長さのちょうど半分の位置（ラベルや操作パネルを置く） */
export function routeMidpoint(points: Point[]): Point {
  const lengths = points.slice(1).map((p, i) => Math.hypot(p.x - points[i].x, p.y - points[i].y));
  let rest = lengths.reduce((s, l) => s + l, 0) / 2;
  for (let i = 0; i < lengths.length; i++) {
    if (rest <= lengths[i]) {
      const t = lengths[i] === 0 ? 0 : rest / lengths[i];
      return { x: points[i].x + (points[i + 1].x - points[i].x) * t, y: points[i].y + (points[i + 1].y - points[i].y) * t };
    }
    rest -= lengths[i];
  }
  return points[points.length - 1];
}

/** 通り道を SVG の path にする。折れ点は角を丸める（短い線分では、線分の半分までに抑える）。 */
export function routePath(points: Point[], radius = ELBOW_RADIUS): string {
  const toward = (from: Point, to: Point, d: number) => {
    const len = Math.hypot(to.x - from.x, to.y - from.y);
    return { x: from.x + ((to.x - from.x) * d) / len, y: from.y + ((to.y - from.y) * d) / len };
  };
  let d = `M ${points[0].x} ${points[0].y}`;
  for (let i = 1; i < points.length - 1; i++) {
    const [p, c, n] = [points[i - 1], points[i], points[i + 1]];
    const r = Math.min(radius, Math.hypot(c.x - p.x, c.y - p.y) / 2, Math.hypot(n.x - c.x, n.y - c.y) / 2);
    const p1 = toward(c, p, r);
    const p2 = toward(c, n, r);
    d += ` L ${p1.x} ${p1.y} Q ${c.x} ${c.y} ${p2.x} ${p2.y}`;
  }
  const last = points[points.length - 1];
  return `${d} L ${last.x} ${last.y}`;
}

/** 両端がそろっている矢印か（片方が消えた矢印は、表示・コピー・書き出しの対象にしない） */
export function connectorAlive(c: ConnectorObject, objects: Record<string, BoardObject>) {
  const a = objects[c.fromId];
  const b = objects[c.toId];
  return !!a && !!b && isBox(a) && isBox(b);
}

/**
 * 矢印でつなげるもの（付箋・テキスト・画像）。セクションはつながない：ボードはセクションで区切って使うことが多く、
 * セクションの中の余白を押したり離したりしたときに、セクションにつながってしまうのを防ぐため。
 */
export function isConnectable(o: BoardObject): o is StickyObject | TextObject | ImageObject | ShapeObject {
  return o.type === 'sticky' || o.type === 'text' || o.type === 'image' || o.type === 'shape';
}

/** 矢印の始まり・先になるもの：その位置で一番手前に見えているもの（付箋・テキスト → 画像の順）。セクションは含めない。 */
export function boxAt(
  px: number,
  py: number,
  objects: Record<string, BoardObject>,
  excludeId?: string,
): StickyObject | TextObject | ImageObject | ShapeObject | null {
  const layer = (o: BoxObject) => (o.type === 'sticky' || o.type === 'text' || o.type === 'shape' ? 2 : 1);
  let best: StickyObject | TextObject | ImageObject | ShapeObject | null = null;
  for (const o of Object.values(objects)) {
    if (!isConnectable(o) || o.id === excludeId || !contains(o, px, py)) continue;
    if (!best || layer(o) > layer(best) || (layer(o) === layer(best) && o.z > best.z)) best = o;
  }
  return best;
}

/** 矢印を伸ばすときに、元の付箋の中心の線へ吸い付く距離（画面上の px） */
const CONNECT_ALIGN_PX = 12;

/**
 * 矢印を伸ばしている先の位置を、元の付箋の中心にそろえる。
 * Shift を押している間は真横か真下（大きく動かした方の向き）に固定し、
 * そうでなければ中心の線の近く（画面上で CONNECT_ALIGN_PX 以内）に来たときだけ吸い付かせる（⌘ / Ctrl を押している間は吸い付かない）。
 * 長い距離を引くと手がぶれやすいので、付箋を動かすときの吸着（6px）より広めにしている。
 * 何もないところで離すと、ここで決めた位置を中心に付箋ができるので、元の付箋と中心がそろって並ぶ。
 */
export function alignToSource(
  p: { x: number; y: number },
  from: { x: number; y: number; w: number; h: number },
  keys: { shiftKey: boolean; metaKey: boolean; ctrlKey: boolean },
  zoom: number,
) {
  const cx = from.x + from.w / 2;
  const cy = from.y + from.h / 2;
  if (keys.shiftKey) return Math.abs(p.x - cx) >= Math.abs(p.y - cy) ? { x: p.x, y: cy } : { x: cx, y: p.y };
  if (keys.metaKey || keys.ctrlKey) return p;
  const near = CONNECT_ALIGN_PX / zoom;
  return { x: Math.abs(p.x - cx) <= near ? cx : p.x, y: Math.abs(p.y - cy) <= near ? cy : p.y };
}

/** 矢印を伸ばして作るもの（付箋・テキスト）と、元のものとの最低限の間隔（矢印が見えるように、隣に足すときより広くする） */
export const CONNECT_MIN_GAP = 96;

/**
 * 矢印を伸ばして何もないところで離したときに作る付箋の位置。
 * 伸ばした向き（横か縦の、大きく動かした方）の手前の辺がカーソルの位置に来るように置き（付箋が元の付箋側にかぶらない）、
 * 元の付箋との間は CONNECT_MIN_GAP 以上あける。もう一方の向きは、カーソルの位置を中心にする。
 */
export function connectedStickyRect(from: Rect, p: { x: number; y: number }, w: number, h: number): Rect {
  const cx = from.x + from.w / 2;
  const cy = from.y + from.h / 2;
  const dx = p.x - cx;
  const dy = p.y - cy;
  if (Math.abs(dx) >= Math.abs(dy)) {
    const x = dx >= 0 ? Math.max(p.x, from.x + from.w + CONNECT_MIN_GAP) : Math.min(p.x - w, from.x - CONNECT_MIN_GAP - w);
    return { x: Math.round(x), y: Math.round(p.y - h / 2), w, h };
  }
  const y = dy >= 0 ? Math.max(p.y, from.y + from.h + CONNECT_MIN_GAP) : Math.min(p.y - h, from.y - CONNECT_MIN_GAP - h);
  return { x: Math.round(p.x - w / 2), y: Math.round(y), w, h };
}

/** 矢印のつなぎ元とつなぎ先を入れ替える変更（つなぐ辺も一緒に入れ替える） */
export function swapEnds(o: ConnectorObject, before: ObjectPatch, after: ObjectPatch, route: Point[], objects: Record<string, BoardObject>) {
  before.fromId = o.fromId;
  before.toId = o.toId;
  after.fromId = o.toId;
  after.toId = o.fromId;
  // 曲がる線は、今ついている辺に決めてから入れ替える。自動の辺のまま入れ替えると、
  // 「元の側から大きく離れている向きに出る」L 字の出る辺が変わり、線の形まで変わってしまうため
  const from = objects[o.fromId];
  const to = objects[o.toId];
  const elbow = o.lineStyle === 'elbow' && from && to && isBox(from) && isBox(to);
  const fromSide = elbow ? sideOfPoint(from, route[0]) : (o.fromSide ?? null);
  const toSide = elbow ? sideOfPoint(to, route[route.length - 1]) : (o.toSide ?? null);
  if (fromSide || toSide) {
    before.fromSide = o.fromSide ?? null;
    before.toSide = o.toSide ?? null;
    after.fromSide = toSide;
    after.toSide = fromSide;
  }
}

/** 端をドラッグしてつなぎ直している途中の矢印の通り道（離したらつながる先か、カーソルの位置まで） */
export function reattachRoute(
  c: ConnectorObject,
  objects: Record<string, BoardObject>,
  r: { end: 'from' | 'to'; x: number; y: number; targetId: string | null; side: ConnectorSide | null },
): Point[] | null {
  const fixedId = r.end === 'from' ? c.toId : c.fromId;
  const fixed = objects[fixedId];
  if (!fixed || !isBox(fixed)) return null;
  const target = r.targetId ? objects[r.targetId] : null;
  const moving: Rect = target && isBox(target) ? target : { x: r.x, y: r.y, w: 0, h: 0 };
  const movingSide = target ? r.side : null;
  if (r.end === 'to') return routeBetween(fixed, moving, c.lineStyle, c.fromSide, movingSide);
  // 元の側を動かしていて、つなぎ直す先が付箋などのときは、離したあとと同じ向き（つなぎ直す先 → 相手）で引く
  // （逆向きに引いて反転すると、自動の L 字の出る辺が入れ替わり、離したときに形が変わって見えるため）
  if (target) return routeBetween(moving, fixed, c.lineStyle, movingSide, c.toSide);
  // 先がカーソルの点のときだけ、相手から点へ引いて向きを戻す（大きさ 0 の点は先の側でしか扱えないため）
  const back = routeBetween(fixed, moving, c.lineStyle, c.toSide, null);
  return back && [...back].reverse();
}
