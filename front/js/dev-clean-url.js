// Preserve same-document fragment links when a legacy base URL is present.
document.addEventListener('click', (event) => {
  const link = event.target instanceof Element && event.target.closest('a[href^="#"]');
  if (!link || event.defaultPrevented || event.button !== 0 || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
  const hash = link.getAttribute('href');
  event.preventDefault();
  if (hash !== '#') location.hash = hash;
}, false);
