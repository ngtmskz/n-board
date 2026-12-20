// セクションの入れ子（所属判定・一緒に動くもの・重なり順・削除）のテスト（エミュレーター不要）
import { describe, expect, it } from 'vitest';
import {
  findParentSection,
  findSectionParent,
  membershipChanges,
  reparentOnDelete,
  sectionPath,
  sectionsInPaintOrder,
  withDescendants,
} from '../src/board/geometry';
import type { BoardObject, SectionObject, StickyObject } from '../src/types';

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

const section = (id: string, x: number, y: number, w: number, h: number, parentId: string | null = null, z = 1): SectionObject => ({
  ...base(id, x, y, z),
  type: 'section',
  w,
  h,
  title: id,
  color: 'gray',
  parentId,
});

const sticky = (id: string, x: number, y: number, parentId: string | null = null): StickyObject => ({
  ...base(id, x, y),
  type: 'sticky',
  w: 100,
  h: 100,
  text: id,
  color: 'yellow',
  parentId,
});

const byId = (list: BoardObject[]) => Object.fromEntries(list.map((o) => [o.id, o]));

// 「1. 販売プロセス」＞「処方」＞「解約フォーム入力」の3階層。新しく作ったもの（z が大きい）ほど外側にしてある。
const sales = section('sales', 0, 0, 2000, 1000, null, 30);
const rx = section('rx', 100, 100, 1000, 600, 'sales', 20);
const form = section('form', 200, 200, 400, 300, 'rx', 10);
const note = sticky('note', 300, 300, 'form');
const loose = sticky('loose', 1500, 500, 'sales');
const outside = sticky('outside', 3000, 0);
const nested = byId([sales, rx, form, note, loose, outside]);

describe('所属判定', () => {
  it('中心が入っているセクションのうち、一番内側（小さい）ものを親にする（手前かどうかは見ない）', () => {
    expect(findParentSection(note, [sales, rx, form])?.id).toBe('form');
    expect(findParentSection(loose, [sales, rx, form])?.id).toBe('sales');
    expect(findParentSection(outside, [sales, rx, form])).toBeNull();
  });

  it('同じ大きさなら手前のものにする', () => {
    const a = section('a', 0, 0, 500, 500, null, 1);
    const b = section('b', 0, 0, 500, 500, null, 2);
    expect(findParentSection(sticky('s', 100, 100), [a, b])?.id).toBe('b');
  });

  it('セクションの親は、中心を含み自分より大きいセクションのうち一番内側のもの', () => {
    expect(findSectionParent(form, [sales, rx, form])?.id).toBe('rx');
    expect(findSectionParent(rx, [sales, rx, form])?.id).toBe('sales');
    expect(findSectionParent(sales, [sales, rx, form])).toBeNull();
  });

  it('自分より小さいセクションや、同じ大きさのセクションは親にしない（大きいセクションの中心が小さいセクションに入っていても）', () => {
    const big = section('big', 0, 0, 1000, 1000);
    const small = section('small', 400, 400, 200, 200);
    expect(findSectionParent(big, [big, small])).toBeNull();
    const twin = section('twin', 0, 0, 1000, 1000, null, 2);
    expect(findSectionParent(big, [big, twin])).toBeNull();
  });

  it('除くもの（自分の子孫）は親にしない', () => {
    const child = section('child', 0, 0, 1000, 1000, 'parent');
    const parent = section('parent', 100, 100, 200, 200);
    expect(findSectionParent(parent, [child, parent])?.id).toBe('child');
    expect(findSectionParent(parent, [child, parent], withDescendants(['parent'], byId([child, parent])))).toBeNull();
  });

  it('付箋・セクションを位置から決め直す。変わるものだけ、元の値と一緒に返す', () => {
    // 処方を販売プロセスの外へ動かした
    const moved = { ...nested, rx: { ...rx, x: 5000 }, form: { ...form, x: 5100 }, note: { ...note, x: 5200 } };
    const changes = membershipChanges(moved);
    expect(changes).toEqual([{ id: 'rx', before: { parentId: 'sales' }, after: { parentId: null } }]);
  });

  it('セクションを作ると、中の小さいセクションと付箋を取り込む', () => {
    const solo = byId([section('rx', 100, 100, 1000, 600), section('form', 200, 200, 400, 300), sticky('note', 300, 300)]);
    const withSales = { ...solo, sales };
    const after = Object.fromEntries(membershipChanges(withSales).map((c) => [c.id, c.after.parentId]));
    expect(after).toEqual({ rx: 'sales', form: 'rx', note: 'form' });
  });

  it('すべて決め直しても親子は循環しない（どの親も子より大きい）', () => {
    // 前は form が rx の親だった（古い・おかしなデータ）
    const broken = byId([section('rx', 100, 100, 1000, 600, 'form'), section('form', 200, 200, 400, 300, 'rx')]);
    const after = Object.fromEntries(membershipChanges(broken).map((c) => [c.id, c.after.parentId]));
    expect(after).toEqual({ rx: null });
  });

  it('上からたどったセクションの並び', () => {
    const map = new Map([sales, rx, form].map((s) => [s.id, s]));
    expect(sectionPath('form', map).map((s) => s.id)).toEqual(['sales', 'rx', 'form']);
    expect(sectionPath('nothing', map)).toEqual([]);
  });
});

