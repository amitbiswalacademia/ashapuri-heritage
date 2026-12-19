(() => {
  'use strict';

  const catalogue = window.heritageViews;
  const assetRevision = '?v=ashapuri-detail-2';
  const clamp = (value, low, high) => Math.min(high, Math.max(low, value));
  const wrap = (value, length) => (value % length + length) % length;
  const reduceMotion = matchMedia('(prefers-reduced-motion: reduce)');
  const film = document.querySelector('#showcase-film');
  if (film && !reduceMotion.matches) {
    film.muted = true;
    film.play().catch(() => {});
  }

  for (const panel of document.querySelectorAll('[data-viewer]')) setup(panel);

  function setup(panel) {
    const stage = panel.querySelector('.model-stage');
    const frame = panel.querySelector('.model-image');
    const options = panel.querySelector('.view-options');
    const caption = panel.querySelector('.view-status');
    const modes = [...panel.querySelectorAll('[data-area]')];
    const pointers = new Map();
    const images = new Map();
    const minus = panel.querySelector('[data-action=out]');
    const plus = panel.querySelector('[data-action=in]');
    let group, angleGroup, view, row, column, presetIndex, resetIndex, zoom, x, y;
    let wantedUrl;
    let remainderX = 0, remainderY = 0;

    function byAngle(r, c) {
      return 'media/' + angleGroup + '/' + r + '-' + String(c).padStart(2, '0') + '.webp' + assetRevision;
    }

    function getImage(src) {
      if (!images.has(src)) {
        const image = new Image();
        image.src = src;
        images.set(src, image);
        if (images.size > 30) images.delete(images.keys().next().value);
      }
      return images.get(src);
    }

    function display(src) {
      wantedUrl = src;
      const image = getImage(src);
      if (image.complete && image.naturalWidth) {
        frame.src = src;
      } else {
        image.decode().then(() => {
          if (wantedUrl === src) frame.src = src;
        }).catch(() => {});
      }
    }

    function fit() {
      const allowance = (zoom - 1) / 2 + 0.13;
      x = clamp(x, -stage.clientWidth * allowance, stage.clientWidth * allowance);
      y = clamp(y, -stage.clientHeight * allowance, stage.clientHeight * allowance);
      frame.style.transform = 'translate(' + x + 'px, ' + y + 'px) scale(' + zoom + ')';
      minus.disabled = zoom <= 1;
      plus.disabled = zoom >= 3;
    }

    function zoomBy(amount) {
      zoom = clamp(zoom * amount, 1, 3);
      fit();
    }

    function pan(dx, dy) {
      x += dx;
      y += dy;
      fit();
    }

    function markPreset() {
      [...options.children].forEach((item, index) => {
        item.setAttribute('aria-pressed', String(index === presetIndex));
      });
    }

    function openPreset(index) {
      presetIndex = resetIndex = index;
      const [label, startRow, startColumn, orbitGroup] = view.presets[index];
      angleGroup = orbitGroup ?? group;
      row = startRow;
      column = startColumn;
      zoom = 1;
      x = y = remainderX = remainderY = 0;
      display('media/' + group + '/view-' + index + '.webp' + assetRevision);
      frame.alt = label;
      caption.textContent = index ? label + ' · Rendered view' : view.caption;
      markPreset();
      fit();
    }

    function area(key) {
      group = key;
      view = catalogue[group];
      for (const mode of modes) {
        mode.setAttribute('aria-pressed', String(mode.dataset.area === group));
      }
      options.replaceChildren(...view.presets.map(([title], index) => {
        const button = document.createElement('button');
        button.type = 'button';
        button.textContent = title;
        button.addEventListener('click', () => openPreset(index));
        return button;
      }));
      openPreset(view.defaultPreset ?? 0);
    }

    function turn(dc, dr) {
      if (!dc && !dr) return;
      const next = column + dc;
      const c = view.wrap ? wrap(next, view.columns) : clamp(next, 0, view.columns - 1);
      const r = clamp(row + dr, 0, view.rows - 1);
      if (c === column && r === row && presetIndex === -1) return;
      row = r;
      column = c;
      presetIndex = -1;
      markPreset();
      display(byAngle(row, column));
      for (const offset of [-1, 1]) {
        const nextColumn = view.wrap ? wrap(column + offset, view.columns) : clamp(column + offset, 0, view.columns - 1);
        getImage(byAngle(row, nextColumn));
      }
    }

    function drag(dx, dy) {
      remainderX += dx;
      remainderY += dy;
      const stepX = Math.trunc(remainderX / 13);
      const stepY = Math.trunc(remainderY / 32);
      remainderX -= stepX * 13;
      remainderY -= stepY * 32;
      turn(stepX, -stepY);
    }

    function separation() {
      const [a, b] = pointers.values();
      return Math.hypot(a.x - b.x, a.y - b.y);
    }

    for (const button of modes) button.addEventListener('click', () => area(button.dataset.area));
    minus.addEventListener('click', () => zoomBy(.8));
    plus.addEventListener('click', () => zoomBy(1.25));
    panel.querySelector('[data-action=reset]').addEventListener('click', () => openPreset(resetIndex));

    const fullscreen = panel.querySelector('[data-action=fullscreen]');
    if (fullscreen && document.fullscreenEnabled) {
      const model = panel.querySelector('.model');
      fullscreen.hidden = false;
      fullscreen.addEventListener('click', () => {
        const next = document.fullscreenElement === model ? document.exitFullscreen() : model.requestFullscreen();
        next.catch(() => {});
      });
      model.addEventListener('fullscreenchange', () => {
        const active = document.fullscreenElement === model;
        fullscreen.textContent = active ? 'Exit full screen' : 'Full screen';
        if (active) stage.focus({ preventScroll: true });
      });
    }

    stage.addEventListener('pointerdown', event => {
      if (event.button !== 0 && event.button !== 2) return;
      if (event.button === 2) event.preventDefault();
      stage.focus({ preventScroll: true });
      if (event.pointerType !== 'mouse') stage.setPointerCapture(event.pointerId);
      if (!pointers.size) remainderX = remainderY = 0;
      pointers.set(event.pointerId, { x: event.clientX, y: event.clientY, right: event.button === 2 });
      stage.classList.add('is-dragging');
    });
    window.addEventListener('pointermove', event => {
      const before = pointers.get(event.pointerId);
      if (!before) return;
      const gap = pointers.size === 2 ? separation() : 0;
      pointers.set(event.pointerId, { ...before, x: event.clientX, y: event.clientY });
      const dx = event.clientX - before.x, dy = event.clientY - before.y;
      if (gap > 0) zoomBy(separation() / Math.max(1, gap));
      else if (pointers.size === 1 && (before.right || event.shiftKey || (event.buttons & 2))) pan(dx, dy);
      else if (pointers.size === 1) drag(dx, dy);
    });
    for (const type of ['pointerup', 'pointercancel', 'lostpointercapture']) {
      window.addEventListener(type, event => {
        pointers.delete(event.pointerId);
        if (!pointers.size) stage.classList.remove('is-dragging');
      });
    }
    window.addEventListener('blur', () => {
      pointers.clear();
      stage.classList.remove('is-dragging');
    });
    stage.addEventListener('contextmenu', event => event.preventDefault());
    stage.addEventListener('wheel', event => {
      if (document.activeElement !== stage) return;
      event.preventDefault();
      const delta = event.deltaY * (event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? 240 : 1);
      zoomBy(Math.exp(-clamp(delta, -180, 180) * .002));
    }, { passive: false });
    stage.addEventListener('keydown', event => {
      if (event.ctrlKey || event.altKey || event.metaKey) return;
      const arrow = { ArrowLeft: [-1,0], ArrowRight: [1,0], ArrowUp: [0,1], ArrowDown: [0,-1] }[event.key];
      if (arrow) {
        if (event.shiftKey) pan(arrow[0] * 20, -arrow[1] * 20);
        else turn(...arrow);
      } else if (event.key === '+' || event.key === '=') zoomBy(1.25);
      else if (event.key === '-') zoomBy(.8);
      else if (event.key === '0' || event.key === 'Home') openPreset(resetIndex);
      else return;
      event.preventDefault();
    });
    new ResizeObserver(fit).observe(stage);
    area(panel.dataset.viewer);

    const observer = new IntersectionObserver(entries => {
      if (!entries[0].isIntersecting) return;
      getImage(byAngle(row, column));
      getImage(byAngle(row, view.wrap ? wrap(column + 1, view.columns) : clamp(column + 1, 0, view.columns - 1)));
      observer.disconnect();
    }, {rootMargin:'150px'});
    observer.observe(stage);
  }
})();
