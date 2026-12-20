// 矢印キーで動かす処理（nudgeSelection・finishNudge）のテスト（エミュレーター不要）
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../src/firebase', () => ({ storage: {} }));
vi.mock('../src/auth', () => ({ currentUser: () => ({ uid: 'u' }), toUserRef: () => ({ uid: 'u', name: 'u', photoURL: null }) }));
vi.mock('../src/components/Toast', () => ({ toast: vi.fn() }));
vi.mock('../src/data/images', () => ({ imagePath: vi.fn(), rememberImage: vi.fn(), uploadImage: vi.fn() }));
vi.mock('../src/data/refs', () => ({ historyRef: vi.fn(), newId: vi.fn() }));
vi.mock('../src/data/objects', () => ({
  createObject: vi.fn(() => Promise.resolve()),
  patchObjects: vi.fn(() => Promise.resolve()),
}));

import { finishNudge, nudgeSelection, setActiveBoard } from '../src/board/actions';
import { resetBoardState, setServerObjects, useBoard } from '../src/board/store';
import { resetUndo, useUndo } from '../src/board/undo';
import { patchObjects } from '../src/data/objects';
import type { BoardObject, ConnectorObject, SectionObject, StampObject, StickyObject } from '../src/types';

const meta = {
  createdBy: { uid: 'u', name: 'u', photoURL: null },
  createdAt: null,
  updatedBy: 'u',
  updatedAt: null,
  deleted: false,
  locked: false,
};

function sticky(id: string, x: number, y: number, parentId: string | null = null): StickyObject {
  return { ...meta, id, type: 'sticky', x, y, z: 2, w: 160, h: 160, text: '', color: 'yellow', parentId };
}

function section(id: string, x: number, y: number, w = 400, h = 300, parentId: string | null = null): SectionObject {
  return { ...meta, id, type: 'section', x, y, z: 1, w, h, title: '', color: 'gray', parentId };
}

function stamp(id: string, x: number, y: number, targetId: string | null = null): StampObject {
  return { ...meta, id, type: 'stamp', x, y, z: 10, stampKind: 'like', targetId };
}

function connector(id: string, fromId: string, toId: string): ConnectorObject {
  return { ...meta, id, type: 'connector', x: 0, y: 0, z: 0, fromId, toId } as ConnectorObject;
}

function setup(objects: BoardObject[], selectedIds: string[]) {
  setServerObjects(objects);
  useBoard.setState({ selectedIds });
}

/** 書き込んだ変更（呼ばれた回ごと） */
function writes() {
  return vi.mocked(patchObjects).mock.calls.map(([, ops]) => ops);
}

beforeEach(() => {
  vi.useFakeTimers();
  // actions.ts は window.setTimeout を使う（テストは node で動く）
  vi.stubGlobal('window', globalThis);
  resetBoardState();
  resetUndo('b');
  setActiveBoard('b');
  vi.mocked(patchObjects).mockClear();
});

