export function installColumnFocus() {
  if (!navigator.maxTouchPoints) return;
  const selector = 'table.contrastbg > tbody > tr > td[width="50%"]';
  const style = document.createElement("style");
  style.textContent = `
    ${selector} { touch-action: manipulation }
    .officium-reading-zoom { overflow-x: auto; overflow-anchor: none }
    .officium-reading-zoom > table {
      box-sizing: border-box;
      width: var(--officium-table-width);
      zoom: var(--officium-table-scale);
      margin-inline: 0;
    }
  `;
  document.head.append(style);
  let zoomed: {table:HTMLTableElement; viewport:HTMLDivElement} | undefined;

  function toggleZoom(cell: HTMLTableCellElement, target: Element, touchY: number) {
    const table = cell.closest("table")!;
    const columnWidth = cell.getBoundingClientRect().width;
    const offsetInTarget = touchY - target.getBoundingClientRect().top;
    const reset = zoomed?.table === table;
    if (zoomed) {
      zoomed.viewport.replaceWith(zoomed.table);
      zoomed = undefined;
    }
    if (!reset) {
      // Keep the original table width so both columns keep their line breaks.
      const tableWidth = table.getBoundingClientRect().width;
      const viewport = document.createElement("div");
      viewport.className = "officium-reading-zoom";
      table.replaceWith(viewport);
      viewport.append(table);
      const screenWidth = window.visualViewport?.width ?? window.innerWidth;
      const visibleWidth = Math.min(viewport.clientWidth, screenWidth);
      if (visibleWidth <= columnWidth) {
        viewport.replaceWith(table);
        return;
      }
      viewport.style.setProperty("--officium-table-width", tableWidth + "px");
      viewport.style.setProperty("--officium-table-scale", String(visibleWidth / columnWidth));
      viewport.scrollLeft = cell.getBoundingClientRect().left - viewport.getBoundingClientRect().left;
      zoomed = {table, viewport};
    }
    const scaleChange = cell.getBoundingClientRect().width / columnWidth;
    const scroll = target.getBoundingClientRect().top + offsetInTarget * scaleChange - touchY;
    window.scrollBy({top:scroll, behavior:"instant"});
  }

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
      toggleZoom(cell, target!, touch.clientY);
      previous = undefined;
    } else previous = {time, cell, x:touch.clientX, y:touch.clientY};
  }, {passive:false});
}
