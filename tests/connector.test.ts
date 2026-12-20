// 矢印の位置と範囲選択のテスト（エミュレーター不要）
import { describe, expect, it } from 'vitest';
import { alignToSource, boxAt, CONNECT_MIN_GAP, connectorHeads, connectedStickyRect, connectorLabelSide, CONNECTOR_GAP, connectorLine, connectorRoute, ELBOW_STUB, elbowRoute, lineBetween, marqueeHits, PARALLEL_GAP, PORT_GAP, routeMidpoint, routePath, sideAt } from '../src/board/geometry';
import type { BoardObject, ConnectorObject } from '../src/types';

const base = (id: string, x: number, y: number, z = 1) => ({
  id,
  x,
  y,
  z,
  createdBy: { uid: 'u', name: 'u', photoURL: null },
  createdAt: null,
  updatedBy: 'u',
  updatedAt: null,
  deleted: false,
  locked: false,
});

const objects: Record<string, BoardObject> = Object.fromEntries(
  (
    [
      { ...base('sec', 0, 0), type: 'section', w: 1000, h: 400, title: '', color: 'gray' },
      { ...base('a', 0, 0, 2), type: 'sticky', w: 100, h: 100, text: '', color: 'yellow', parentId: 'sec' },
      { ...base('b', 300, 0, 3), type: 'sticky', w: 100, h: 100, text: '', color: 'yellow', parentId: 'sec' },
      { ...base('ab', 0, 0, 4), type: 'connector', fromId: 'a', toId: 'b', label: '' },
      { ...base('gone', 0, 0, 5), type: 'connector', fromId: 'a', toId: 'deleted', label: '' },
    ] as BoardObject[]
  ).map((o) => [o.id, o]),
);

describe('矢印の線', () => {
  it('中心どうしを結び、それぞれの縁の少し外で止める', () => {
    expect(connectorLine(objects.ab as never, objects)).toEqual({
      x1: 100 + CONNECTOR_GAP,
      y1: 50,
      x2: 300 - CONNECTOR_GAP,
      y2: 50,
    });
  });

  it('片方の端が消えていれば描かない', () => {
    expect(connectorLine(objects.gone as never, objects)).toBeNull();
  });

  it('2つが重なっていて線が引けないときは描かない', () => {
    expect(lineBetween({ x: 0, y: 0, w: 100, h: 100 }, { x: 50, y: 0, w: 100, h: 100 })).toBeNull();
  });

  it('大きさ 0 の先（伸ばしている途中のカーソル）には、その点まで引く', () => {
    expect(lineBetween({ x: 0, y: 0, w: 100, h: 100 }, { x: 50, y: 300, w: 0, h: 0 })).toEqual({
      x1: 50,
      y1: 100 + CONNECTOR_GAP,
      x2: 50,
      y2: 300,
    });
  });
});

