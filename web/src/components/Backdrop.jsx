import { useEffect, useRef } from 'react';
import { useStore } from '../api.js';
import { startSilk } from '../silk.js';
import { CoverArt } from './ui.jsx';

/** The surface everything floats on: living silk, or the wallpaper chosen for the open page. */
export default function Backdrop({ calm }) {
  const look = useStore((s) => s.look);
  const wallpaper = useStore((s) => s.wallpaper);
  const paper = useStore((s) => s.paper), veil = useStore((s) => s.veil);
  const ref = useRef();
  const silk = useRef(null);
  const live = !wallpaper && !paper && look.motion !== 'off';
  useEffect(() => {
    if (!live) return undefined;
    const still = look.motion === 'still' || window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    silk.current = startSilk(ref.current, { light: look.light, still });
    return () => { silk.current?.stop(); silk.current = null; };
  }, [live, look.motion]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { silk.current?.setLight(look.light); }, [look.light]);
  return (
    <div className={`backdrop ${calm ? 'calm' : ''} ${wallpaper ? 'papered' : ''}`} aria-hidden="true" style={paper ? { background: paper } : undefined}>
      {live && <canvas key={look.motion} ref={ref} />}
      {wallpaper && <CoverArt cover={wallpaper} play />}
      {(!paper || wallpaper) && <i style={wallpaper ? { ...(veil != null ? { opacity: veil } : {}), ...(paper ? { background: paper } : {}) } : undefined} />}
    </div>
  );
}
