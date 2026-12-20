// 矢印の向きの入れ替え・つなぎ直しで、線の形が変わらないことのテスト（エミュレーター不要）
import { describe, expect, it } from 'vitest';
import { connectorRoute, reattachRoute, swapEnds } from '../src/board/geometry';
import type { BoardObject, ConnectorObject, ObjectPatch } from '../src/types';

const base = (id: string, x: number, y: number) => ({
  id,
  x,
  y,
  z: 1,
  createdBy: { uid: 'u', name: 'u', photoURL: null },
  createdAt: null,
  updatedBy: 'u',
  updatedAt: null,
  deleted: false,
  locked: false,
});
const sticky = (id: string, x: number, y: number) =>
  ({ ...base(id, x, y), type: 'sticky', w: 100, h: 100, text: '', color: 'yellow', parentId: null }) as BoardObject;
const arrow = (id: string, fromId: string, toId: string, extra: Partial<ConnectorObject> = {}) =>
  ({ ...base(id, 0, 0), type: 'connector', fromId, toId, label: '', lineStyle: 'elbow', ...extra }) as BoardObject;

describe('向きの入れ替え', () => {
  // A の右から出て、右下の B の上に入る自動の L 字
  const objects: Record<string, BoardObject> = { a: sticky('a', 0, 0), b: sticky('b', 400, 300), ab: arrow('ab', 'a', 'b') };

  it('自動の辺の曲がる線でも、入れ替えたあとに線の形が変わらない（矢じりだけ反対の端に移る）', () => {
    const c = objects.ab as ConnectorObject;
    const route = connectorRoute(c, objects)!;
    const before: ObjectPatch = {};
    const after: ObjectPatch = {};
    swapEnds(c, before, after, route, objects);
    expect(after).toMatchObject({ fromId: 'b', toId: 'a', fromSide: 'top', toSide: 'right' });
    const swapped = { ...c, ...after } as ConnectorObject;
    const next = { ...objects, ab: swapped };
    expect(connectorRoute(swapped, next)).toEqual([...route].reverse());
    // 元に戻すと、辺を決めていない状態に戻る
    expect(before).toMatchObject({ fromId: 'a', toId: 'b', fromSide: null, toSide: null });
  });

  it('直線は、辺を決めていなければそのまま入れ替える', () => {
    const c = { ...(objects.ab as ConnectorObject), lineStyle: undefined };
    const after: ObjectPatch = {};
    swapEnds(c, {}, after, connectorRoute(c, { ...objects, ab: c })!, objects);
    expect(after).toEqual({ fromId: 'b', toId: 'a' });
  });
});

describe('元の端のつなぎ直し', () => {
  // B → A の矢印の元の端（B）を、左下の C の真ん中（辺は自動）へつなぎ直す
  const objects: Record<string, BoardObject> = {
    a: sticky('a', 400, 0),
    b: sticky('b', 400, 400),
    c: sticky('c', 0, 300),
    ba: arrow('ba', 'b', 'a'),
  };

  it('ドラッグ中の線が、離したあとの線と同じ形になる', () => {
    const c = objects.ba as ConnectorObject;
    const dragging = reattachRoute(c, objects, { end: 'from', x: 50, y: 350, targetId: 'c', side: null });
    const committed = { ...c, fromId: 'c', fromSide: null } as ConnectorObject;
    expect(dragging).toEqual(connectorRoute(committed, { ...objects, ba: committed }));
  });
});
