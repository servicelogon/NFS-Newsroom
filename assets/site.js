import { itemMatchesQuery } from './search.js';
import { TOPIC_BY_ID } from './news-topics.js';

function readSearchIndex() {
  const node = document.getElementById('nfs-search-index');
  if (!node) return { posts: [], tags: [], tools: [] };
  try {
    const data = JSON.parse(node.textContent);
    return {
      posts: Array.isArray(data.posts) ? data.posts : [],
      tags: Array.isArray(data.tags) ? data.tags : [],
      tools: Array.isArray(data.tools) ? data.tools : [],
    };
  } catch {
    return { posts: [], tags: [], tools: [] };
  }
}

function collectResults(index, articles, query) {
  const q = String(query || '').trim().toLowerCase();
  const posts = index.posts.filter(item => itemMatchesQuery(item, q)).map(item => ({ ...item, kind: 'post', group: 'Posts' }));
  const tools = index.tools.filter(item => itemMatchesQuery(item, q)).map(item => ({ ...item, kind: 'tool', group: 'Tools' }));
  const tags = q
    ? (index.tags || []).filter(item => itemMatchesQuery(item, q)).slice(0, 5).map(item => ({ ...item, kind: 'tag', group: 'Tags' }))
    : [];
  const headlines = articles
    .filter(item => item && typeof item.title === 'string' && typeof item.url === 'string' && itemMatchesQuery({ title: item.title, description: item.summary, source: item.source }, q))
    .slice(0, q ? 20 : 8)
    .map(item => {
      const topic = item.category && item.category !== 'all' ? TOPIC_BY_ID.get(item.category) : null;
      const description = [item.source, topic?.name].filter(Boolean).join(' · ');
      return {
        title: item.title,
        href: item.url,
        description,
        kind: 'news',
        group: 'Newsroom',
        external: true,
      };
    });
  return [...posts, ...tools, ...tags, ...headlines];
}