describe('曲がる線', () => {
  const a = { x: 0, y: 0, w: 100, h: 100 };

  it('横に並んでいれば向かい合う辺から出入りし、間の真ん中で折れる', () => {
    expect(elbowRoute(a, { x: 300, y: 80, w: 100, h: 100 })).toEqual([
      { x: 100 + CONNECTOR_GAP, y: 50 },
      { x: 200, y: 50 },
      { x: 200, y: 130 },
      { x: 300 - CONNECTOR_GAP, y: 130 },
    ]);
  });

  it('縦に並んでいれば上下の辺から出入りする', () => {
    expect(elbowRoute(a, { x: 60, y: 300, w: 100, h: 100 })).toEqual([
      { x: 50, y: 100 + CONNECTOR_GAP },
      { x: 50, y: 200 },
      { x: 110, y: 200 },
      { x: 110, y: 300 - CONNECTOR_GAP },
    ]);
  });

  it('中心がそろっていれば直線になる', () => {
    expect(connectorRoute({ ...(objects.ab as ConnectorObject), lineStyle: 'elbow' }, objects)).toEqual([
      { x: 100 + CONNECTOR_GAP, y: 50 },
      { x: 300 - CONNECTOR_GAP, y: 50 },
    ]);
  });

  it('斜めに離れていれば、大きく離れている向きに出て、先の上下の辺に入る L 字', () => {
    expect(elbowRoute(a, { x: 400, y: 200, w: 100, h: 100 })).toEqual([
      { x: 100 + CONNECTOR_GAP, y: 50 },
      { x: 450, y: 50 },
      { x: 450, y: 200 - CONNECTOR_GAP },
    ]);
    // 左上へ向かうときも同じ
    expect(elbowRoute({ x: 400, y: 200, w: 100, h: 100 }, a)).toEqual([
      { x: 400 - CONNECTOR_GAP, y: 250 },
      { x: 50, y: 250 },
      { x: 50, y: 100 + CONNECTOR_GAP },
    ]);
  });

  it('重なっていれば描かない', () => {
    expect(elbowRoute(a, { x: 50, y: 0, w: 100, h: 100 })).toBeNull();
  });

  it('大きさ 0 の先（伸ばしている途中のカーソル）には、その点まで引く', () => {
    expect(elbowRoute(a, { x: 300, y: 400, w: 0, h: 0 })).toEqual([
      { x: 50, y: 100 + CONNECTOR_GAP },
      { x: 50, y: 400 },
      { x: 300, y: 400 },
    ]);
  });

  it('片方の向きのすき間が狭いときは、窮屈な L 字にせず、大きく離れている向きの Z 字にする', () => {
    // 横のすき間 15、縦のすき間 120（左下の付箋から右上の付箋へ）
    expect(elbowRoute(a, { x: 115, y: -220, w: 100, h: 100 })).toEqual([
      { x: 50, y: -CONNECTOR_GAP },
      { x: 50, y: -60 },
      { x: 165, y: -60 },
      { x: 165, y: -120 + CONNECTOR_GAP },
    ]);
  });

  it('ラベルは通り道の長さの半分の位置に置く', () => {
    expect(routeMidpoint([{ x: 0, y: 0 }, { x: 100, y: 0 }, { x: 100, y: 300 }])).toEqual({ x: 100, y: 100 });
  });

  it('折れ点の角を丸める（短い線分では半分までに抑える）', () => {
    expect(routePath([{ x: 0, y: 0 }, { x: 100, y: 0 }, { x: 100, y: 10 }])).toBe('M 0 0 L 95 0 Q 100 0 100 5 L 100 10');
  });
});

describe('つなぐ先', () => {
  it('付箋の上ならその付箋。元の付箋とセクション（中の余白）は除く', () => {
    expect(boxAt(350, 50, objects)?.id).toBe('b');
    expect(boxAt(50, 50, objects, 'a')).toBeNull();
    expect(boxAt(2000, 2000, objects)).toBeNull();
  });
});

describe('範囲選択', () => {
  it('両端がどちらも選ばれたときだけ、矢印も選ぶ', () => {
    expect(marqueeHits({ x: -10, y: -10, w: 420, h: 120 }, objects).sort()).toEqual(['a', 'ab', 'b']);
    expect(marqueeHits({ x: -10, y: -10, w: 50, h: 50 }, objects)).toEqual(['a']);
  });
});

describe('矢印を伸ばす先をそろえる', () => {
  const from = { x: 0, y: 0, w: 100, h: 100 };
  const keys = { shiftKey: false, metaKey: false, ctrlKey: false };

  it('Shift を押している間は、大きく動かした方の向きに固定する', () => {
    expect(alignToSource({ x: 400, y: 120 }, from, { ...keys, shiftKey: true }, 1)).toEqual({ x: 400, y: 50 });
    expect(alignToSource({ x: 90, y: 400 }, from, { ...keys, shiftKey: true }, 1)).toEqual({ x: 50, y: 400 });
  });

  it('中心の線の近くなら吸い付き、離れていればそのまま。縮小しているときは画面上の距離で決める', () => {
    expect(alignToSource({ x: 400, y: 60 }, from, keys, 1)).toEqual({ x: 400, y: 50 });
    expect(alignToSource({ x: 400, y: 80 }, from, keys, 1)).toEqual({ x: 400, y: 80 });
    expect(alignToSource({ x: 400, y: 70 }, from, keys, 0.5)).toEqual({ x: 400, y: 50 });
  });

  it('⌘ / Ctrl を押している間は吸い付かない', () => {
    expect(alignToSource({ x: 400, y: 55 }, from, { ...keys, metaKey: true }, 1)).toEqual({ x: 400, y: 55 });
  });
});

