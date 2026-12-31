import { Ic } from './icons.jsx';
import { useState } from 'react';
import { motion, AnimatePresence } from 'motion/react';
import { api, store, toast, useStore } from '../api.js';
import { ACCENTS, PAPERS, allFonts, contrast, fontCss, hex, lookCss, readLook, veilOf, LOOKS } from '../pagestyle.js';
import { GRADIENTS } from '../util.js';
import ColorPicker from './ColorPicker.jsx';
import { CoverArt, UploadButton } from './ui.jsx';

// Ready looks: one press changes everything, then any part can be tuned
const Seg = ({ label, value, options, onChange, className = '' }) => <div className={`ps-line ${className}`}><span>{label}</span><div className="seg" role="radiogroup" aria-label={label}>{options.map(([v, t, px]) => <button key={v || 'x'} role="radio" aria-label={t} title={t} aria-checked={(value || '') === v} className={(value || '') === v ? 'on' : ''} onClick={() => onChange(v || null)}>{px ? <b style={{ fontSize: px }}>Аа</b> : t}</button>)}</div></div>;

export function FontList({ value, onPick, none }) {
  const fonts = useStore((s) => s.settings.fonts) || [];
  const add = async (r, file) => { const id = `own-${Math.random().toString(36).slice(2, 9)}`; const next = [...fonts, { id, name: file.name.replace(/\.[^.]+$/, '').slice(0, 40), url: r.url }]; await api.setSettings({ fonts: next }); store.set({ settings: { ...store.get().settings, fonts: next } }); toast('Шрифт добавлен'); };
  return (
    <div className="ps-fonts" onMouseDown={(e) => e.preventDefault()}>
      {none && <button className={value ? '' : 'on'} onClick={() => onPick(null)}>{none}</button>}
      {allFonts().map(([id, name]) => <button key={id} className={value === id ? 'on' : ''} style={{ fontFamily: fontCss(id) }} onClick={() => onPick(id)}>{name}</button>)}
      <UploadButton className="ps-own" accept=".ttf,.otf,.woff,.woff2" onUploaded={add}>Добавить свой</UploadButton>
    </div>
  );
}

const TABS = [['looks', 'Готовые'], ['color', 'Цвета'], ['type', 'Шрифты'], ['wall', 'Фон']];
export default function PageStyle({ page, patch, open, onClose }) {
  const [tab, setTab] = useState('looks'), [part, setPart] = useState('accent');
  const themeLight = useStore((s) => s.look.light), look = readLook(page), wall = page.props?.wallpaper;
  const set = (p) => { const next = { ...look, ...p }; for (const k of Object.keys(next)) if (next[k] == null) delete next[k]; patch({ props: { _look: next } }); };
  const paper = hex(look.paper), ink = hex(look.ink), poor = paper && ink && contrast(paper, ink) < 4.5;
  return (
    <AnimatePresence>{open && (
      <motion.aside className="pstyle" aria-label="Оформление страницы" initial={{ x: 40, opacity: 0 }} animate={{ x: 0, opacity: 1 }} exit={{ x: 40, opacity: 0 }} transition={{ type: 'spring', stiffness: 420, damping: 38 }} onKeyDown={(e) => e.key === 'Escape' && onClose()}>
        <header><h2>Оформление<b className="colon">:</b></h2><button className="icon-btn" aria-label="Закрыть" onClick={onClose}><Ic n="x" /></button></header>
        <div className="seg ps-tabs" role="tablist">{TABS.map(([id, t]) => <button key={id} role="tab" aria-selected={tab === id} className={tab === id ? 'on' : ''} onClick={() => setTab(id)}>{t}</button>)}</div>
        <div className="ps-body">
          {tab === 'looks' && <div className="ps-looks">{LOOKS.map(([name, l, w]) => { const own = l.paper || (w || !themeLight ? '#170b0e' : '#f8f4f1'), c = lookCss({ ...l, paper: own }, themeLight).vars; return (
            <button key={name} style={{ background: own, color: c['--text'], fontFamily: fontCss(l.font) }} onClick={() => patch({ props: { _look: l, wallpaper: w } })}>
              {w && <CoverArt cover={w} />}<b style={{ fontFamily: fontCss(l.head) }}>{name}</b><span>Текст и <i style={{ color: c['--red-text'] || l.accent }}>акцент</i></span><em style={{ background: l.accent }} /></button>); })}
          </div>}
          {tab === 'color' && <>
            <div className="seg" role="radiogroup" aria-label="Что красим">{[['accent', 'Акцент'], ['paper', 'Бумага'], ['ink', 'Текст']].map(([v, t]) => <button key={v} role="radio" aria-checked={part === v} className={part === v ? 'on' : ''} onClick={() => setPart(v)}>{t}</button>)}</div>
            <ColorPicker key={part} value={look[part]} presets={part === 'accent' ? ACCENTS : part === 'paper' ? PAPERS : ['#160a0d', '#3a2b2f', '#1d2b46', '#214232', '#6b5b4a', '#ffffff', '#f3e9e2', '#dfe9f5', '#e8f5ee', '#fff4dd', '#efe6ff', '#c9bfc2']} onChange={(v) => set({ [part]: v })} />
            {poor && <p className="hint ps-warn">Текст и бумага слишком похожи, читать будет трудно.</p>}
            {look[part] && <button className="btn ghost small" onClick={() => set({ [part]: null })}>Вернуть цвет темы</button>}
          </>}
          {tab === 'type' && <>
            <h3>Заголовки</h3><FontList value={look.head} onPick={(head) => set({ head })} none="Как в студии" />
            <h3>Текст</h3><FontList value={look.font} onPick={(font) => set({ font })} none="Как в студии" />
            <Seg label="Размер текста" className="ps-size" value={look.size} onChange={(size) => set({ size })} options={[['s', 'Мелкий', 13], ['', 'Обычный', 16], ['l', 'Крупный', 19], ['xl', 'Огромный', 23]]} />
            <Seg label="Ширина" className="ps-width" value={look.width} onChange={(width) => set({ width })} options={[['narrow', 'Узкая'], ['', 'Обычная'], ['wide', 'Широкая'], ['full', 'Вся']]} />
          </>}
          {tab === 'wall' && <>
            <div className="grad-grid">{GRADIENTS.map((g) => <button key={g} aria-label={g.slice(5)} onClick={() => patch({ props: { wallpaper: g } })}><CoverArt cover={g} /></button>)}</div>
            <div className="row-btns"><UploadButton className="btn small" onUploaded={(r) => patch({ props: { wallpaper: r.url } })}>Своё фото или видео</UploadButton>{wall && <button className="btn ghost small" onClick={() => patch({ props: { wallpaper: null } })}>Убрать обои</button>}</div>
            {wall && <label className="ps-range">Затемнение<input type="range" min="0" max="95" value={Math.round((veilOf(look) ?? 0.62) * 100)} onChange={(e) => set({ veil: Number(e.target.value) })} /></label>}
          </>}
        </div>
        <footer><button className="btn ghost small" onClick={() => patch({ props: { _look: null, wallpaper: null } })}>Сбросить всё</button></footer>
      </motion.aside>
    )}</AnimatePresence>
  );
}
