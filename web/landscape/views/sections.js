// Collapsible sections for the overlay (David, 2026-09-29: "the section headings become
// collapsible, accordion-like, to minimise the scrolling"). Which are open is remembered per viewer
// in the browser, a convenience only: without storage every section opens as its default says.

const KEY = 'landscape.sections';
let remembered = null;

function read() {
  if (remembered) return remembered;
  try { remembered = JSON.parse(localStorage.getItem(KEY) ?? '{}') ?? {}; } catch { remembered = {}; }
  return remembered;
}

/** A section as HTML: `key` names it for remembering; `n` is shown beside the title. */
export function section(key, title, body, { n = '', open = true } = {}) {
  const was = read()[key];
  const isOpen = was === undefined ? open : was;
  return `<details class="sec" data-sec="${key}"${isOpen ? ' open' : ''}><summary>${title}${n === '' ? '' : ` <span class="n">${n}</span>`}</summary><div class="sec-body">${body}</div></details>`;
}

/** Remembers each section's state when it is opened or closed. */
export function wireSections(root) {
  for (const d of root.querySelectorAll('details.sec[data-sec]')) {
    d.addEventListener('toggle', () => {
      const r = read();
      r[d.dataset.sec] = d.open;
      try { localStorage.setItem(KEY, JSON.stringify(r)); } catch { /* storage unavailable */ }
    });
  }
}
