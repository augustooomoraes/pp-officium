export function installColumnFocus() {
  if (!navigator.maxTouchPoints) return;
  const selector = 'table.contrastbg > tbody > tr > td[width="50%"]';
  const style = document.createElement("style");
  style.textContent = `
    ${selector} { touch-action: manipulation }
    html[data-reading-column="1"] ${selector}:nth-child(2),
    html[data-reading-column="2"] ${selector}:first-child { display: none }
    html[data-reading-column] ${selector} { width: 100%; zoom: 1.4; overflow-wrap: anywhere }
  `;
  document.head.append(style);
  let previous: {time:number; cell:Element; x:number; y:number} | undefined;
  let start: {x:number; y:number} | undefined;
  document.addEventListener("touchstart", event => {
    const touch = event.touches[0];
    start = event.touches.length === 1 ? {x:touch.clientX, y:touch.clientY} : undefined;
    if (!start) previous = undefined;
  }, {passive:true});
  document.addEventListener("touchcancel", () => { previous = start = undefined; });
  document.addEventListener("touchend", event => {
    const touch = event.changedTouches[0];
    const target = event.target instanceof Element ? event.target : null;
    const cell = target?.closest<HTMLTableCellElement>(selector);
    if (!start || !cell || cell.parentElement?.children.length !== 2 ||
        target?.closest("a,button,input,select,textarea,label") ||
        Math.hypot(start.x - touch.clientX, start.y - touch.clientY) > 16) {
      previous = undefined;
      return;
    }
    start = undefined;
    const time = performance.now();
    if (previous?.cell === cell && time - previous.time < 360 &&
        Math.hypot(previous.x - touch.clientX, previous.y - touch.clientY) < 28) {
      event.preventDefault();
      const y = target!.getBoundingClientRect().top;
      const root = document.documentElement;
      if (root.dataset.readingColumn) delete root.dataset.readingColumn;
      else root.dataset.readingColumn = String(cell.cellIndex + 1);
      window.scrollBy(0, target!.getBoundingClientRect().top - y);
      previous = undefined;
    } else previous = {time, cell, x:touch.clientX, y:touch.clientY};
  }, {passive:false});
}