describe('一緒に動くもの', () => {
  it('セクションを動かすと、入れ子のセクションとその中身もすべて一緒に動く', () => {
    expect([...withDescendants(['sales'], nested)].sort()).toEqual(['form', 'loose', 'note', 'rx', 'sales']);
    expect([...withDescendants(['rx'], nested)].sort()).toEqual(['form', 'note', 'rx']);
    expect([...withDescendants(['note'], nested)]).toEqual(['note']);
  });

  it('図形も入れ子のセクションに入り、外側のセクションと一緒に動く', () => {
    const shape = { ...sticky('box', 250, 250), type: 'shape', shape: 'diamond', color: 'white' } as unknown as BoardObject;
    const withShape = { ...nested, box: shape };
    const after = Object.fromEntries(membershipChanges(withShape).map((c) => [c.id, c.after.parentId]));
    expect(after).toEqual({ box: 'form' });
    const placed = { ...withShape, box: { ...shape, parentId: 'form' } as BoardObject };
    expect([...withDescendants(['sales'], placed)].sort()).toEqual(['box', 'form', 'loose', 'note', 'rx', 'sales']);
  });

  it('親子が循環していても止まる', () => {
    const loop = byId([section('a', 0, 0, 100, 100, 'b'), section('b', 0, 0, 100, 100, 'a')]);
    expect([...withDescendants(['a'], loop)].sort()).toEqual(['a', 'b']);
  });
});

describe('重なり順', () => {
  it('子のセクションは親より手前に描く（z が親より小さくても）', () => {
    const other = section('other', 3000, 0, 500, 500, null, 5);
    expect(sectionsInPaintOrder([form, sales, other, rx]).map((s) => s.id)).toEqual(['other', 'sales', 'rx', 'form']);
  });

  it('親子が循環しているものも、1回ずつ描く', () => {
    const list = [section('a', 0, 0, 100, 100, 'b', 1), section('b', 0, 0, 100, 100, 'a', 2), section('c', 0, 0, 100, 100, 'c', 3)];
    expect(sectionsInPaintOrder(list).map((s) => s.id).sort()).toEqual(['a', 'b', 'c']);
  });
});

describe('削除', () => {
  it('セクションを消すと、中のもの（セクションも）は消したセクションの親に入れ直す', () => {
    expect(reparentOnDelete(['rx'], nested)).toEqual([{ id: 'form', before: { parentId: 'rx' }, after: { parentId: 'sales' } }]);
  });

  it('親も一緒に消すときは、残る一番近いセクションに入れ直す（なければボード）', () => {
    expect(reparentOnDelete(['rx', 'form'], nested)).toEqual([{ id: 'note', before: { parentId: 'form' }, after: { parentId: 'sales' } }]);
    const changes = reparentOnDelete(['sales', 'rx'], nested);
    expect(changes).toContainEqual({ id: 'form', before: { parentId: 'rx' }, after: { parentId: null } });
    expect(changes).toContainEqual({ id: 'loose', before: { parentId: 'sales' }, after: { parentId: null } });
  });

  it('消すセクションに付いたスタンプは、見た目の位置のまま残る一番近いセクションに付け直す（なければボード）', () => {
    const stamp: BoardObject = { ...base('s', 50, 50, 99), type: 'stamp', stampKind: 'like', targetId: 'rx' };
    const objects = { ...nested, s: stamp };
    // rx (100,100) の (50,50) は絶対 (150,150)。親の sales は (0,0)
    expect(reparentOnDelete(['rx'], objects)).toContainEqual({ id: 's', before: { x: 50, y: 50, targetId: 'rx' }, after: { x: 150, y: 150, targetId: 'sales' } });
    expect(reparentOnDelete(['rx', 'sales'], objects)).toContainEqual({ id: 's', before: { x: 50, y: 50, targetId: 'rx' }, after: { x: 150, y: 150, targetId: null } });
    // form (200,200) の (10,10) は絶対 (210,210)、親の rx (100,100) からは (110,110)
    const onForm: BoardObject = { ...base('t', 10, 10, 99), type: 'stamp', stampKind: 'like', targetId: 'form' };
    expect(reparentOnDelete(['form'], { ...nested, t: onForm })).toContainEqual({ id: 't', before: { x: 10, y: 10, targetId: 'form' }, after: { x: 110, y: 110, targetId: 'rx' } });
    // スタンプも一緒に消すときは何もしない
    expect(reparentOnDelete(['rx', 's'], objects).some((c) => c.id === 's')).toBe(false);
  });
});