describe('矢印を伸ばして作る付箋の位置', () => {
  const from = { x: 0, y: 0, w: 100, h: 100 };

  it('伸ばした向きの手前の辺をカーソルの位置に置く', () => {
    expect(connectedStickyRect(from, { x: 400, y: 50 }, 100, 100)).toEqual({ x: 400, y: 0, w: 100, h: 100 });
    expect(connectedStickyRect(from, { x: 50, y: 500 }, 100, 100)).toEqual({ x: 0, y: 500, w: 100, h: 100 });
    expect(connectedStickyRect(from, { x: -400, y: 50 }, 100, 100)).toEqual({ x: -500, y: 0, w: 100, h: 100 });
  });

  it('元の付箋の近くで離しても、矢印が見えるだけの間隔をあける', () => {
    expect(connectedStickyRect(from, { x: 130, y: 50 }, 100, 100).x).toBe(100 + CONNECT_MIN_GAP);
    expect(connectedStickyRect(from, { x: 50, y: -20 }, 100, 100).y).toBe(-CONNECT_MIN_GAP - 100);
  });
});


describe('つなぐ辺を決めた曲がる線', () => {
  const a = { x: 0, y: 0, w: 100, h: 100 };
  const segmentsCross = (route: { x: number; y: number }[], r: typeof a) =>
    route.some((p, i) => {
      if (i === 0) return false;
      const q = route[i - 1];
      return Math.min(p.x, q.x) < r.x + r.w && Math.max(p.x, q.x) > r.x && Math.min(p.y, q.y) < r.y + r.h && Math.max(p.y, q.y) > r.y;
    });

  it('決めた辺からまっすぐ外へ出て、決めた辺に入る', () => {
    const b = { x: 300, y: 200, w: 100, h: 100 };
    const route = elbowRoute(a, b, 'bottom', 'left')!;
    expect(route[0]).toEqual({ x: 50, y: 100 + CONNECTOR_GAP });
    expect(route[1].x).toBe(50);
    expect(route[route.length - 1]).toEqual({ x: 300 - CONNECTOR_GAP, y: 250 });
    expect(route[route.length - 2].y).toBe(250);
  });

  it('相手が反対側にいるときは、付箋の上を通らずに回り込む', () => {
    const b = { x: -300, y: 0, w: 100, h: 100 };
    const route = elbowRoute(a, b, 'right', 'left')!;
    expect(route[0]).toEqual({ x: 100 + CONNECTOR_GAP, y: 50 });
    expect(route[1].x).toBeGreaterThanOrEqual(100 + CONNECTOR_GAP + ELBOW_STUB);
    expect(route[route.length - 1]).toEqual({ x: -300 - CONNECTOR_GAP, y: 50 });
    expect(route[route.length - 2].x).toBeLessThanOrEqual(-300 - CONNECTOR_GAP - ELBOW_STUB);
    expect(segmentsCross(route, a)).toBe(false);
    expect(segmentsCross(route, b)).toBe(false);
  });

  it('すぐ隣の付箋の辺へつなぐときも、相手の中に入り込まずに線を描く', () => {
    // 右の辺から、10 だけ離れて右隣にある付箋の上の辺へ
    const b = { x: 110, y: -30, w: 100, h: 100 };
    const route = elbowRoute(a, b, 'right', 'top')!;
    expect(route[0]).toEqual({ x: 100 + CONNECTOR_GAP, y: 50 });
    expect(route[route.length - 1]).toEqual({ x: 160, y: -30 - CONNECTOR_GAP });
    expect(segmentsCross(route, a)).toBe(false);
    expect(segmentsCross(route, b)).toBe(false);
  });

  it('片方だけ決めたときは、もう片方を相手の方を向く辺から選ぶ', () => {
    const route = elbowRoute(a, { x: 300, y: 0, w: 100, h: 100 }, 'bottom', null)!;
    expect(route[0]).toEqual({ x: 50, y: 100 + CONNECTOR_GAP });
    expect(route[route.length - 1]).toEqual({ x: 300 - CONNECTOR_GAP, y: 50 });
  });

  it('伸ばしている途中（先が点）でも、決めた辺から出る', () => {
    const route = elbowRoute(a, { x: 50, y: 300, w: 0, h: 0 }, 'right', null)!;
    expect(route[0]).toEqual({ x: 100 + CONNECTOR_GAP, y: 50 });
    expect(route[route.length - 1]).toEqual({ x: 50, y: 300 });
    expect(segmentsCross(route, a)).toBe(false);
  });

  it('保存した辺を使って描く', () => {
    const c = { ...(objects.ab as ConnectorObject), lineStyle: 'elbow' as const, fromSide: 'top' as const, toSide: 'top' as const };
    const route = connectorRoute(c, objects)!;
    expect(route[0]).toEqual({ x: 50, y: -CONNECTOR_GAP });
    expect(route[route.length - 1]).toEqual({ x: 350, y: -CONNECTOR_GAP });
  });

  it('直線でも、決めた辺の真ん中どうしをまっすぐ結ぶ', () => {
    const c = { ...(objects.ab as ConnectorObject), fromSide: 'top' as const, toSide: 'bottom' as const };
    expect(connectorRoute(c, objects)).toEqual([
      { x: 50, y: -CONNECTOR_GAP },
      { x: 350, y: 100 + CONNECTOR_GAP },
    ]);
  });

  it('直線で片方だけ決めたときは、決めていない側は相手の点へ向かう線を縁の少し外で止める', () => {
    const c = { ...(objects.ab as ConnectorObject), toSide: 'top' as const };
    const route = connectorRoute(c, objects)!;
    expect(route[1]).toEqual({ x: 350, y: -CONNECTOR_GAP });
    // a の中心から、b の上の点へ向かう線が、a の右の縁の少し外に出たところ
    expect(route[0].x).toBeCloseTo(100 + CONNECTOR_GAP);
    expect(route[0].y).toBeLessThan(50);
  });
});

