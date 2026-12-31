// A tap on the iPhone status bar arrives here from the app: whatever is scrolled on screen goes back to its top.
export function toTop() {
  const seen = document.elementsFromPoint(window.innerWidth / 2, window.innerHeight * 0.45);
  for (const el of seen) for (let e = el; e && e !== document.body; e = e.parentElement) {
    if (e.scrollTop > 0 && /auto|scroll/.test(getComputedStyle(e).overflowY)) { e.scrollTo({ top: 0, behavior: 'smooth' }); return true; }
  }
  return false;
}
window.__toTop = toTop;
