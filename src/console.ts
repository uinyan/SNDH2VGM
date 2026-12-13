import type {Level} from './engine';

interface Entry { id: number; level?: Level; text: string; node?: HTMLSpanElement }
const LOG_LIMIT = 2400; // Per stream; verbose output cannot evict ordinary messages.

export function conversionConsole(term: HTMLElement, debug: HTMLInputElement) {
  const normal: Entry[] = [], details: Entry[] = [];
  let serial = 0, rendered = 0, frame = 0;

  function flush() {
    cancelAnimationFrame(frame);
    frame = 0;
    const entries = normal.filter(entry => entry.id > rendered);
    if (debug.checked) entries.push(...details.filter(entry => entry.id > rendered));
    rendered = serial;
    if (!entries.length) return;
    const bottom = term.scrollHeight-term.scrollTop-term.clientHeight < 12;
    const fragment = document.createDocumentFragment();
    for (const entry of entries.sort((a,b) => a.id-b.id)) {
      const line = entry.node = document.createElement('span');
      if (entry.level) line.dataset.level = entry.level;
      const label = entry.level === 'ERROR' ? 'FAIL' : entry.level;
      line.textContent = `${label ? `[${label}] ` : ''}${entry.text}\n`;
      fragment.append(line);
    }
    term.append(fragment);
    if (bottom) term.scrollTop = term.scrollHeight;
  }
  debug.onchange = () => {
    for (const entry of [...normal,...details]) entry.node = undefined;
    term.replaceChildren();
    rendered = 0;
    flush();
  };
  return {
    flush,
    log(level: Level | undefined, text: string, verbose = false) {
      const entries = verbose ? details : normal;
      if (entries.length >= LOG_LIMIT)
        for (const entry of entries.splice(0,128)) entry.node?.remove();
      entries.push({id:++serial,level,text});
      if ((!verbose || debug.checked) && !frame) frame = requestAnimationFrame(flush);
    },
    clear() {
      cancelAnimationFrame(frame);
      frame = serial = rendered = 0;
      normal.length = details.length = 0;
      term.replaceChildren();
    },
    text() { flush(); return term.textContent ?? ''; }
  };
}