describe('吸着の点', () => {
  it('辺の真ん中の近くなら、そのものと辺を返す（拡大率で届く距離が変わる）', () => {
    expect(sideAt(108, 52, objects, 1)).toEqual({ id: 'a', side: 'right' });
    expect(sideAt(50, -10, objects, 1)).toEqual({ id: 'a', side: 'top' });
    expect(sideAt(130, 50, objects, 1)).toBeNull();
    expect(sideAt(130, 50, objects, 0.4)).toEqual({ id: 'a', side: 'right' });
  });

  it('除くものの点は拾わない', () => {
    expect(sideAt(108, 52, objects, 1, 'a')).toBeNull();
  });
});

describe('矢じりの向き（画面で見たまま）', () => {
  it('直線では、先の端と元の端は反対を向く', () => {
    expect(connectorHeads([{ x: 0, y: 0 }, { x: 100, y: 20 }])).toEqual({ to: 'right', from: 'left' });
    expect(connectorHeads([{ x: 0, y: 100 }, { x: 20, y: 0 }])).toEqual({ to: 'up', from: 'down' });
  });

  it('曲がる線では、両端の線分の向きで決める（右に出て下に入る L 字なら、先は下・元は左）', () => {
    expect(connectorHeads([{ x: 106, y: 50 }, { x: 450, y: 50 }, { x: 450, y: 194 }])).toEqual({ to: 'down', from: 'left' });
  });
});

