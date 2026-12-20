// HTML の書き出しのテスト（エミュレーター不要）
import { describe, expect, it } from 'vitest';
import { exportFileName } from '../src/lib/download';
import { buildBoardHtml, sectionOutline, type OutlineNode } from '../src/lib/exportHtml';
import type { BoardObject } from '../src/types';

const SVG = '<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10"></svg>';

describe('HTML の書き出し', () => {
  const html = buildBoardHtml('振り返り <&> "案"', SVG, new Date('2026-11-06T15:05:00'));

  it('1つのファイルで開ける：見た目の SVG と、拡大・縮小のスクリプトを中に入れ、外部のファイルは読まない', () => {
    expect(html.startsWith('<!doctype html>')).toBe(true);
    expect(html).toContain(`<div id="board">${SVG}</div>`);
    expect(html).toContain('<script>');
    expect(html).not.toMatch(/<script[^>]+src=|<link[^>]+href=/);
  });

  it('ボード名はタグとして読まれないようにする', () => {
    expect(html).toContain('<title>振り返り &lt;&amp;&gt; &quot;案&quot;</title>');
    expect(html).not.toContain('<&>');
  });

  it('書き出した日時を出す', () => {
    expect(html).toContain('2026/11/06 15:05');
  });

  it('ファイル名は「ボード名_日付.html」', () => {
    expect(exportFileName('振り返り', new Date('2026-11-06T15:05:00'), 'html')).toBe('振り返り_20261106.html');
  });
});

describe('セクションの一覧', () => {
  const at = { createdBy: { uid: 'u', name: 'u', photoURL: null }, createdAt: null, updatedBy: 'u', updatedAt: null, deleted: false, locked: false };
  const section = (id: string, title: string, x: number, y: number, w: number, h: number, parentId: string | null, z = 1): BoardObject => ({
    ...at,
    id,
    type: 'section',
    x,
    y,
    z,
    w,
    h,
    title,
    color: 'gray',
    parentId,
  });
  const objects = [
    section('rx', '処方', 100, 100, 1000, 600, 'sales', 20),
    section('sales', '1. 販売プロセス', 0, 0, 2000, 1000, null, 30),
    section('form', '解約フォーム入力 <b>', 200, 200, 400, 300, 'rx', 10),
    section('ship', '出荷', 1200, 100, 600, 600, 'sales', 5),
    { ...section('gone', '削除済み', 0, 0, 100, 100, null), deleted: true },
  ];
  const outline = sectionOutline(objects, { x: -48, y: -84, w: 2100, h: 1100 });

  it('入れ子のまま、読む順に並べる。位置は書き出した図の左上から（セクション名のラベルも含める）', () => {
    const titles = (nodes: OutlineNode[]): unknown => nodes.map((n) => (n.children.length ? [n.title, titles(n.children)] : n.title));
    expect(titles(outline)).toEqual([['1. 販売プロセス', [['処方', ['解約フォーム入力 <b>']], '出荷']]]);
    expect(outline[0]).toMatchObject({ x: 48, y: 48, w: 2000, h: 1036 });
  });

  it('HTML の横に一覧を出し、選ぶとそのセクションを表示する。名前はタグとして読まれないようにする', () => {
    const html = buildBoardHtml('業務フロー', SVG, new Date('2026-11-12T10:00:00'), outline);
    expect(html).toContain('<nav id="outline"');
    expect(html).toContain('<button type="button" data-rect="48,48,2000,1036">1. 販売プロセス</button><ul>');
    expect(html).toContain('解約フォーム入力 &lt;b&gt;');
    expect(html).not.toContain('入力 <b>');
  });

  it('セクションがなければ一覧は出さない', () => {
    const html = buildBoardHtml('b', SVG, new Date(), []);
    expect(html).not.toContain('id="outline"');
    expect(html).not.toContain('id="outline-toggle"');
  });
});
