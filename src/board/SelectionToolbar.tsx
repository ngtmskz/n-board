import { ArrowDown, ArrowLeft, ArrowRight, ArrowRightLeft, ArrowUp, Copy, MessageSquare, MoveHorizontal, MoveRight, MoveVertical, Trash2, Type } from 'lucide-react';
import { useLayoutEffect, useRef, useState, type CSSProperties } from 'react';
import { SECTION_COLORS, SHAPE_COLORS, STAMP_SIZE, STICKY_COLORS, STICKY_SIZE, STICKY_WIDE_WIDTH, TEXT_COLORS, TEXT_SIZES } from '../constants';
import { CONNECTOR_LINE_STYLES, SHAPE_KINDS, type BoardObject, type SectionColor, type ShapeColor, type StickyColor, type TextColor } from '../types';
import { addConnector, duplicateInPlace, setColors, setConnectorHead, setConnectorLineStyle, setShapeKind, setStickyWidth, setTextSize } from './actions';
import { confirmAndDelete, useCommentCount } from './comments';
import { useT } from '../i18n';
import { connectorHeads, connectorRoute, isBox, isConnectable, routeMidpoint, stampPosition, withoutRidingStamps, type HeadDirection } from './geometry';
import { ShapeOutline } from './ShapeOutline';
import { useBoard } from './store';

/** 矢じりの向きのアイコン（画面で見た向き） */
const HEAD_ICONS = { right: ArrowRight, down: ArrowDown, left: ArrowLeft, up: ArrowUp };
/** 向きのボタンの並び順（押して向きが変わっても、ボタンの位置が入れ替わらないように） */
const HEAD_ORDER: HeadDirection[] = ['right', 'down', 'left', 'up'];

/** 線の形のアイコン。向きのボタンと見分けやすいよう、矢じりのない線にする */
function StraightLineIcon() {
  return (
    <svg width={16} height={16} viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth={1.8} strokeLinecap="round" aria-hidden="true">
      <path d="M3 13 L13 3" />
    </svg>
  );
}
function ElbowLineIcon() {
  return (
    <svg width={16} height={16} viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M2.5 4 H9 Q12 4 12 7 V13.5" />
    </svg>
  );
}
const LINE_STYLE_ICONS = { straight: StraightLineIcon, elbow: ElbowLineIcon };

/** 画面の端からパネルを離しておく幅 */
const EDGE = 8;
/** パネルとオブジェクトの間隔。付箋は上の「＋」ボタンと重ならないよう広めにあける。 */
const GAP = 10;
const STICKY_TOOLBAR_GAP = 44;

/** 選んでいるものの左上（セクションは見出しの分だけ上）。スタンプの付け先が消えていれば null。 */
function topLeft(o: BoardObject, all: Record<string, BoardObject>) {
  if (o.type === 'stamp') return stampPosition(o, all);
  if (o.type === 'connector') {
    // 矢印は線の真ん中の少し上に出す
    const route = connectorRoute(o, all);
    if (!route) return null;
    const m = routeMidpoint(route);
    return { x: m.x, y: m.y - 12 };
  }
  return { x: o.x, y: o.y - (o.type === 'section' ? 36 : 0) };
}

/**
 * 選択中のものの上に出す操作パネル（色の変更・削除）。画面の外にはみ出さないようにする。
 * 複数選んでいるときは全体の左上に出し、同じ種類どうしなら色もまとめて変えられる。
 */