describe('同じ2つをつなぐ行きと帰りの矢印', () => {
  // a（左）と b（右）の間に、a → b と b → a の2本
  const pair: Record<string, BoardObject> = {
    ...objects,
    ab: { ...(objects.ab as ConnectorObject), label: '課金' },
    ba: { ...(objects.ab as ConnectorObject), id: 'ba', fromId: 'b', toId: 'a', label: '提供' },
  };

  it('重ならないよう、線に直角に等間隔でずらす（直線）', () => {
    const go = connectorRoute(pair.ab as ConnectorObject, pair)!;
    const back = connectorRoute(pair.ba as ConnectorObject, pair)!;
    expect(go).toEqual([
      { x: 100 + CONNECTOR_GAP, y: 50 - PARALLEL_GAP / 2 },
      { x: 300 - CONNECTOR_GAP, y: 50 - PARALLEL_GAP / 2 },
    ]);
    expect(back).toEqual([
      { x: 300 - CONNECTOR_GAP, y: 50 + PARALLEL_GAP / 2 },
      { x: 100 + CONNECTOR_GAP, y: 50 + PARALLEL_GAP / 2 },
    ]);
  });

  it('曲がる線でも同じようにずらす', () => {
    const elbow: Record<string, BoardObject> = {
      ...pair,
      ab: { ...(pair.ab as ConnectorObject), lineStyle: 'elbow' as const },
      ba: { ...(pair.ba as ConnectorObject), lineStyle: 'elbow' as const },
    };
    const ys = ['ab', 'ba'].map((id) => connectorRoute(elbow[id] as ConnectorObject, elbow)![0].y);
    expect(ys).toEqual([50 - PARALLEL_GAP / 2, 50 + PARALLEL_GAP / 2]);
  });

  it('テキストは、それぞれ線の外側に置く', () => {
    expect(connectorLabelSide(pair.ab as ConnectorObject, pair)).toBe('top');
    expect(connectorLabelSide(pair.ba as ConnectorObject, pair)).toBe('bottom');
  });

  it('曲がる線は両端を辺に沿ってずらし、付箋の縁から離さない（斜めに並んだ2つでも）', () => {
    // c（左上）と d（右下）を、斜めの直線と、下の辺 → 左の辺の曲がる線でつなぐ
    const diag: Record<string, BoardObject> = {
      c: { ...(objects.a as BoardObject), id: 'c', x: 0, y: 0 } as BoardObject,
      d: { ...(objects.a as BoardObject), id: 'd', x: 300, y: 250 } as BoardObject,
      cd1: { ...(objects.ab as ConnectorObject), id: 'cd1', fromId: 'c', toId: 'd', bothEnds: true },
      cd2: { ...(objects.ab as ConnectorObject), id: 'cd2', fromId: 'c', toId: 'd', lineStyle: 'elbow', fromSide: 'bottom', toSide: 'left' },
    };
    const route = connectorRoute(diag.cd2 as ConnectorObject, diag)!;
    expect(route[0].y).toBe(100 + CONNECTOR_GAP);
    expect(route[route.length - 1].x).toBe(300 - CONNECTOR_GAP);
    // 斜めの直線も、本当の縁の少し外で止める
    const line = connectorRoute(diag.cd1 as ConnectorObject, diag)!;
    const onEdge = (p: { x: number; y: number }, r: { x: number; y: number }) =>
      Math.abs(p.x - (r.x - CONNECTOR_GAP)) < 0.01 || Math.abs(p.x - (r.x + 100 + CONNECTOR_GAP)) < 0.01 ||
      Math.abs(p.y - (r.y - CONNECTOR_GAP)) < 0.01 || Math.abs(p.y - (r.y + 100 + CONNECTOR_GAP)) < 0.01;
    expect(onEdge(line[0], { x: 0, y: 0 })).toBe(true);
    expect(onEdge(line[1], { x: 300, y: 250 })).toBe(true);
  });

  it('1本だけならずらさず、テキストも線の真ん中に置く', () => {
    expect(connectorLabelSide(objects.ab as ConnectorObject, objects)).toBeNull();
  });
});

