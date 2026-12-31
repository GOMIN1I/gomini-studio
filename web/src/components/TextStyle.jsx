import { useState } from 'react';
import { createStyleSpec } from '@blocknote/core';
import { FormattingToolbar, getFormattingToolbarItems, useBlockNoteEditor, useEditorState } from '@blocknote/react';
import { fontCss, hex } from '../pagestyle.js';
import ColorPicker from './ColorPicker.jsx';
import { FontList } from './PageStyle.jsx';
import { Popover } from './ui.jsx';

// Styles for any selected word or letter. The value is checked before it reaches the CSS: a page may come from someone else.
const spec = (type, apply) => createStyleSpec({ type, propSchema: 'string' }, {
  render: (value) => { const dom = document.createElement('span'); dom.dataset.gm = type; dom.dataset.v = value || ''; apply(dom.style, value); return { dom, contentDOM: dom }; },
  parse: (el) => (el.dataset?.gm === type ? el.dataset.v || undefined : undefined),
});
export const textStyles = {
  ink: spec('ink', (s, v) => { if (hex(v)) s.color = hex(v); }),
  mark: spec('mark', (s, v) => { if (hex(v)) { s.backgroundColor = hex(v); s.borderRadius = '.2em'; s.padding = '.05em .15em'; } }),
  face: spec('face', (s, v) => { const f = fontCss(v); if (f) s.fontFamily = f; }),
  fsize: spec('fsize', (s, v) => { const n = Number(v); if (n >= 0.5 && n <= 6) { s.fontSize = `${n}em`; s.lineHeight = '1.15'; } }),
};
const SIZES = [['0.75', 'XS'], ['', 'M'], ['1.4', 'L'], ['2', 'XL'], ['3.2', '2XL'], ['5', '3XL']];
const INKS = ['#e8503a', '#f08a24', '#e0b400', '#6fae3a', '#0aa17f', '#1f9fd0', '#3563e9', '#7a55e8', '#c14fd6', '#ee6fa0', '#ffffff', '#160a0d'];

function TypeButton() {
  const editor = useBlockNoteEditor(), [anchor, setAnchor] = useState(null), [part, setPart] = useState('ink');
  const st = useEditorState({ editor, selector: ({ editor: e }) => e.getActiveStyles() }) || {};
  const put = (k, v) => { if (v) editor.addStyles({ [k]: v }); else if (editor.getActiveStyles()[k]) editor.removeStyles({ [k]: editor.getActiveStyles()[k] }); };
  return (
    <>
      <button type="button" className={`ts-btn ${anchor ? 'on' : ''}`} aria-label="Шрифт, цвет и размер" title="Шрифт, цвет и размер" onMouseDown={(e) => e.preventDefault()} onClick={(e) => setAnchor(anchor ? null : e.currentTarget)}><b style={{ color: hex(st.ink) || undefined, fontFamily: fontCss(st.face) }}>Аа</b></button>
      <Popover anchor={anchor} open={!!anchor} onClose={() => setAnchor(null)} width={292} className="ts-pop">
        <div className="menu-pad" onMouseDown={(e) => e.preventDefault()}>
          <div className="seg">{[['ink', 'Цвет'], ['mark', 'Маркер'], ['face', 'Шрифт'], ['fsize', 'Размер']].map(([v, t]) => <button key={v} className={part === v ? 'on' : ''} onClick={() => setPart(v)}>{t}</button>)}</div>
          {(part === 'ink' || part === 'mark') && <><ColorPicker key={part} field={false} presets={INKS} value={st[part]} onChange={(v) => put(part, v)} /><button className="btn ghost small" onClick={() => put(part, null)}>Убрать</button></>}
          {part === 'face' && <FontList value={st.face} onPick={(v) => put('face', v)} none="Как на странице" />}
          {part === 'fsize' && <div className="ts-sizes">{SIZES.map(([v, t]) => <button key={t} className={(st.fsize || '') === v ? 'on' : ''} onClick={() => put('fsize', v)}>{t}</button>)}</div>}
        </div>
      </Popover>
    </>
  );
}
export const TextToolbar = (props) => <FormattingToolbar {...props}>{getFormattingToolbarItems(props.blockTypeSelectItems)}<TypeButton key="type" /></FormattingToolbar>;
