/* MDG site behaviour. Progressive enhancement only: every page and form works without it. */
(() => {
  'use strict';

  /* ---------------------------------------------------------------
     Popover polyfill, loaded only where native support is missing
     --------------------------------------------------------------- */
  if (!Object.hasOwn(HTMLElement.prototype, 'popover')) {
    const s = document.createElement('script');
    s.src = '/js/popover-polyfill.min.js';
    document.head.append(s);
  }

  /* ---------------------------------------------------------------
     Navigation: one list, inline when it fits, a popover when it doesn't.
     No fixed breakpoint: we measure whether the row fits.
     --------------------------------------------------------------- */
  const header = document.querySelector('.site-header');
  const inner = header && header.querySelector('.header-inner');
  const menu = header && header.querySelector('#site-menu');
  if (header && inner && menu) {
    let lastWidth = 0;
    let wide = false;

    const layout = () => {
      const width = inner.clientWidth;
      // While collapsed, only re-measure when the header has grown (avoids thrash)
      if (!wide && width <= lastWidth && lastWidth !== 0) { lastWidth = width; return; }
      lastWidth = width;
      const wasOpen = menu.matches(':popover-open, .\\:popover-open');
      header.classList.add('is-measuring', 'is-wide');
      menu.removeAttribute('popover');
      const fits = inner.scrollWidth <= inner.clientWidth + 1;
      wide = fits;
      if (!fits) {
        header.classList.remove('is-wide');
        menu.setAttribute('popover', 'auto');
        if (wasOpen && typeof menu.showPopover === 'function') menu.showPopover();
      }
      requestAnimationFrame(() => header.classList.remove('is-measuring'));
    };

    const ro = new ResizeObserver(() => layout());
    ro.observe(header);
    ro.observe(menu);
    layout();
  }

  /* ---------------------------------------------------------------
     Forms: sync aria-invalid with :user-invalid, announce errors once,
     focus the error summary after a server-side failure, and prevent
     double submission.
     --------------------------------------------------------------- */
  const supportsUserInvalid = CSS.supports('selector(:user-invalid)');
  const forms = document.querySelectorAll('form[data-enhance]');
  if (forms.length) {
    const announcer = document.createElement('div');
    announcer.setAttribute('aria-live', 'polite');
    announcer.className = 'visually-hidden';
    document.body.append(announcer);
    let timer;

    const linkError = (el, shown) => {
      const id = el.dataset.error;
      if (!id) return;
      const ids = (el.getAttribute('aria-describedby') || '').split(/\s+/).filter((x) => x && x !== id);
      if (shown) ids.push(id);
      if (ids.length) el.setAttribute('aria-describedby', ids.join(' '));
      else el.removeAttribute('aria-describedby');
    };

    const isInvalid = (el) => (supportsUserInvalid ? el.matches(':user-invalid') : el.dataset.touched === '1' && !el.validity.valid);

    const sync = (el, announce) => {
      if (!el.matches || !el.matches('input, select, textarea') || el.type === 'hidden' || el.closest('.hp-field')) return;
      const wrap = el.closest('.field, .consent-wrap');
      const serverError = el.dataset.serverError === '1';
      const invalid = isInvalid(el) || serverError;
      el.setAttribute('aria-invalid', invalid ? 'true' : 'false');
      el.classList.toggle('user-invalid-fallback', !supportsUserInvalid && invalid);
      if (wrap) wrap.classList.toggle('has-error', invalid);
      linkError(el, invalid);
      if (invalid && announce) {
        const msg = el.dataset.error && document.getElementById(el.dataset.error);
        if (msg) {
          clearTimeout(timer);
          announcer.textContent = '';
          const label = el.labels && el.labels[0] ? el.labels[0].textContent.replace(/\s+/g, ' ').trim() + ': ' : '';
          timer = setTimeout(() => { announcer.textContent = label + msg.textContent.trim(); }, 500);
        }
      }
    };

    // Custom messages for native constraint failures, kept in the visible error element
    const setMessage = (el) => {
      const msg = el.dataset.error && document.getElementById(el.dataset.error);
      if (!msg || el.dataset.serverError === '1') return;
      const v = el.validity;
      let text = msg.dataset.default || msg.textContent;
      if (!msg.dataset.default) msg.dataset.default = text;
      if (v.valueMissing) text = el.dataset.msgRequired || msg.dataset.default;
      else if (v.typeMismatch && el.type === 'email') text = 'Enter an email address in the format name@company.co.za.';
      else if (v.patternMismatch) text = el.dataset.msgPattern || msg.dataset.default;
      else if (v.tooShort) text = `Enter at least ${el.minLength} characters.`;
      msg.textContent = text;
    };

    forms.forEach((form) => {
      form.querySelectorAll('input, select, textarea').forEach((el) => {
        if (el.dataset.serverError !== '1') el.setAttribute('aria-invalid', 'false');
        else sync(el, false);
      });

      form.addEventListener('blur', (e) => {
        const el = e.target;
        if (!el.matches || !el.matches('input, select, textarea')) return;
        if (el.value !== '' || el.dataset.touched) el.dataset.touched = '1';
        setMessage(el);
        sync(el, true);
      }, true);

      form.addEventListener('input', (e) => {
        const el = e.target;
        if (el.dataset.serverError === '1') delete el.dataset.serverError;
        if (el.getAttribute('aria-invalid') === 'true') { setMessage(el); sync(el, false); }
      });

      form.addEventListener('change', (e) => {
        const el = e.target;
        if (el.dataset.serverError === '1') delete el.dataset.serverError;
        el.dataset.touched = '1';
        setMessage(el);
        sync(el, el.type === 'checkbox' || el.type === 'radio' || el.type === 'file');
      }, true);

      form.addEventListener('invalid', (e) => {
        e.target.dataset.touched = '1';
        setMessage(e.target);
        sync(e.target, false);
      }, true);

      form.addEventListener('submit', (e) => {
        const btn = form.querySelector('button[type="submit"]');
        if (!form.checkValidity()) return; // native validation focuses the first invalid field
        if (form.dataset.submitting === '1') { e.preventDefault(); return; }
        form.dataset.submitting = '1';
        if (btn) {
          btn.setAttribute('aria-disabled', 'true');
          btn.dataset.label = btn.textContent;
          btn.textContent = btn.dataset.busy || 'Sending…';
        }
      });

      // Checkbox groups: at least one required
      form.querySelectorAll('[data-require-one]').forEach((group) => {
        const boxes = [...group.querySelectorAll('input[type="checkbox"]')];
        const update = () => {
          const any = boxes.some((b) => b.checked);
          boxes[0].setCustomValidity(any ? '' : (group.dataset.requireOne || 'Choose at least one option.'));
        };
        boxes.forEach((b) => b.addEventListener('change', update));
        update();
      });

      // File inputs: check size before upload
      form.querySelectorAll('input[type="file"][data-max-mb]').forEach((input) => {
        input.addEventListener('change', () => {
          const max = Number(input.dataset.maxMb) * 1024 * 1024;
          const f = input.files && input.files[0];
          input.setCustomValidity(f && f.size > max ? `This file is larger than ${input.dataset.maxMb} MB. Compress it or upload a smaller scan.` : '');
          const msg = input.dataset.error && document.getElementById(input.dataset.error);
          if (msg && f && f.size > max) msg.textContent = input.validationMessage;
        });
      });
    });

    // After a server-side validation failure, move focus to the error summary
    const summary = document.querySelector('.error-summary');
    if (summary) summary.focus();
  }


  const motionOK = window.matchMedia('(prefers-reduced-motion: no-preference)');

  /* ---------------------------------------------------------------
     Hero slideshow
     The CSS progress bar is the timer: when it finishes (animationend)
     the next photo shows. Pausing pauses the bar, so timing never drifts.
     Autoplays only when motion is allowed. Pauses on hover, keyboard
     focus, when the tab is hidden, when scrolled away, or by the button.
     --------------------------------------------------------------- */
  document.querySelectorAll('[data-slideshow]').forEach((root) => {
    const slides = [...root.querySelectorAll('[data-slide]')];
    const markers = [...root.querySelectorAll('[data-marker]')];
    const toggle = root.querySelector('[data-toggle]');
    const status = root.querySelector('[data-status]');
    const controls = root.querySelector('[data-controls]');
    if (slides.length < 2) return;
    root.style.setProperty('--interval', `${Number(root.dataset.interval) || 6500}ms`);
    controls.hidden = false;

    let current = 0;
    let userPaused = false;
    const holds = new Set(); // reasons the show is temporarily held: hover, focus, hidden, offscreen

    const show = (i, { announce = false } = {}) => {
      current = (i + slides.length) % slides.length;
      slides.forEach((s, n) => s.classList.toggle('is-active', n === current));
      markers.forEach((m, n) => {
        if (n === current) m.setAttribute('aria-current', 'true');
        else m.removeAttribute('aria-current');
        // restart the progress animation on the active marker
        const fill = m.querySelector('.marker-fill');
        fill.style.animation = 'none';
        void fill.offsetWidth;
        fill.style.animation = '';
      });
      if (announce && status) {
        const cap = slides[current].querySelector('figcaption strong');
        status.textContent = `Photo ${current + 1} of ${slides.length}: ${cap ? cap.textContent : ''}`;
      }
    };

    const render = () => {
      // With reduced motion there is no autoplay: the markers are the controls
      toggle.hidden = !motionOK.matches;
      const canPlay = motionOK.matches && !userPaused;
      const playing = canPlay && holds.size === 0;
      root.classList.toggle('is-playing', canPlay);
      root.classList.toggle('is-paused', !playing);
      toggle.setAttribute('aria-label', canPlay ? 'Pause slideshow' : 'Play slideshow');
    };

    markers.forEach((m) => {
      m.querySelector('.marker-fill').addEventListener('animationend', () => {
        if (root.classList.contains('is-playing') && !root.classList.contains('is-paused')) show(current + 1);
      });
      m.addEventListener('click', () => show(Number(m.dataset.marker), { announce: true }));
    });

    toggle.addEventListener('click', () => {
      userPaused = !userPaused;
      render();
    });

    const hold = (reason, on) => { if (on) holds.add(reason); else holds.delete(reason); render(); };
    root.addEventListener('pointerenter', () => hold('hover', true));
    root.addEventListener('pointerleave', () => hold('hover', false));
    root.addEventListener('focusin', () => hold('focus', true));
    root.addEventListener('focusout', (e) => { if (!root.contains(e.relatedTarget)) hold('focus', false); });
    document.addEventListener('visibilitychange', () => hold('hidden', document.hidden));
    if ('IntersectionObserver' in window) {
      new IntersectionObserver(([entry]) => hold('offscreen', !entry.isIntersecting), { threshold: 0.25 }).observe(root);
    }
    motionOK.addEventListener('change', render);

    // Preload the next photos once the first has loaded, so crossfades never flash grey
    const first = slides[0].querySelector('img');
    const warm = () => slides.slice(1).forEach((s) => { const img = s.querySelector('img'); img.loading = 'eager'; });
    if (first.complete) warm(); else first.addEventListener('load', warm, { once: true });

    render();
  });

  /* ---------------------------------------------------------------
     Service strip: moving text gets a pause button (WCAG 2.2.2)
     --------------------------------------------------------------- */
  document.querySelectorAll('.marquee').forEach((m) => {
    const btn = m.querySelector('[data-marquee-toggle]');
    if (!btn || !motionOK.matches) return;
    btn.hidden = false;
    btn.addEventListener('click', () => {
      const paused = m.classList.toggle('is-paused');
      btn.setAttribute('aria-label', paused ? 'Play moving text' : 'Pause moving text');
    });
  });

  /* ---------------------------------------------------------------
     Photo gallery lightbox (native <dialog>, light dismiss)
     --------------------------------------------------------------- */
  document.querySelectorAll('[data-gallery]').forEach((gallery) => {
    const dialog = gallery.parentElement.querySelector('[data-lightbox]');
    const dataEl = gallery.parentElement.querySelector('[data-gallery-photos]');
    if (!dialog || !dataEl || typeof dialog.showModal !== 'function') return;
    const items = JSON.parse(dataEl.textContent);
    const img = dialog.querySelector('.lightbox-img');
    const title = dialog.querySelector('#lightbox-title');
    const caption = dialog.querySelector('.lightbox-caption');
    let index = 0;
    let opener = null;

    const load = (i) => {
      index = (i + items.length) % items.length;
      const it = items[index];
      img.src = it.src; img.width = it.w; img.height = it.h; img.alt = it.alt;
      title.textContent = it.title;
      caption.textContent = it.caption;
    };

    gallery.querySelectorAll('[data-open]').forEach((btn) => {
      btn.addEventListener('click', () => {
        opener = btn;
        load(Number(btn.dataset.open));
        dialog.showModal();
      });
    });
    dialog.querySelectorAll('[data-step]').forEach((b) => b.addEventListener('click', () => load(index + Number(b.dataset.step))));
    dialog.addEventListener('keydown', (e) => {
      if (e.key === 'ArrowRight') load(index + 1);
      if (e.key === 'ArrowLeft') load(index - 1);
    });
    dialog.addEventListener('close', () => { if (opener) opener.focus(); });

    // Light-dismiss fallback where <dialog closedby> isn't supported (Safari)
    if (!('closedBy' in HTMLDialogElement.prototype)) {
      dialog.addEventListener('click', (event) => {
        if (event.target !== dialog) return;
        const r = dialog.getBoundingClientRect();
        const inside = r.top <= event.clientY && event.clientY <= r.top + r.height && r.left <= event.clientX && event.clientX <= r.left + r.width;
        if (!inside) dialog.close();
      });
    }
  });

  /* Re-enable submit buttons if the page is restored from the back/forward cache */
  window.addEventListener('pageshow', (e) => {
    if (!e.persisted) return;
    document.querySelectorAll('form[data-submitting="1"]').forEach((form) => {
      delete form.dataset.submitting;
      const btn = form.querySelector('button[type="submit"]');
      if (btn && btn.dataset.label) { btn.textContent = btn.dataset.label; btn.removeAttribute('aria-disabled'); }
    });
  });

  /* Confirm destructive admin actions */
  document.addEventListener('submit', (e) => {
    const msg = e.target.dataset && e.target.dataset.confirm;
    // eslint-disable-next-line no-alert
    if (msg && !window.confirm(msg)) e.preventDefault();
  });
})();