describe('同じ辺に集まる矢印の端', () => {
  // l の右の辺から、右の r と右下の d へそれぞれ矢印を引く（どちらも l の右の辺につく）
  const box = (id: string, x: number, y: number) => ({ ...(objects.a as BoardObject), id, x, y }) as BoardObject;
  const conn = (id: string, fromId: string, toId: string, extra: Partial<ConnectorObject> = {}) =>
    ({ ...(objects.ab as ConnectorObject), id, fromId, toId, ...extra }) as BoardObject;
  const fan: Record<string, BoardObject> = {
    l: box('l', 0, 0),
    r: box('r', 400, -20),
    d: box('d', 300, 300),
    lr: conn('lr', 'l', 'r'),
    ld: conn('ld', 'l', 'd', { lineStyle: 'elbow', fromSide: 'right' }),
  };

  it('相手のいる方向の順に、辺の上へ間隔をあけて並べる（右の相手は上寄り、右下の相手は下寄り）', () => {
    const lr = connectorRoute(fan.lr as ConnectorObject, fan)!;
    const ld = connectorRoute(fan.ld as ConnectorObject, fan)!;
    expect(lr[0].x).toBe(100 + CONNECTOR_GAP);
    expect(ld[0].x).toBe(100 + CONNECTOR_GAP);
    expect(lr[0].y).toBe(50 - PORT_GAP / 2);
    expect(ld[0].y).toBe(50 + PORT_GAP / 2);
  });

  it('同じ2つの間の矢印でも、線が来る向きの順に並べる（上から下りてくる線と、左上から斜めに来る線が交差しない）', () => {
    // 左上の p と右下の q。曲がる線は p の上から出て、上を回って q の上の辺へ下りてくる。直線は p から斜めに q の上の辺へ
    const pq: Record<string, BoardObject> = {
      p: box('p', 0, 150),
      q: box('q', 300, 300),
      e: conn('e', 'p', 'q', { lineStyle: 'elbow', fromSide: 'top', toSide: 'top' }),
      s: conn('s', 'q', 'p', { bothEnds: true, fromSide: 'top' }),
    };
    const elbowEnd = connectorRoute(pq.e as ConnectorObject, pq)!.at(-1)!;
    const straightStart = connectorRoute(pq.s as ConnectorObject, pq)![0];
    expect(elbowEnd.y).toBe(300 - CONNECTOR_GAP);
    expect(straightStart.y).toBe(300 - CONNECTOR_GAP);
    // 左上から来る直線が左、真上から下りてくる曲がる線が右
    expect(straightStart.x).toBeLessThan(elbowEnd.x);
  });

  it('1本だけの辺は、今までどおり真ん中（直線なら相手の方へ向かう線の位置）', () => {
    const only: Record<string, BoardObject> = { l: fan.l, r: fan.r, lr: fan.lr };
    expect(connectorRoute(only.lr as ConnectorObject, only)).toEqual(
      connectorRoute({ ...(fan.lr as ConnectorObject) }, only),
    );
  });
});

describe('図形につなぐ矢印', () => {
  const box = (id: string, x: number, y: number) => ({ ...(objects.a as BoardObject), id, x, y }) as BoardObject;
  const diamond = { ...(objects.a as BoardObject), id: 'dm', type: 'shape', x: 300, y: 150, w: 160, h: 120, shape: 'diamond', text: '', color: 'white', parentId: null } as unknown as BoardObject;
  const board: Record<string, BoardObject> = {
    r: box('r', 0, 0),
    dm: diamond,
    rd: { ...(objects.ab as ConnectorObject), id: 'rd', fromId: 'r', toId: 'dm' } as BoardObject,
  };

  it('斜めの直線は、四角い外枠ではなく、ひし形の縁の少し外で止める', () => {
    const route = connectorRoute(board.rd as ConnectorObject, board)!;
    const end = route[route.length - 1];
    const u = Math.abs(end.x - 380) / 80;
    const v = Math.abs(end.y - 210) / 60;
    // ひし形の縁は u + v = 1。縁から CONNECTOR_GAP だけ外なので、1 より少しだけ大きい
    expect(u + v).toBeGreaterThan(1);
    expect(u + v).toBeLessThan(1.15);
  });

  it('吸着の点は、ひし形の頂点（外枠の辺の真ん中）にある', () => {
    expect(sideAt(380, 152, board, 1)).toEqual({ id: 'dm', side: 'top' });
    expect(sideAt(458, 210, board, 1)).toEqual({ id: 'dm', side: 'right' });
  });
});

