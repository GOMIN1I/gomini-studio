import { useEffect } from 'react';
import { AnimatePresence, MotionConfig, motion } from 'motion/react';
import { useStore, store, api, refreshTree, refreshSettings, refreshDevice, connectEvents, onEvent, isMobile } from './api.js';
import { Grip } from './components/Grip.jsx';
import { panels, setPanel, usePanels } from './panels.js';
import { Dock, Sidebar } from './components/Sidebar.jsx';
import { Templates } from './components/db/Looks.jsx';
import { loadFonts } from './pagestyle.js';
import { Palette, Peek, Trash, Toast } from './components/Shell.jsx';
import Settings from './components/SettingsView.jsx';
import Backdrop from './components/Backdrop.jsx';
import Capture from './components/Capture.jsx';
import { Ic } from './components/icons.jsx';
import Tour from './components/Tour.jsx';
import { PairModal, Onboarding } from './components/DeviceSync.jsx';
import PageView from './components/PageView.jsx';
import People from './components/People.jsx';
import { SharePage, Showcase } from './components/Share.jsx';
import { bootHub } from './hub.js';
import { startReminders } from './notify.js';

/** Hides or brings back everything on the left. If both panels were hidden one by one, both return. */
function toggleSide() {
  const { sidebar } = store.get(), p = panels();
  if (!isMobile() && !(p.rail + p.deck)) { setPanel('rail', { off: false }); setPanel('deck', { off: false }); store.set({ sidebar: true }); } else store.set({ sidebar: !sidebar });
}

export default function App() {
  const route = useStore((s) => s.route);
  const sidebar = useStore((s) => s.sidebar), pan = usePanels();
  const { tree, treeLoaded, device } = useStore((s) => s);
  const zone = useStore((s) => s.settings.timezone); // a new zone redraws every date on the page
  const paper = useStore((s) => s.paper);
  const fonts = useStore((s) => s.settings.fonts); loadFonts(fonts);
  const empty = treeLoaded && tree.length === 0 && device?.platform === 'ios';

  useEffect(() => {
    refreshTree(); refreshSettings(); refreshDevice(); connectEvents(); startReminders(); bootHub();
    let t;
    const off = onEvent((ev) => {
      clearTimeout(t);
      t = setTimeout(() => { refreshTree(); if (ev.ids?.includes('settings')) refreshSettings(); if (ev.ids?.includes('device') || ev.ids?.includes('settings')) refreshDevice(); }, 150);
    });
    const key = (e) => {
      if ((e.metaKey || e.ctrlKey) && (e.key.toLowerCase() === 'k' || e.code === 'KeyK')) { e.preventDefault(); store.set({ palette: !store.get().palette }); }
      if ((e.metaKey || e.ctrlKey) && !e.shiftKey && e.code === 'KeyJ') { e.preventDefault(); store.set({ capture: !store.get().capture }); }
      if ((e.metaKey || e.ctrlKey) && e.key === '\\') { e.preventDefault(); toggleSide(); }
    };
    document.addEventListener('keydown', key);
    return () => { off(); document.removeEventListener('keydown', key); };
  }, []);

  // the personal calendar page is created on first launch (fixed id, so devices converge on one page)
  useEffect(() => {
    if (!treeLoaded || device?.platform === 'ios' && tree.length === 0) return;
    if (!tree.some((t) => t.special === 'calendar') && !tree.some((t) => t.id === 'calendar')) {
      api.create({ id: 'calendar', title: 'Календарь', icon: '🗓️', special: 'calendar', sort: 1.5 }).then(refreshTree).catch(() => {});
    }
  }, [treeLoaded, tree.length]); // eslint-disable-line react-hooks/exhaustive-deps

  if (empty) return <MotionConfig reducedMotion="user"><Backdrop /><Onboarding /><Toast /></MotionConfig>;

  return (
    <MotionConfig reducedMotion="user">
    <Backdrop calm={!['home', 'studio', 'money'].includes(route.page)} />
    <div className={`app ${sidebar ? '' : 'no-side'} ${paper ? 'on-paper' : ''}`}>
      {sidebar && <button className="side-backdrop" aria-label="Закрыть панель" tabIndex={-1} onClick={() => store.set({ sidebar: false, space: null })} />}
      <Sidebar />
      <main className="main">
        <button className="side-toggle" onClick={toggleSide} aria-label={sidebar && pan.rail + pan.deck ? 'Спрятать панели слева' : 'Показать панели слева'} title="Панели слева, ⌘\"><Ic n={sidebar && pan.rail + pan.deck ? 'left' : 'right'} /></button>
        <AnimatePresence mode="wait">
          <motion.div key={route.page} className="route" initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -4 }} transition={{ duration: 0.22, ease: [0.16, 1, 0.3, 1] }}>
            {route.page === 'people' ? <People /> : <PageView key={zone || 'device'} id={route.page} />}
          </motion.div>
        </AnimatePresence>
      </main>
      {sidebar && !isMobile() && <><Grip k="rail" />{pan.rail + pan.deck > 0 && <Grip k="deck" />}</>}
      <Dock />
      <Peek />
      <Palette />
      <Settings />
      <Trash />
      <PairModal />
      <SharePage />
      <Showcase />
      <Templates />
      <Capture />
      <Toast />
    </div>
    <Tour />
    </MotionConfig>
  );
}
