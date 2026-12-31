import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { motion, AnimatePresence } from 'motion/react';
import { ICONS, Ic } from './icons.jsx';
import { isVideo } from '../util.js';
import { api } from '../api.js';

// ---------- Popover ----------
export function Popover({ anchor, open, onClose, children, width = 260, align = 'start', className = '' }) {
  const ref = useRef();
  const [pos, setPos] = useState(null);
  useLayoutEffect(() => {
    if (!open || !anchor) return;
    const r = anchor.getBoundingClientRect();
    const vw = window.innerWidth, vh = window.innerHeight;
    let left = align === 'end' ? r.right - width : r.left;
    left = Math.max(8, Math.min(left, vw - width - 8));
    let top = r.bottom + 6;
    const h = ref.current?.offsetHeight || 300;
    if (top + h > vh - 8) top = Math.max(8, r.top - h - 6);
    setPos({ left, top });
  }, [open, anchor, width, align]);
  useEffect(() => {
    if (!open) return;
    const onDown = (e) => {
      if (ref.current?.contains(e.target) || anchor?.contains(e.target)) return;
      if (e.target.closest?.('.pop')) return;
      onClose();
    };
    const onKey = (e) => e.key === 'Escape' && onClose();
    setTimeout(() => document.addEventListener('mousedown', onDown), 0);
    document.addEventListener('keydown', onKey);
    return () => { document.removeEventListener('mousedown', onDown); document.removeEventListener('keydown', onKey); };
  }, [open, anchor, onClose]);
  return createPortal(
    <AnimatePresence>
      {open && (
        <motion.div ref={ref} className={`pop ${className}`} style={{ width, left: pos?.left ?? -9999, top: pos?.top ?? -9999 }}
          initial={{ opacity: 0, y: -4, scale: 0.98 }} animate={{ opacity: 1, y: 0, scale: 1 }} exit={{ opacity: 0, y: -4, scale: 0.98 }}
          transition={{ duration: 0.14, ease: [0.2, 0.8, 0.2, 1] }}>
          {children}
        </motion.div>
      )}
    </AnimatePresence>, document.body);
}

export function usePop() {
  const [anchor, setAnchor] = useState(null);
  return { anchor, open: !!anchor, toggle: (e) => setAnchor(anchor ? null : e.currentTarget), close: () => setAnchor(null), openAt: (el) => setAnchor(el) };
}

export function MenuItem({ icon, children, onClick, danger, hint, active }) {
  return (
    <button className={`menu-item ${danger ? 'danger' : ''} ${active ? 'active' : ''}`} onClick={onClick}>
      {icon != null && <span className="mi-icon">{ICONS[icon] ? <Ic n={icon} /> : icon}</span>}
      <span className="mi-label">{children}</span>
      {hint && <span className="mi-hint">{hint}</span>}
    </button>
  );
}

// ---------- Chip ----------
export const Chip = ({ color = 'gray', children, onRemove }) => (
  <span className={`chip c-${color}`}>{children}{onRemove && <button aria-label="Убрать" onClick={(e) => { e.stopPropagation(); onRemove(); }}><Ic n="x" s={12} /></button>}</span>
);

// ---------- Cover ----------
export function CoverArt({ cover, className = '', play = false }) {
  if (!cover) return <div className={`cover-art grad-none ${className}`} />;
  if (cover.startsWith('grad:')) {
    const key = cover.slice(5);
    return (
      <div className={`cover-art grad grad-${key} ${className}`}>
        <div className="halftone" />
      </div>
    );
  }
  if (isVideo(cover)) return <video className={`cover-art ${className}`} src={cover} muted loop playsInline autoPlay={play} preload="metadata" />;
  return <img className={`cover-art ${className}`} src={cover} alt="" loading="lazy" draggable={false} />;
}

// ---------- Emoji picker ----------
const EMOJI = '🧭 ☀️ 🌙 ✦ 🔥 ⚡️ 🎯 🚀 💸 💰 📊 📈 📉 🧠 💡 📝 ✅ 📌 📎 📁 🗂️ 📅 ⏰ 🎬 🎞️ 📽️ 🎥 📸 🎧 🎵 🎤 🎹 🎨 🖤 ❤️ 🟥 🟨 🟪 ⬛️ 🌐 📡 📱 💻 🛠️ ⚙️ 🔑 🧾 🏷️ 🛒 🎁 ✈️ 🌍 🏙️ 🌊 🌿 🍿 ☕️ 🍷 👟 🧢 💎 👑 🏆 🥇 🧩 🎲 ♟️ 🗝️ 🔮 🪐 🌀 💬 📣 🧲 🫧'.split(' ');
export function EmojiPicker({ onPick }) {
  const [custom, setCustom] = useState('');
  return (
    <div className="emoji-pick">
      <input className="input" aria-label="Свой эмодзи или символ" placeholder="Свой эмодзи или символ…" value={custom} onChange={(e) => setCustom(e.target.value)}
        onKeyDown={(e) => e.key === 'Enter' && custom && onPick(custom.trim())} autoFocus />
      <div className="emoji-grid">
        {EMOJI.map((e) => <button key={e} onClick={() => onPick(e)}>{e}</button>)}
      </div>
      <button className="btn ghost small" onClick={() => onPick(null)}>Убрать иконку</button>
    </div>
  );
}

// ---------- Upload button ----------
export function UploadButton({ accept = 'image/*,video/*', onUploaded, children, className = 'btn ghost small', multiple = false }) {
  const ref = useRef();
  const [busy, setBusy] = useState(false);
  return (
    <>
      <button className={className} onClick={() => ref.current.click()} disabled={busy}>{busy ? 'Загружаю…' : children}</button>
      <input ref={ref} type="file" accept={accept} hidden multiple={multiple} onChange={async (e) => {
        const files = [...e.target.files];
        if (!files.length) return;
        setBusy(true);
        try { for (const f of files) onUploaded(await api.upload(f), f); } finally { setBusy(false); e.target.value = ''; }
      }} />
    </>
  );
}

export function Modal({ open, onClose, children, width = 560, className = '' }) {
  useEffect(() => {
    if (!open) return;
    const k = (e) => e.key === 'Escape' && onClose();
    document.addEventListener('keydown', k);
    return () => document.removeEventListener('keydown', k);
  }, [open, onClose]);
  return createPortal(
    <AnimatePresence>
      {open && (
        <motion.div className="modal-back" onMouseDown={(e) => e.target === e.currentTarget && onClose()}
          initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} transition={{ duration: 0.18 }}>
          <motion.div className={`modal ${className}`} style={{ width }}
            initial={{ opacity: 0, y: 24, scale: 0.97 }} animate={{ opacity: 1, y: 0, scale: 1 }} exit={{ opacity: 0, y: 16, scale: 0.98 }}
            transition={{ type: 'spring', stiffness: 380, damping: 32 }}>
            {children}
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>, document.body);
}

export const Colon = () => <b className="colon">:</b>;