describe('同じ2つの間でも、違う辺につく矢印', () => {
  // 四角 sq と丸 ci を、四角の右 → 丸の左と、丸の下 → 四角の下の2本でつなぐ
  const sq = { ...(objects.a as BoardObject), id: 'sq', x: 0, y: 0, w: 220, h: 220 } as BoardObject;
  const ci = { ...(objects.a as BoardObject), id: 'ci', type: 'shape', x: 460, y: 50, w: 120, h: 120, shape: 'ellipse', text: '', color: 'white', parentId: null } as unknown as BoardObject;
  const board: Record<string, BoardObject> = {
    sq,
    ci,
    go: { ...(objects.ab as ConnectorObject), id: 'go', fromId: 'sq', toId: 'ci', lineStyle: 'elbow' } as BoardObject,
    back: { ...(objects.ab as ConnectorObject), id: 'back', fromId: 'ci', toId: 'sq', lineStyle: 'elbow', fromSide: 'bottom', toSide: 'bottom' } as BoardObject,
  };

  it('重ならないので、ずらさずに辺の真ん中から出す', () => {
    const back = connectorRoute(board.back as ConnectorObject, board)!;
    expect(back[0]).toEqual({ x: 520, y: 170 + CONNECTOR_GAP });
    expect(back[back.length - 1]).toEqual({ x: 110, y: 220 + CONNECTOR_GAP });
  });

  it('入る前のまっすぐな線を、矢じりと角の丸みのぶん残す', () => {
    const back = connectorRoute(board.back as ConnectorObject, board)!;
    const [p, q] = back.slice(-2);
    expect(Math.hypot(q.x - p.x, q.y - p.y)).toBeGreaterThanOrEqual(ELBOW_STUB);
  });

  it('テキストは線の真ん中のまま', () => {
    expect(connectorLabelSide(board.back as ConnectorObject, board)).toBeNull();
  });
});

describe('同じ辺から同じ向きに出る矢印', () => {
  // 四角の右の辺から、右の丸へまっすぐ向かう直線と、右へ出てから上の角丸へ曲がる線
  const sq = { ...(objects.a as BoardObject), id: 'sq', x: -537, y: 154, w: 213, h: 206 } as BoardObject;
  const ci = { ...(objects.a as BoardObject), id: 'ci', x: -116, y: 197, w: 120, h: 120 } as BoardObject;
  const up = { ...(objects.a as BoardObject), id: 'up', x: -324, y: 10, w: 160, h: 80 } as BoardObject;
  const board: Record<string, BoardObject> = {
    sq,
    ci,
    up,
    // ID の順では曲がる線が後になるようにして、ID ではなく道すじで決まることを確かめる
    zz: { ...(objects.ab as ConnectorObject), id: 'zz', fromId: 'sq', toId: 'up', lineStyle: 'elbow', fromSide: 'right', toSide: 'bottom' } as BoardObject,
    aa: { ...(objects.ab as ConnectorObject), id: 'aa', fromId: 'sq', toId: 'ci' } as BoardObject,
  };

  it('少し先で上へ曲がる線を、辺の上寄りにつける（交差しない）', () => {
    const elbow = connectorRoute(board.zz as ConnectorObject, board)!;
    const straight = connectorRoute(board.aa as ConnectorObject, board)!;
    expect(elbow[0].x).toBe(-324 + CONNECTOR_GAP);
    expect(straight[0].x).toBe(-324 + CONNECTOR_GAP);
    expect(elbow[0].y).toBeLessThan(straight[0].y);
  });
});
