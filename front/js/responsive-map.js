// Keep the original map and feed nodes mounted; only change their layout.
const root = document.querySelector('.home-layout, .cm-room-layout');
if (root) {
  const home = root.classList.contains('home-layout');
  const media = matchMedia(home ? '(max-width: 1250px)' : '(max-width: 1180px)');
  const bar = root.querySelector('.okito-view-switch');
  const feed = root.querySelector(home ? '.timeline' : '.cm-column:not(.cm-side)');
  const map = root.querySelector(home ? '.map-area' : '.cm-side');
  const header = document.querySelector('.site-header');
  let view = 'feed';
  const activeTab = () => feed.querySelector('.timeline-tab.active')?.dataset.tab || 'all';
  function measure() {
    root.style.setProperty('--okito-header-height', `${header?.getBoundingClientRect().height || 0}px`);
    if (bar.offsetWidth) root.style.setProperty('--okito-panel-width', `${bar.offsetWidth}px`);
  }
  function render() {
    root.dataset.view = view;
    feed.inert = media.matches && view !== 'feed';
    map.inert = media.matches && view !== 'map';
    bar.querySelectorAll('button').forEach(b => b.setAttribute('aria-pressed', String(b.dataset.okitoView === view && (!home || view === 'map' || b.dataset.okitoTab === activeTab()))));
    measure();
  }
  function select(next, scroll = false) {
    if (!media.matches) return;
    view = next; render();
    if (scroll) {
      const top = root.getBoundingClientRect().top + window.scrollY - (header?.getBoundingClientRect().height || 0);
      window.scrollTo({top: Math.max(0, top), behavior: 'auto'});
    }
  }
  bar.addEventListener('click', e => {
    const b = e.target.closest('button[data-okito-view]');
    if (b) {
      if (home && b.dataset.okitoTab) {
        feed.querySelector(`.timeline-tab[data-tab="${b.dataset.okitoTab}"]`)?.click();
      }
      select(b.dataset.okitoView, true);
    }
  });
  if (home) feed.querySelector('.timeline-tabs')?.addEventListener('click', render);
  document.addEventListener('okito:show-map', () => select('map'));
  root.classList.add('okito-view-ready');
  media.addEventListener('change', render);
  if (window.ResizeObserver) { const observer = new ResizeObserver(measure); observer.observe(bar); if (header) observer.observe(header); }
  window.addEventListener('resize', measure);
  render();
}