export function SelectionToolbar({ selected, objects }: { selected: BoardObject[]; objects: Record<string, BoardObject> }) {
  const t = useT();
  const v = useBoard((s) => s.viewport);
  const ref = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState({ w: 0, h: 0 });
  // 付け先と一緒に選ばれたスタンプは、種類・色・形の判定に含めない
  const main = withoutRidingStamps(selected);
  const types = [...new Set(main.map((o) => o.type))];
  const type = types.length === 1 ? types[0] : null;
  const single = main.length === 1 ? main[0] : null;
  const commentCount = useCommentCount(single?.type === 'sticky' ? single.id : '');
  const commentOpen = useBoard((s) => single !== null && s.commentTargetId === single.id);
  useLayoutEffect(() => {
    if (ref.current) setSize({ w: ref.current.offsetWidth, h: ref.current.offsetHeight });
  }, [type, single?.type]);

  const corners = selected.map((o) => topLeft(o, objects)).filter((p) => p !== null);
  if (corners.length === 0) return null;
  const pos = { x: Math.min(...corners.map((p) => p.x)), y: Math.min(...corners.map((p) => p.y)) };
  // スタンプを1つだけ選んだときは、小さいので真上の中央に出す（左端を揃えると右にずれて見えるため）
  const rawLeft =
    single?.type === 'stamp'
      ? (pos.x + STAMP_SIZE / 2) * v.zoom + v.offsetX - size.w / 2
      : pos.x * v.zoom + v.offsetX;
  const rawTop = pos.y * v.zoom + v.offsetY;
  const left = Math.max(EDGE, Math.min(rawLeft, window.innerWidth - size.w - EDGE));
  const gap = single?.type === 'sticky' ? STICKY_TOOLBAR_GAP : GAP;
  const top = Math.max(size.h + gap + EDGE, rawTop);
  const ids = selected.map((o) => o.id);
  const currentColors = new Set(
    main.map((o) => (o.type === 'stamp' || o.type === 'image' || o.type === 'connector' ? null : o.color)),
  );
  const currentColor = currentColors.size === 1 ? [...currentColors][0] : null;
  const onlyStamps = type === 'stamp';
  // 矢印だけを選んでいるときは、矢じりの向きを選べる。ボタンは、最初の矢印の先の端・元の端の矢じりが向く向き
  // （直線なら → と ← のように反対。曲がる線の L 字なら ↓ と ← のように縦横が違う）と、両向き。
  // 選ばれた表示は、全部が同じ向きのときだけ出す
  const direction = (() => {
    if (type !== 'connector') return null;
    const all = selected.flatMap((o) => {
      if (o.type !== 'connector') return [];
      const route = connectorRoute(o, objects);
      return route ? [{ heads: connectorHeads(route), both: !!o.bothEnds }] : [];
    });
    if (all.length === 0) return null;
    const currents = new Set(all.map((d) => (d.both ? 'both' : d.heads.to)));
    const { to, from } = all[0].heads;
    // 両端が同じ向きを向く通り道（コの字など）では、2つ目は「入れ替え」のボタンにする
    const singles: { head: HeadDirection; swapOnly?: boolean }[] =
      to === from ? [{ head: to }, { head: from, swapOnly: true }] : [{ head: to }, { head: from }].sort((a, b) => HEAD_ORDER.indexOf(a.head) - HEAD_ORDER.indexOf(b.head));
    return {
      singles,
      bothIcon: to === 'right' || to === 'left' ? MoveHorizontal : MoveVertical,
      current: currents.size === 1 ? [...currents][0] : null,
    };
  })();
  // 矢印の線の形。混ざっていれば、どちらのボタンも選ばれていない表示にする
  const lineStyles = new Set(selected.map((o) => (o.type === 'connector' ? (o.lineStyle ?? 'straight') : null)));
  const currentLineStyle = lineStyles.size === 1 ? [...lineStyles][0] : null;
  // 付箋などを2つだけ選んでいるときは、矢印でつなげる（先に選んだ方から）
  const pair = main.length === 2 && main.every(isConnectable) ? main : null;
  // 付箋の形。正方形と横長が混ざっていれば、どちらのボタンも選ばれていない表示にする
  const widths = new Set(main.map((o) => (o.type === 'sticky' ? o.w : null)));
  const currentWidth = widths.size === 1 ? [...widths][0] : null;

  const colors: [string, string][] =
    type === 'sticky'
      ? Object.entries(STICKY_COLORS)
      : type === 'section'
        ? Object.entries(SECTION_COLORS).map(([k, c]) => [k, c.border])
        : type === 'text'
          ? Object.entries(TEXT_COLORS)
          : type === 'shape'
            ? Object.entries(SHAPE_COLORS).map(([k, c]) => [k, c.fill])
            : [];
  // 図形の形。混ざっていれば、どのボタンも選ばれていない表示にする
  const shapeKinds = new Set(main.map((o) => (o.type === 'shape' ? o.shape : null)));
  const currentShapeKind = shapeKinds.size === 1 ? [...shapeKinds][0] : null;

  return (
    <div
      ref={ref}
      className="selection-toolbar"
      style={{ left, top, '--toolbar-gap': `${gap}px` } as CSSProperties}
      onPointerDown={(e) => {
        e.stopPropagation();
        // 編集中の入力欄からフォーカスを外さない（文字を入れる前に大きさや色を選べるようにする）
        e.preventDefault();
      }}
      onMouseDown={(e) => e.preventDefault()}
      onDoubleClick={(e) => e.stopPropagation()}
    >
      {single?.type === 'text' && (
        <>
          {TEXT_SIZES.map((size) => (
            <button
              key={size}
              className={`size-button${single.fontSize === size ? ' active' : ''}`}
              title={t('selection.textSize', { label: t(`size.${size}`) })}
              aria-pressed={single.fontSize === size}
              onClick={() => setTextSize(single.id, size)}
            >
              {t(`size.${size}`)}
            </button>
          ))}
          <span className="divider" />
        </>
      )}
      {colors.map(([key, color]) => (
        <button
          key={key}
          className={`swatch${currentColor === key ? ' active' : ''}`}
          style={{ background: color }}
          title={t('selection.color')}
          onClick={() => setColors(ids, key as StickyColor | SectionColor | TextColor | ShapeColor)}
        />
      ))}
      {colors.length > 0 && <span className="divider" />}
      {type === 'shape' && (
        <>
          {SHAPE_KINDS.map((kind) => {
            const label = t(`shapeKind.${kind}`);
            return (
              <button
                key={kind}
                className={`icon-button shape-kind-button${currentShapeKind === kind ? ' active' : ''}`}
                title={t('selection.shapeKind', { label })}
                aria-label={label}
                aria-pressed={currentShapeKind === kind}
                onClick={() => setShapeKind(ids, kind)}
              >
                <ShapeOutline shape={kind} w={kind === 'ellipse' ? 15 : 18} h={kind === 'diamond' ? 15 : kind === 'ellipse' ? 15 : 13} fill="none" stroke="currentColor" strokeWidth={1.8} className="shape-icon-svg" />
              </button>
            );
          })}
          <span className="divider" />
        </>
      )}
      {type === 'sticky' && (
        <>
          {[
            { w: STICKY_SIZE, label: t('shape.square'), icon: 'square' },
            { w: STICKY_WIDE_WIDTH, label: t('shape.wide'), icon: 'wide' },
          ].map((shape) => (
            <button
              key={shape.w}
              className={`size-button shape-button${currentWidth === shape.w ? ' active' : ''}`}
              title={t('selection.shape', { shape: shape.label })}
              aria-pressed={currentWidth === shape.w}
              onClick={() => setStickyWidth(ids, shape.w)}
            >
              <span className={`shape-icon shape-icon-${shape.icon}`} />
              {shape.label}
            </button>
          ))}
          <span className="divider" />
        </>
      )}
      {single?.type === 'sticky' && (
        <>
          <button
            className={`size-button comment-button${commentOpen ? ' active' : ''}`}
            title={t('selection.commentTitle')}
            aria-pressed={commentOpen}
            onClick={() => useBoard.setState({ commentTargetId: commentOpen ? null : single.id })}
          >
            <MessageSquare size={14} />
            {t('selection.comment')}{commentCount > 0 && ` ${commentCount}`}
          </button>
          <span className="divider" />
        </>
      )}
      {pair && (
        <>
          <button
            className="size-button icon-text-button"
            title={t('selection.connectTitle')}
            onClick={() => addConnector(pair[0].id, pair[1].id)}
          >
            <MoveRight size={14} />
            {t('selection.connect')}
          </button>
          <span className="divider" />
        </>
      )}
      {single?.type === 'connector' && (
        <>
          <button
            className="size-button icon-text-button"
            title={t('selection.labelTitle')}
            onClick={() => useBoard.setState({ editingId: single.id })}
          >
            <Type size={14} />
            {t('selection.label')}
          </button>
        </>
      )}
      {direction && (
        <>
          {direction.singles.map(({ head, swapOnly }) => {
            const Icon = swapOnly ? ArrowRightLeft : HEAD_ICONS[head];
            const label = t(swapOnly ? 'selection.head.swap' : `selection.head.${head}`);
            const active = !swapOnly && direction.current === head;
            return (
              <button
                key={swapOnly ? 'swap' : head}
                className={`icon-button direction-button${active ? ' active' : ''}`}
                title={t('selection.directionTitle', { label })}
                aria-label={label}
                aria-pressed={active}
                onClick={() => (swapOnly ? setConnectorHead(ids, 'swap') : setConnectorHead(ids, head))}
              >
                <Icon size={16} />
              </button>
            );
          })}
          <button
            className={`icon-button direction-button${direction.current === 'both' ? ' active' : ''}`}
            title={t('selection.directionTitle', { label: t('selection.head.both') })}
            aria-label={t('selection.head.both')}
            aria-pressed={direction.current === 'both'}
            onClick={() => setConnectorHead(ids, 'both')}
          >
            <direction.bothIcon size={16} />
          </button>
          <span className="divider" />
        </>
      )}
      {type === 'connector' && (
        <>
          {CONNECTOR_LINE_STYLES.map((style) => {
            const Icon = LINE_STYLE_ICONS[style];
            const label = t(`selection.lineStyle.${style}`);
            return (
              <button
                key={style}
                className={`icon-button line-style-button${currentLineStyle === style ? ' active' : ''}`}
                title={t('selection.lineStyleTitle', { label })}
                aria-label={label}
                aria-pressed={currentLineStyle === style}
                onClick={() => setConnectorLineStyle(ids, style)}
              >
                <Icon />
              </button>
            );
          })}
          <span className="divider" />
        </>
      )}
      {selected.some((o) => isBox(o)) && (
        <button
          className="icon-button"
          title={t('selection.duplicateTitle')}
          aria-label={t('selection.duplicate')}
          onClick={duplicateInPlace}
        >
          <Copy size={16} />
        </button>
      )}
      <button
        className="icon-button delete-button"
        title={onlyStamps ? t('selection.removeStampTitle') : t('selection.deleteTitle')}
        aria-label={onlyStamps ? t('selection.removeStamp') : t('common.delete')}
        onClick={() => confirmAndDelete(ids)}
      >
        <Trash2 size={16} />
      </button>
    </div>
  );
}
