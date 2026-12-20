// セクションの作成・移動・リサイズでスタンプを付け直すテスト（エミュレーター不要）
import { describe, expect, it } from 'vitest';
import { stampChanges } from '../src/board/geometry';
import type { BoardObject, SectionObject, StampObject, StickyObject } from '../src/types';

const meta = {
  createdBy: { uid: 'u', name: 'u', photoURL: null },
  createdAt: null,
  updatedBy: 'u',
  updatedAt: null,
  deleted: false,
  locked: false,
};

function section(id: string, x: number, y: number, w = 400, h = 300, z = 1): SectionObject {
  return { ...meta, id, type: 'section', x, y, z, w, h, title: '', color: 'gray', parentId: null };
}

function stamp(id: string, x: number, y: number, targetId: string | null = null): StampObject {
  return { ...meta, id, type: 'stamp', x, y, z: 10, stampKind: 'like', targetId };
}

const sticky: StickyObject = { ...meta, id: 'st', type: 'sticky', x: 0, y: 0, z: 2, w: 160, h: 160, text: '', color: 'yellow', parentId: null };

function board(...list: BoardObject[]): Record<string, BoardObject> {
  return Object.fromEntries(list.map((o) => [o.id, o]));
}

describe('セクションに合わせたスタンプの付け直し', () => {
  it('ボードのスタンプがセクションの中に入ったら、セクションに付け直す（相対位置にする）', () => {
    const changes = stampChanges(board(section('sec', 100, 100), stamp('s', 200, 250)));
    expect(changes).toEqual([{ id: 's', before: { x: 200, y: 250, targetId: null }, after: { x: 100, y: 150, targetId: 'sec' } }]);
  });

  it('セクションに付いたスタンプが枠の外に出たら、ボードに戻す（絶対位置にする）', () => {
    const changes = stampChanges(board(section('sec', 100, 100, 200, 200), stamp('s', 500, 0, 'sec')));
    expect(changes).toEqual([{ id: 's', before: { x: 500, y: 0, targetId: 'sec' }, after: { x: 600, y: 100, targetId: null } }]);
  });

  it('付け先が変わらなければ変更しない', () => {
    expect(stampChanges(board(section('sec', 100, 100), stamp('s', 50, 50, 'sec')))).toEqual([]);
    expect(stampChanges(board(section('sec', 100, 100), stamp('s', 2000, 2000)))).toEqual([]);
  });

  it('付箋に付いたスタンプと、skipIds のスタンプは見直さない', () => {
    expect(stampChanges(board(section('sec', -100, -100), sticky, stamp('s', 10, 10, 'st')))).toEqual([]);
    expect(stampChanges(board(section('sec', 100, 100), stamp('s', 200, 250)), ['s'])).toEqual([]);
  });

  it('重なったセクションでは一番手前のセクションに付ける', () => {
    const changes = stampChanges(board(section('back', 0, 0, 1000, 1000, 1), section('front', 100, 100, 300, 300, 5), stamp('s', 200, 200, 'back')));
    expect(changes).toEqual([{ id: 's', before: { x: 200, y: 200, targetId: 'back' }, after: { x: 100, y: 100, targetId: 'front' } }]);
  });

  it('別のセクションの中に入ったら、そのセクションに付け直す', () => {
    const changes = stampChanges(board(section('a', 0, 0, 200, 200), section('b', 500, 0), stamp('s', 600, 50, 'a')));
    expect(changes).toEqual([{ id: 's', before: { x: 600, y: 50, targetId: 'a' }, after: { x: 100, y: 50, targetId: 'b' } }]);
  });

  it('付け先が見つからない（削除済みの）スタンプは変更しない', () => {
    expect(stampChanges(board(section('sec', 0, 0), stamp('s', 10, 10, 'gone')))).toEqual([]);
  });

  it('付け直した位置は整数に丸める', () => {
    const changes = stampChanges(board(section('sec', 100.4, 100.4), stamp('s', 200.2, 250.2)));
    expect(changes[0].after).toEqual({ x: 100, y: 150, targetId: 'sec' });
  });
});