function initSite() {
  // Newsroom uses this file too; skip menu wiring if the page has no hamburger.
  const menu = document.querySelector('.site-menu');
  const menuSummary = menu?.querySelector('summary');
  const menuNav = menu?.querySelector('nav');
  let menuInertState = null;

  function setMenuInert(active) {
    if (active) {
      if (menuInertState) return;
      const targets = [
        document.querySelector('.skip'),
        document.querySelector('.brand'),
        document.querySelector('.desktop-nav'),
        document.querySelector('.search-toggle'),
        document.querySelector('main'),
        document.querySelector('.site-footer'),
      ].filter(Boolean);
      menuInertState = targets.map(element => [element, element.inert]);
      menuInertState.forEach(([element]) => { element.inert = true; });
    } else if (menuInertState) {
      menuInertState.forEach(([element, wasInert]) => { element.inert = wasInert; });
      menuInertState = null;
    }
  }

  function closeMenu({ restoreFocus = false } = {}) {
    if (!menu) return;
    if (menu.open) menu.open = false;
    menuSummary?.setAttribute('aria-label', 'Open navigation menu');
    document.documentElement.classList.remove('nav-open');
    setMenuInert(false);
    if (restoreFocus) menuSummary?.focus();
  }

  let mobileSearchButton = null;
  if (menu && menuSummary) {
    if (menuNav && !menuNav.querySelector('.mobile-menu-search')) {
      mobileSearchButton = document.createElement('button');
      mobileSearchButton.type = 'button';
      mobileSearchButton.className = 'mobile-menu-search';
      mobileSearchButton.textContent = 'Search';
      menuNav.append(mobileSearchButton);
    }
    menu.addEventListener('toggle', () => {
      menuSummary.setAttribute('aria-label', menu.open ? 'Close navigation menu' : 'Open navigation menu');
      document.documentElement.classList.toggle('nav-open', menu.open);
      setMenuInert(menu.open);
    });
    document.addEventListener('click', event => {
      if (menu.open && !menu.contains(event.target)) closeMenu();
    });
    document.addEventListener('keydown', event => {
      if (!menu.open || document.querySelector('.command-palette:not([hidden])')) return;
      if (event.key === 'Escape') {
        closeMenu({ restoreFocus: true });
        return;
      }
      if (event.key === 'Tab') {
        const focusables = [menuSummary, ...menu.querySelectorAll('nav a[href], nav button:not([disabled])')];
        const first = focusables[0];
        const last = focusables.at(-1);
        if (!first || !last) return;
        if (event.shiftKey && (document.activeElement === first || !menu.contains(document.activeElement))) {
          event.preventDefault();
          last.focus();
        } else if (!event.shiftKey && (document.activeElement === last || !menu.contains(document.activeElement))) {
          event.preventDefault();
          first.focus();
        }
      }
    });
  }

  const index = readSearchIndex();
  const root = document.createElement('div');
  root.className = 'command-palette';
  root.hidden = true;
  root.innerHTML = `
    <div class="command-palette-backdrop" data-palette-dismiss="true"></div>
    <div class="command-palette-dialog" role="dialog" aria-modal="true" aria-labelledby="command-palette-title">
      <div class="command-palette-heading"><p id="command-palette-title" class="command-palette-title">Search the site</p><button type="button" class="command-palette-close" aria-label="Close search" data-palette-dismiss="true">×</button></div>
      <input id="command-palette-input" type="search" maxlength="200" aria-label="Search posts, tools, and headlines" role="combobox" aria-autocomplete="list" aria-controls="command-palette-results" aria-expanded="true" placeholder="Search posts, tools, and headlines" autocomplete="off" spellcheck="false">
      <ul id="command-palette-results" class="command-palette-results" role="listbox" tabindex="-1"></ul>
      <p class="command-palette-empty" hidden>No matching posts, tools, or headlines.</p>
      <p class="command-palette-status" role="status" aria-live="polite"></p><p class="command-palette-hint"><kbd>↑↓</kbd> navigate · <kbd>↵</kbd> open · <kbd>esc</kbd> close</p>
    </div>`;
  document.body.append(root);
  const input = root.querySelector('#command-palette-input');
  const list = root.querySelector('#command-palette-results');
  const empty = root.querySelector('.command-palette-empty');
  const background = [...document.body.children].filter(element => element !== root);
  let backgroundState = [];
  let headlines = [];
  let searchController = null;
  let searchTimer;
  let items = [];
  let active = 0;
  let lastFocus = null;

  function setActive(next) {
    if (!items.length) {
      active = 0;
      input.removeAttribute('aria-activedescendant');
      return;
    }
    active = (next + items.length) % items.length;
    list.querySelectorAll('[role="option"]').forEach((option, index) => {
      option.setAttribute('aria-selected', String(index === active));
      option.classList.toggle('is-active', index === active);
    });
    const current = list.querySelector('[role="option"].is-active');
    if (current) {
      input.setAttribute('aria-activedescendant', current.id);
      current.scrollIntoView({ block: 'nearest' });
    }
  }

  function renderResults(results) {
    items = results;
    list.replaceChildren();
    empty.hidden = results.length !== 0;
    let lastGroup = '';
    results.forEach((item, index) => {
      if (item.group !== lastGroup) {
        lastGroup = item.group;
        const label = document.createElement('li');
        label.className = 'command-palette-group';
        label.setAttribute('role', 'presentation');
        label.textContent = item.group;
        list.append(label);
      }
      const option = document.createElement('li');
      option.id = `command-palette-option-${index}`;
      option.className = 'command-palette-option';
      option.setAttribute('role', 'option');
      option.tabIndex = -1;
      option.dataset.index = String(index);
      const title = document.createElement('span');
      title.className = 'command-palette-option-title';
      title.textContent = item.title;
      const meta = document.createElement('span');
      meta.className = 'command-palette-option-meta';
      meta.textContent = item.description || item.group;
      option.append(title, meta);
      list.append(option);
    });
    setActive(0);
  }

  function refresh() {
    renderResults(collectResults(index, headlines, input.value));
  }
  async function searchNews() {
    searchController?.abort();
    const controller = new AbortController();
    searchController = controller;
    try {
      const response = await fetch('/api/search?query=' + encodeURIComponent(input.value.trim()), { cache: 'no-cache', signal: AbortSignal.any([controller.signal, AbortSignal.timeout(30000)]) });
      if (!response.ok) throw new Error('Headlines unavailable');
      const data = await response.json();
      if (controller.signal.aborted || root.hidden) return;
      headlines = Array.isArray(data.articles) ? data.articles : [];
      refresh();
      root.querySelector('.command-palette-status').textContent = '';
    } catch (error) {
      if (!controller.signal.aborted && !root.hidden) root.querySelector('.command-palette-status').textContent = 'Newsroom search unavailable. Posts and tools are still searchable.';
    }
  }

  function openPalette(returnFocus = null) {
    if (!root.hidden) {
      input.focus();
      input.select();
      return;
    }
    lastFocus = returnFocus || document.activeElement;
    closeMenu();
    backgroundState = background.map(element => [element, element.inert]);
    background.forEach(element => { element.inert = true; });
    root.hidden = false;
    document.body.classList.add('command-palette-open');
    input.value = '';
    refresh();
    input.focus();
    searchNews();
  }

  function closePalette() {
    if (root.hidden) return;
    root.hidden = true;
    searchController?.abort();
    clearTimeout(searchTimer);
    backgroundState.forEach(([element, inert]) => { element.inert = inert; });
    document.body.classList.remove('command-palette-open');
    input.value = '';
    items = [];
    if (lastFocus && typeof lastFocus.focus === 'function') lastFocus.focus();
  }

  function openResult(item) {
    if (!item?.href) return;
    closePalette();
    if (item.external) {
      window.open(item.href, '_blank', 'noopener,noreferrer');
      return;
    }
    location.href = item.href;
  }

  root.addEventListener('click', event => {
    if (event.target.closest('[data-palette-dismiss]')) {
      closePalette();
      return;
    }
    const option = event.target.closest('[role="option"]');
    if (option) openResult(items[Number(option.dataset.index)]);
  });
  document.querySelector('.search-toggle')?.addEventListener('click', () => openPalette());
  mobileSearchButton?.addEventListener('click', () => {
    closeMenu();
    openPalette(document.querySelector('.search-toggle') || menuSummary);
  });
  input.addEventListener('input', () => {
    // Cancel immediately: an earlier response cannot overwrite a newer query.
    searchController?.abort();
    headlines = [];
    refresh();
    clearTimeout(searchTimer);
    searchTimer = setTimeout(searchNews, 150);
  });
  root.addEventListener('keydown', event => {
    if (event.key !== 'Tab') return;
    const close = root.querySelector('.command-palette-close');
    if (!event.shiftKey && document.activeElement === input) { event.preventDefault(); close.focus(); }
    else if (event.shiftKey && document.activeElement === close) { event.preventDefault(); input.focus(); }
  });
  input.addEventListener('keydown', event => {
    if (event.key === 'ArrowDown') {
      event.preventDefault();
      setActive(active + 1);
    } else if (event.key === 'ArrowUp') {
      event.preventDefault();
      setActive(active - 1);
    } else if (event.key === 'Enter') {
      event.preventDefault();
      openResult(items[active]);
    }
  });

  document.addEventListener('keydown', event => {
    const chord = (event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'k' && !event.altKey && !event.shiftKey;
    if (chord) {
      event.preventDefault();
      root.hidden ? openPalette() : closePalette();
      return;
    }
    if (event.key === 'Escape' && !root.hidden) {
      event.preventDefault();
      event.stopPropagation();
      closePalette();
    }
  }, true);
}
function startSite() {
  initSite();
  initDefensiveCodeCopy();
  initToolboxSchematics();
  initFooterContours();
}

function copyTextFallback(text) {
  const area = document.createElement('textarea');
  area.value = text;
  area.setAttribute('readonly', '');
  area.style.position = 'fixed';
  area.style.opacity = '0';
  document.body.append(area);
  area.select();
  const ok = document.execCommand('copy');
  area.remove();
  if (!ok) throw new Error('Copy failed');
}

function initDefensiveCodeCopy() {
  const blocks = document.querySelectorAll('.prose[data-copyable-code="true"] pre');
  for (const pre of blocks) {
    if (pre.closest('.code-block')) continue;
    const wrapper = document.createElement('div');
    wrapper.className = 'code-block';
    pre.parentNode.insertBefore(wrapper, pre);
    wrapper.append(pre);

    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'code-copy';
    button.setAttribute('aria-label', 'Copy code');
    button.textContent = 'Copy';

    const status = document.createElement('span');
    status.className = 'visually-hidden';
    status.setAttribute('role', 'status');
    status.setAttribute('aria-live', 'polite');

    let resetTimer = 0;
    button.addEventListener('click', async () => {
      const text = pre.querySelector('code')?.textContent ?? pre.textContent ?? '';
      try {
        if (navigator.clipboard?.writeText) await navigator.clipboard.writeText(text);
        else copyTextFallback(text);
      } catch {
        try {
          copyTextFallback(text);
        } catch {
          status.textContent = 'Copy failed';
          return;
        }
      }
      clearTimeout(resetTimer);
      button.textContent = 'Copied';
      button.dataset.copied = 'true';
      status.textContent = '';
      status.textContent = 'Code copied to clipboard';
      resetTimer = setTimeout(() => {
        button.textContent = 'Copy';
        delete button.dataset.copied;
        status.textContent = '';
      }, 1800);
    });

    wrapper.append(button, status);
  }
}

function initToolboxSchematics() {
  const row = document.getElementById('passkey-aaguid-lookup');
  const code = row?.querySelector('.lookup-code');
  const answer = row?.querySelector('.lookup-answer');
  if (!row || !code || !answer) return;
  const reduce = matchMedia('(prefers-reduced-motion: reduce)');
  const samples = [
    ['ea9b8d66-4d01-1d21', '-3ce4-b6b48cb575d4', 'Google Password Manager'],
    ['fbfc3007-154e-4ecc', '-8c0b-6e020557d7bd', 'iCloud Keychain'],
    ['bada5566-a7aa-401f', '-bd96-45619a55120d', '1Password'],
  ];
  const defaultLines = ['xxxxxxxx-xxxx-xxxx', '-xxxx-xxxxxxxxxxxx'];
  const defaultAnswer = answer.textContent;
  let timer = 0;
  let index = 0;

  function renderLines(first, second, label) {
    const top = document.createElement('span');
    top.className = 'lookup-line';
    top.textContent = first;
    const bottom = document.createElement('span');
    bottom.className = 'lookup-line';
    bottom.textContent = second;
    code.replaceChildren(top, bottom);
    answer.textContent = label;
  }

  function startCycle() {
    if (reduce.matches || timer) return;
    const [a, b, label] = samples[index % samples.length];
    renderLines(a, b, label);
    index += 1;
    timer = setInterval(() => {
      const [first, second, nextLabel] = samples[index % samples.length];
      renderLines(first, second, nextLabel);
      index += 1;
    }, 1500);
  }

  function stopCycle() {
    clearInterval(timer);
    timer = 0;
    renderLines(defaultLines[0], defaultLines[1], defaultAnswer);
  }

  row.addEventListener('pointerenter', startCycle);
  row.addEventListener('focusin', startCycle);
  row.addEventListener('pointerleave', () => { if (!row.matches(':focus-within')) stopCycle(); });
  row.addEventListener('focusout', event => { if (!row.contains(event.relatedTarget) && !row.matches(':hover')) stopCycle(); });
  reduce.addEventListener('change', () => { if (reduce.matches) stopCycle(); });
}

// A topographic relief of uncharted ground above the footer name, seen at an angle. Contours sit at
// their true height, hills hide what is behind them, and slopes are lit from the upper left.
// The terrain shifts very slowly and the pointer raises a hill under it. One still frame when
// motion is reduced.
function initFooterContours() {
  const canvas = document.querySelector('.footer-contours');
  const ctx = canvas?.getContext('2d');
  if (!ctx) return;
  const reduce = matchMedia('(prefers-reduced-motion: reduce)');
  const cellY = 4; // screen px between ground rows
  const step = 0.12; // noise height between contours
  const relief = 92; // px a noise height of 1 rises, at the near edge
  const depth = 600; // ground units from the near edge to the far one; 1 unit is 1px at the near edge
  const recede = 1.1; // how strongly the far edge shrinks
  const speed = 0.4;
  const tones = 6; // brightness steps from the shaded side to the lit side
  const idleGap = 1000 / 20 - 4; // the drift is slow, so about 20fps is plenty until the pointer arrives
  const activeGap = 1000 / 30 - 4;
  const pointer = { x: 0, y: 0, targetX: 0, targetY: 0, lift: 0, targetLift: 0 };
  let width = 0;
  let height = 0;
  let cellX = 6; // screen px between sight lines; wider on very wide pages to cap the work
  let columns = 0;
  let rows = 0;
  let heights = new Float32Array(0);
  let screenY = new Float32Array(0);
  let clearance = new Float32Array(0); // px above the nearer ground's skyline; negative is hidden
  let scales = new Float32Array(0); // perspective scale of each row, far to near
  let distances = new Float32Array(0); // ground units from the near edge
  let grounds = new Float32Array(0); // screen y of each row at zero height
  let frame = 0;
  let running = false;
  let elapsed = 0;
  let last = 0;

  // Gradient noise over x, y and time, roughly -1 to 1.
  const fade = t => t * t * t * (t * (t * 6 - 15) + 10);
  const mix = (a, b, t) => a + (b - a) * t;
  function corner(ix, iy, iz, x, y, z) {
    let hash = Math.imul(ix, 374761393) ^ Math.imul(iy, 668265263) ^ Math.imul(iz, 1440662683);
    hash = Math.imul(hash ^ (hash >>> 13), 1274126177);
    hash = (hash ^ (hash >>> 16)) & 15;
    const u = hash < 8 ? x : y;
    const v = hash < 4 ? y : hash === 12 || hash === 14 ? x : z;
    return (hash & 1 ? -u : u) + (hash & 2 ? -v : v);
  }
  function noise(x, y, z) {
    const ix = Math.floor(x), iy = Math.floor(y), iz = Math.floor(z);
    const fx = x - ix, fy = y - iy, fz = z - iz;
    const u = fade(fx), v = fade(fy);
    const layer = dz => mix(
      mix(corner(ix, iy, iz + dz, fx, fy, fz - dz), corner(ix + 1, iy, iz + dz, fx - 1, fy, fz - dz), u),
      mix(corner(ix, iy + 1, iz + dz, fx, fy - 1, fz - dz), corner(ix + 1, iy + 1, iz + dz, fx - 1, fy - 1, fz - dz), u),
      v,
    );
    return mix(layer(0), layer(1), fade(fz));
  }

  function size() {
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    width = canvas.clientWidth;
    height = canvas.clientHeight;
    canvas.width = Math.max(1, Math.round(width * dpr));
    canvas.height = Math.max(1, Math.round(height * dpr));
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    const horizon = height * 0.24;
    const near = height + relief; // past the bottom edge, so even high ground fills the frame
    cellX = Math.max(6, width / 300);
    columns = Math.ceil(width / cellX) + 1;
    rows = Math.ceil((near - horizon) / cellY) + 1;
    heights = new Float32Array(columns * rows);
    screenY = new Float32Array(columns * rows);
    clearance = new Float32Array(columns * rows);
    scales = new Float32Array(rows);
    distances = new Float32Array(rows);
    grounds = new Float32Array(rows);
    const far = 1 / (1 + recede);
    for (let row = 0; row < rows; row++) {
      const t = row / (rows - 1);
      scales[row] = far + (1 - far) * t;
      distances[row] = ((1 / scales[row] - 1) / recede) * depth;
      grounds[row] = horizon + (near - horizon) * t;
    }
  }

  // The ground point under a screen position, ignoring relief.
  function locate(x, y) {
    const row = Math.max(0, Math.min(rows - 1, Math.round((y - grounds[0]) / cellY)));
    return [(x - width / 2) / scales[row], distances[row]];
  }

  // Each grid column is one line of sight, so walking it from near to far finds what is hidden.
  function survey(seconds) {
    for (let column = 0; column < columns; column++) {
      let skyline = Infinity;
      for (let row = rows - 1; row >= 0; row--) {
        const at = row * columns + column;
        const x = (column * cellX - width / 2) / scales[row];
        const y = distances[row];
        let value = noise(x / 290 + seconds * 0.014 + 40, y / 250, seconds * 0.03)
          + 0.2 * noise(x / 135 + 9, y / 135 + seconds * 0.02, seconds * 0.045 + 7);
        if (pointer.lift > 0.001) {
          value += pointer.lift * 0.6 * Math.exp(-((x - pointer.x) ** 2 + (y - pointer.y) ** 2) / 12000);
        }
        heights[at] = value;
        screenY[at] = grounds[row] - value * relief * scales[row];
        clearance[at] = Math.min(40, skyline - screenY[at]);
        skyline = Math.min(skyline, screenY[at]);
      }
    }
  }

  // How far a cell faces the light, as a tone index.
  function toneOf(row, a, b, c, d, column) {
    const across = (b - a + c - d) / 2 / (cellX / scales[row]);
    const along = (d - a + c - b) / 2;
    const drift = (column * cellX - width / 2) * (1 / scales[row + 1] - 1 / scales[row]);
    const toward = (along - across * drift) / (distances[row] - distances[row + 1]);
    const facing = (across * 0.7 - toward * 0.7) / (Math.hypot(across, toward) || 1);
    return Math.max(0, Math.min(tones - 1, Math.floor(((facing + 1) / 2) * tones)));
  }

  // Marching squares, with each piece clipped where the ground in front hides it.
  function trace(paths) {
    // Crossing on each edge: x, y, clearance.
    const cut = [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0];
    const edge = (slot, from, to, x0, x1, level) => {
      const t = (level - heights[from]) / (heights[to] - heights[from]);
      cut[slot] = x0 + (x1 - x0) * t;
      cut[slot + 1] = screenY[from] + (screenY[to] - screenY[from]) * t;
      cut[slot + 2] = clearance[from] + (clearance[to] - clearance[from]) * t;
    };
    const join = (path, p, q) => {
      let x0 = cut[p], y0 = cut[p + 1], x1 = cut[q], y1 = cut[q + 1];
      const c0 = cut[p + 2], c1 = cut[q + 2];
      if (c0 < 0 && c1 < 0) return;
      const t = c0 / (c0 - c1);
      if (c0 < 0) { x0 += (x1 - x0) * t; y0 += (y1 - y0) * t; }
      else if (c1 < 0) { x1 = x0 + (x1 - x0) * t; y1 = y0 + (y1 - y0) * t; }
      path.moveTo(x0, y0);
      path.lineTo(x1, y1);
    };
    for (let row = 0; row < rows - 1; row++) {
      for (let column = 0; column < columns - 1; column++) {
        const ia = row * columns + column, ib = ia + 1, id = ia + columns, ic = id + 1;
        const a = heights[ia], b = heights[ib], c = heights[ic], d = heights[id];
        const top = Math.floor(Math.max(a, b, c, d) / step);
        let index = Math.floor(Math.min(a, b, c, d) / step) + 1;
        if (index > top) continue;
        if (clearance[ia] < 0 && clearance[ib] < 0 && clearance[ic] < 0 && clearance[id] < 0) continue;
        if (Math.min(screenY[ia], screenY[ib], screenY[ic], screenY[id]) > height + 2) continue;
        const x0 = column * cellX, x1 = x0 + cellX;
        const path = paths[toneOf(row, a, b, c, d, column)];
        for (; index <= top; index++) {
          const level = index * step;
          const code = (a > level ? 1 : 0) | (b > level ? 2 : 0) | (c > level ? 4 : 0) | (d > level ? 8 : 0);
          if (code === 0 || code === 15) continue;
          // Slots: 0 top, 3 right, 6 bottom, 9 left.
          if (a > level !== b > level) edge(0, ia, ib, x0, x1, level);
          if (b > level !== c > level) edge(3, ib, ic, x1, x1, level);
          if (d > level !== c > level) edge(6, id, ic, x0, x1, level);
          if (a > level !== d > level) edge(9, ia, id, x0, x0, level);
          if (code === 1 || code === 14) join(path, 9, 0);
          else if (code === 2 || code === 13) join(path, 0, 3);
          else if (code === 3 || code === 12) join(path, 9, 3);
          else if (code === 4 || code === 11) join(path, 3, 6);
          else if (code === 6 || code === 9) join(path, 0, 6);
          else if (code === 7 || code === 8) join(path, 9, 6);
          else if (code === 5) { join(path, 9, 0); join(path, 3, 6); }
          else { join(path, 0, 3); join(path, 9, 6); }
        }
      }
    }
  }

  function draw() {
    if (!width || !height) return;
    survey((elapsed / 1000) * speed);
    const paths = Array.from({ length: tones }, () => new Path2D());
    trace(paths);
    ctx.clearRect(0, 0, width, height);
    ctx.lineCap = 'round';
    ctx.strokeStyle = getComputedStyle(canvas).color;
    paths.forEach((path, tone) => {
      const light = tone / (tones - 1);
      ctx.globalAlpha = 0.3 + 0.7 * light;
      ctx.lineWidth = 0.9 + 0.5 * light;
      ctx.stroke(path);
    });
    ctx.globalAlpha = 1;
  }

  function tick(now) {
    frame = requestAnimationFrame(tick);
    const delta = now - last;
    const active = pointer.targetLift > 0 || pointer.lift > 0.01;
    if (delta < (active ? activeGap : idleGap)) return;
    last = now;
    elapsed += Math.min(delta, 100); // resumes where it paused
    pointer.x += (pointer.targetX - pointer.x) * 0.2;
    pointer.y += (pointer.targetY - pointer.y) * 0.2;
    pointer.lift += (pointer.targetLift - pointer.lift) * 0.12;
    draw();
  }

  function start() {
    if (running || reduce.matches) return;
    running = true;
    last = performance.now();
    frame = requestAnimationFrame(tick);
  }

  function stop() {
    running = false;
    cancelAnimationFrame(frame);
  }

  function hold() {
    stop();
    pointer.lift = pointer.targetLift = 0;
    draw();
  }

  canvas.addEventListener('pointermove', event => {
    if (reduce.matches) return;
    const rect = canvas.getBoundingClientRect();
    [pointer.targetX, pointer.targetY] = locate(event.clientX - rect.left, event.clientY - rect.top);
    if (pointer.lift < 0.02) { pointer.x = pointer.targetX; pointer.y = pointer.targetY; }
    pointer.targetLift = 1;
  });
  for (const type of ['pointerleave', 'pointercancel']) {
    canvas.addEventListener(type, () => { pointer.targetLift = 0; });
  }

  let visible = false;
  size();
  draw();
  reduce.addEventListener('change', () => { if (reduce.matches) hold(); else if (visible) start(); });
  new ResizeObserver(() => { size(); draw(); }).observe(canvas);
  new IntersectionObserver(([entry]) => {
    visible = entry.isIntersecting;
    visible ? start() : stop();
  }).observe(canvas);
}
if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', startSite, { once: true });
else startSite();