afterEach(() => {
  finishNudge();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe('矢印キーで動かす', () => {
  it('押している間は手元にだけ反映し、終えたときに1回の操作として書き込む', () => {
    setup([sticky('a', 0, 0)], ['a']);
    expect(nudgeSelection(1, 0)).toBe(true);
    expect(nudgeSelection(1, 0)).toBe(true);
    expect(nudgeSelection(0, 10)).toBe(true);
    expect(useBoard.getState().overrides).toEqual({ a: { x: 2, y: 10 } });
    expect(writes()).toEqual([]);

    finishNudge();
    expect(writes()).toEqual([[{ id: 'a', patch: { x: 2, y: 10 } }]]);
    expect(useUndo.getState().undoStack).toEqual([[{ id: 'a', before: { x: 0, y: 0 }, after: { x: 2, y: 10 } }]]);
    expect(useBoard.getState().overrides).toEqual({});
  });

  it('動かすものがなければ false を返す（何も選んでいない・矢印だけ選んでいる）', () => {
    setup([sticky('a', 0, 0), sticky('b', 300, 0), connector('c', 'a', 'b')], []);
    expect(nudgeSelection(1, 0)).toBe(false);
    useBoard.setState({ selectedIds: ['c'] });
    expect(nudgeSelection(1, 0)).toBe(false);
    finishNudge();
    expect(writes()).toEqual([]);
  });

  it('キーを離したことが届かなくても、少し止まったら書き込む', () => {
    setup([sticky('a', 0, 0)], ['a']);
    nudgeSelection(1, 0);
    vi.advanceTimersByTime(399);
    nudgeSelection(1, 0);
    vi.advanceTimersByTime(399);
    expect(writes()).toEqual([]);
    vi.advanceTimersByTime(1);
    expect(writes()).toEqual([[{ id: 'a', patch: { x: 2, y: 0 } }]]);
  });

  it('元の位置に戻して終えたら書き込まず、手元の変更も消す', () => {
    setup([sticky('a', 0, 0)], ['a']);
    nudgeSelection(1, 0);
    nudgeSelection(-1, 0);
    finishNudge();
    expect(writes()).toEqual([]);
    expect(useUndo.getState().undoStack).toEqual([]);
    expect(useBoard.getState().overrides).toEqual({});
  });

  it('途中で選び直したら、それまでの分を先に書き込む', () => {
    setup([sticky('a', 0, 0), sticky('b', 300, 0)], ['a']);
    nudgeSelection(1, 0);
    useBoard.setState({ selectedIds: ['b'] });
    nudgeSelection(0, 1);
    expect(writes()).toEqual([[{ id: 'a', patch: { x: 1, y: 0 } }]]);
    finishNudge();
    expect(writes()).toEqual([[{ id: 'a', patch: { x: 1, y: 0 } }], [{ id: 'b', patch: { x: 300, y: 1 } }]]);
    expect(useUndo.getState().undoStack).toHaveLength(2);
  });

  it('セクションを動かすと中身も一緒に動く', () => {
    setup([section('sec', 0, 0), sticky('a', 50, 50, 'sec'), sticky('out', 1000, 0)], ['sec']);
    nudgeSelection(10, 0);
    finishNudge();
    expect(writes()).toEqual([
      [
        { id: 'sec', patch: { x: 10, y: 0 } },
        { id: 'a', patch: { x: 60, y: 50 } },
      ],
    ]);
  });

  it('入れ子のセクションとその中身も、外側のセクションと一緒に動く', () => {
    setup([section('outer', 0, 0, 800, 600), section('inner', 100, 100, 400, 300, 'outer'), sticky('a', 150, 150, 'inner')], ['outer']);
    nudgeSelection(10, 0);
    finishNudge();
    expect(writes()).toEqual([
      [
        { id: 'outer', patch: { x: 10, y: 0 } },
        { id: 'inner', patch: { x: 110, y: 100 } },
        { id: 'a', patch: { x: 160, y: 150 } },
      ],
    ]);
  });

  it('外側と内側のセクションを両方選んでいても、内側を二重には動かさない', () => {
    setup([section('outer', 0, 0, 800, 600), section('inner', 100, 100, 400, 300, 'outer'), sticky('a', 150, 150, 'inner')], ['outer', 'inner']);
    nudgeSelection(10, 0);
    finishNudge();
    expect(writes()).toEqual([
      [
        { id: 'outer', patch: { x: 10, y: 0 } },
        { id: 'inner', patch: { x: 110, y: 100 } },
        { id: 'a', patch: { x: 160, y: 150 } },
      ],
    ]);
  });

  it('入れ子のセクションに付いたスタンプは、外側を動かしても付け先を変えず、別には書き込まない', () => {
    setup([section('outer', 0, 0, 800, 600), section('inner', 100, 100, 400, 300, 'outer'), stamp('s', 10, 10, 'inner')], ['outer']);
    nudgeSelection(10, 0);
    finishNudge();
    expect(writes()).toEqual([
      [
        { id: 'outer', patch: { x: 10, y: 0 } },
        { id: 'inner', patch: { x: 110, y: 100 } },
      ],
    ]);
  });

  it('セクションを別の大きいセクションの中へ動かしたら、そのセクションに入れる', () => {
    setup([section('big', 0, 0, 800, 600), section('small', 1000, 100), sticky('a', 1050, 150, 'small')], ['small']);
    nudgeSelection(-800, 0);
    finishNudge();
    expect(writes()).toEqual([
      [
        { id: 'small', patch: { x: 200, y: 100, parentId: 'big' } },
        { id: 'a', patch: { x: 250, y: 150 } },
      ],
    ]);
  });

  it('内側のセクションを外側の外へ動かしたら、外側から出す（中身は内側に入れたまま）', () => {
    setup([section('outer', 0, 0, 800, 600), section('inner', 100, 100, 400, 300, 'outer'), sticky('a', 150, 150, 'inner')], ['inner']);
    nudgeSelection(900, 0);
    finishNudge();
    expect(writes()).toEqual([
      [
        { id: 'inner', patch: { x: 1000, y: 100, parentId: null } },
        { id: 'a', patch: { x: 1050, y: 150 } },
      ],
    ]);
    expect(useUndo.getState().undoStack).toEqual([
      [
        { id: 'inner', before: { x: 100, y: 100, parentId: 'outer' }, after: { x: 1000, y: 100, parentId: null } },
        { id: 'a', before: { x: 150, y: 150 }, after: { x: 1050, y: 150 } },
      ],
    ]);
  });

  it('付箋を入れ子のセクションの中へ動かしたら、一番内側のセクションに入れる', () => {
    setup([section('outer', 0, 0, 800, 600), section('inner', 100, 100, 400, 300, 'outer'), sticky('a', 1000, 150)], ['a']);
    nudgeSelection(-800, 0);
    finishNudge();
    expect(writes()).toEqual([[{ id: 'a', patch: { x: 200, y: 150, parentId: 'inner' } }]]);
  });

  it('付箋をセクションの中へ動かしたら、そのセクションに入れる', () => {
    setup([section('sec', 0, 0), sticky('a', 500, 0)], ['a']);
    nudgeSelection(-300, 0);
    finishNudge();
    expect(writes()).toEqual([[{ id: 'a', patch: { x: 200, y: 0, parentId: 'sec' } }]]);
    expect(useUndo.getState().undoStack).toEqual([
      [{ id: 'a', before: { x: 500, y: 0, parentId: null }, after: { x: 200, y: 0, parentId: 'sec' } }],
    ]);
  });

  it('付け先の付箋と一緒に選んだスタンプは、付箋について動くので別には動かさない', () => {
    setup([sticky('a', 0, 0), stamp('s', 10, 10, 'a')], ['a', 's']);
    nudgeSelection(1, 0);
    finishNudge();
    expect(writes()).toEqual([[{ id: 'a', patch: { x: 1, y: 0 } }]]);
  });

  it('スタンプを付箋の上へ動かしたら、その付箋に付け直す（相対位置にする）', () => {
    setup([sticky('a', 100, 100), stamp('s', 0, 150)], ['s']);
    nudgeSelection(110, 0);
    finishNudge();
    expect(writes()).toEqual([[{ id: 's', patch: { x: 10, y: 50, targetId: 'a' } }]]);
    expect(useUndo.getState().undoStack).toEqual([
      [{ id: 's', before: { x: 0, y: 150, targetId: null }, after: { x: 10, y: 50, targetId: 'a' } }],
    ]);
  });
});
