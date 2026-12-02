import { initPixelPet } from './pet';
import { getToastLabels, initToast, showToast } from './toast';
import { closeTopLayerDialog, supportsTopLayerExit } from './transitions';

type InkId = 'plum' | 'cinnabar' | 'celadon' | 'noir';

const INK_LABELS: Record<InkId, string> = {
  plum: 'Dawn Plum',
  cinnabar: 'Cinnabar Seal',
  celadon: 'Song Celadon',
  noir: 'Ink Noir',
};

function isInkId(value: string | null | undefined): value is InkId {
  return value === 'plum' || value === 'cinnabar' || value === 'celadon' || value === 'noir';
}

let toggleThemeFn: ((origin?: { x: number; y: number }) => void) | null = null;
let applyInkFn: ((ink: InkId, announce?: boolean) => void) | null = null;

function initNavbar(): void {
  if (!Object.hasOwn(HTMLElement.prototype, 'popover')) {
    void import('@oddbird/popover-polyfill');
  }

  const header = document.getElementById('siteHeader');
  const inner = header?.querySelector('.header-inner') as HTMLElement | null;
  const menu = document.getElementById('site-menu') as HTMLElement | null;
  const menuBtn = header?.querySelector('.menu-button') as HTMLButtonElement | null;
  if (!header || !inner || !menu) return;

  // Note: Popover origin — align scale origin to the exact center-bottom of the menu button
  const updateMenuOrigin = () => {
    if (!menuBtn || header.classList.contains('is-wide')) return;
    const btnRect = menuBtn.getBoundingClientRect();
    const menuRect = menu.getBoundingClientRect();
    const gutter = Math.min(24, Math.max(16, window.innerWidth * 0.04));
    const menuWidth = menuRect.width > 0 ? menuRect.width : Math.min(window.innerWidth * 0.82, 240);
    const menuLeft = menuRect.width > 0 ? menuRect.left : window.innerWidth - gutter - menuWidth;
    const rawOriginX = btnRect.left + btnRect.width / 2 - menuLeft;
    const clampedX = Math.max(16, Math.min(menuWidth - 16, rawOriginX));
    menu.style.setProperty('--popover-origin-x', `${Math.round(clampedX)}px`);
  };

  menuBtn?.addEventListener('pointerdown', updateMenuOrigin, { passive: true });
  menuBtn?.addEventListener('click', updateMenuOrigin);
  menu.addEventListener('beforetoggle', (event) => {
    const toggleEvent = event as Event & { newState?: string };
    if (toggleEvent.newState === 'open') {
      updateMenuOrigin();
    }
  });

  let lastCollapsedWidth = 0;

  const isPopoverOpen = (el: HTMLElement): boolean => {
    try {
      return el.matches(':is(:popover-open, .\\:popover-open)');
    } catch {
      return el.classList.contains(':popover-open');
    }
  };

  const measureLayout = (force = false) => {
    const isCurrentlyWide = header.classList.contains('is-wide');
    const currentWidth = header.clientWidth;

    // Avoid oscillation: when collapsed, only re-test wide layout when header widens (or fonts finish loading)
    if (!force && !isCurrentlyWide && currentWidth <= lastCollapsedWidth && lastCollapsedWidth > 0) {
      return;
    }

    const wasOpen = !isCurrentlyWide && isPopoverOpen(menu);

    header.classList.add('is-measuring', 'is-wide');
    menu.removeAttribute('popover');

    const fits = inner.scrollWidth <= inner.clientWidth + 1;

    if (fits) {
      header.classList.add('is-wide');
      menu.removeAttribute('popover');
      lastCollapsedWidth = 0;
    } else {
      header.classList.remove('is-wide');
      menu.setAttribute('popover', 'auto');
      lastCollapsedWidth = currentWidth;
      updateMenuOrigin();
      if (wasOpen && typeof menu.showPopover === 'function') {
        try {
          menu.showPopover();
        } catch {}
      }
    }

    // Flush collapsed/expanded computed styles while transitions are suppressed to avoid popover exit flash
    void header.offsetWidth;
    header.classList.remove('is-measuring');
  };

  const ro = new ResizeObserver(() => measureLayout(false));
  ro.observe(header);
  ro.observe(menu);
  measureLayout(true);

  if (document.fonts) {
    void document.fonts.ready.then(() => measureLayout(true));
    document.fonts.addEventListener?.('loadingdone', () => measureLayout(true));
  }
}

function initColorSchemeToggle(): void {
  const toggleBtn = document.getElementById('themeToggle') as HTMLButtonElement | null;
  const meta = document.querySelector('meta[name="color-scheme"]') as HTMLMetaElement | null;
  if (!toggleBtn || !meta) return;

  const mql = window.matchMedia('(prefers-color-scheme: dark)');
  const reducedMotionMql = window.matchMedia('(prefers-reduced-motion: reduce)');

  const getSystemScheme = (): 'light' | 'dark' => (mql.matches ? 'dark' : 'light');

  const getRenderedScheme = (): 'light' | 'dark' => {
    if (meta.content === 'light' || meta.content === 'dark') {
      return meta.content;
    }
    return getSystemScheme();
  };

  const syncThemeColorMeta = (mode: 'light' | 'dark' | 'auto') => {
    const lightMeta = document.querySelector<HTMLMetaElement>('meta[data-theme-color="light"]');
    const darkMeta = document.querySelector<HTMLMetaElement>('meta[data-theme-color="dark"]');
    if (!lightMeta || !darkMeta) return;
    if (mode === 'auto') {
      lightMeta.content = '#F9F8F5';
      lightMeta.media = '(prefers-color-scheme: light)';
      darkMeta.content = '#111215';
      darkMeta.media = '(prefers-color-scheme: dark)';
    } else {
      const hex = mode === 'dark' ? '#111215' : '#F9F8F5';
      lightMeta.content = hex;
      lightMeta.removeAttribute('media');
      darkMeta.content = hex;
      darkMeta.removeAttribute('media');
    }
  };

  const applyScheme = (target: 'light' | 'dark', system: 'light' | 'dark') => {
    try {
      if (target === system) {
        localStorage.removeItem('color-scheme');
        meta.content = 'light dark';
        syncThemeColorMeta('auto');
      } else {
        localStorage.setItem('color-scheme', target);
        meta.content = target;
        syncThemeColorMeta(target);
      }
    } catch {
      meta.content = target === system ? 'light dark' : target;
      syncThemeColorMeta(target === system ? 'auto' : target);
    }
  };

  let activeTransitionId = 0;

  const triggerThemeToggle = (origin?: { x: number; y: number }) => {
    const target: 'light' | 'dark' = getRenderedScheme() === 'dark' ? 'light' : 'dark';
    const system = getSystemScheme();

    const docWithVT = document as Document & {
      startViewTransition?: (cb: () => void) => { finished: Promise<void> };
    };

    if (!docWithVT.startViewTransition || reducedMotionMql.matches) {
      applyScheme(target, system);
      return;
    }

    const transitionId = ++activeTransitionId;
    const rect = toggleBtn.getBoundingClientRect();
    const x = origin?.x ?? rect.left + rect.width / 2;
    const y = origin?.y ?? rect.top + rect.height / 2;
    const maxRadius = Math.hypot(
      Math.max(x, window.innerWidth - x),
      Math.max(y, window.innerHeight - y)
    );

    const root = document.documentElement;
    root.style.setProperty('--vt-x', `${Math.round(x)}px`);
    root.style.setProperty('--vt-y', `${Math.round(y)}px`);
    root.style.setProperty('--vt-r', `${Math.ceil(maxRadius)}px`);
    root.dataset.themeTransition = 'true';

    const transition = docWithVT.startViewTransition(() => {
      applyScheme(target, system);
    });

    transition.finished
      .catch(() => {})
      .finally(() => {
        if (activeTransitionId !== transitionId) return;
        delete root.dataset.themeTransition;
        root.style.removeProperty('--vt-x');
        root.style.removeProperty('--vt-y');
        root.style.removeProperty('--vt-r');
      });
  };

  toggleThemeFn = triggerThemeToggle;

  toggleBtn.addEventListener('click', (event) => {
    const hasPointerOrigin = event.clientX > 0 || event.clientY > 0;
    triggerThemeToggle(
      hasPointerOrigin ? { x: event.clientX, y: event.clientY } : undefined
    );
  });

  window.addEventListener('storage', (event) => {
    if (event.key !== 'color-scheme') return;
    if (event.newValue === 'light' || event.newValue === 'dark') {
      meta.content = event.newValue;
      syncThemeColorMeta(event.newValue);
    } else {
      meta.content = 'light dark';
      syncThemeColorMeta('auto');
    }
  });
}

function initInkSwitcher(): void {
  const root = document.documentElement;
  const labelEl = document.getElementById('inkCurrentLabel');
  const swatches = Array.from(document.querySelectorAll<HTMLButtonElement>('[data-ink-option]'));
  const cmdInkItems = Array.from(document.querySelectorAll<HTMLButtonElement>('[data-cmd-ink]'));

  const getInkLabel = (ink: InkId): string => {
    const match = swatches.find((btn) => btn.dataset.inkOption === ink);
    return match?.dataset.inkLabel || INK_LABELS[ink];
  };

  const syncUi = (ink: InkId) => {
    if (ink === 'plum') {
      delete root.dataset.ink;
    } else {
      root.dataset.ink = ink;
    }

    if (labelEl) {
      labelEl.textContent = getInkLabel(ink);
    }

    for (const btn of swatches) {
      btn.setAttribute('aria-pressed', btn.dataset.inkOption === ink ? 'true' : 'false');
    }

    for (const item of cmdInkItems) {
      const isCurrent = item.dataset.cmdInk === ink;
      item.setAttribute('aria-pressed', isCurrent ? 'true' : 'false');
      if (isCurrent) {
        item.dataset.active = 'true';
      } else {
        delete item.dataset.active;
      }
    }
  };

  let currentInk: InkId = isInkId(root.dataset.ink) ? root.dataset.ink : 'plum';

  const applyInk = (ink: InkId, announce = true) => {
    const previousInk = currentInk;
    currentInk = ink;
    try {
      if (ink === 'plum') {
        localStorage.removeItem('site-ink');
      } else {
        localStorage.setItem('site-ink', ink);
      }
    } catch {}
    syncUi(ink);
    if (announce && ink !== previousInk) {
      const nextLabel = getInkLabel(ink);
      const prevLabel = getInkLabel(previousInk);
      const labels = getToastLabels();
      document.dispatchEvent(
        new CustomEvent('site:ink-changed', { detail: { ink, label: nextLabel } })
      );
      showToast({
        text: `${labels.inkPrefix}${nextLabel}`,
        kind: 'action',
        icon: 'ink',
        sheen: false,
        actionLabel: labels.undo,
        onAction: () => {
          applyInk(previousInk, false);
          return { text: `${labels.inkRevertedPrefix}${prevLabel}`, duration: 1600 };
        },
      });
    }
  };

  applyInkFn = applyInk;

  syncUi(currentInk);

  for (const btn of swatches) {
    btn.addEventListener('click', () => {
      const next = btn.dataset.inkOption;
      if (isInkId(next)) {
        applyInk(next, true);
      }
    });
  }

  window.addEventListener('storage', (event) => {
    if (event.key !== 'site-ink') return;
    currentInk = isInkId(event.newValue) ? event.newValue : 'plum';
    syncUi(currentInk);
  });
}

function initHeroSeal(): void {
  const btn = document.getElementById('heroSealBtn') as HTMLButtonElement | null;
  if (!btn) return;

  let timer: number | undefined;
  btn.addEventListener('click', () => {
    window.clearTimeout(timer);
    btn.classList.remove('is-stamped');
    void btn.offsetWidth;
    btn.classList.add('is-stamped');
    document.dispatchEvent(new CustomEvent('site:seal-stamped'));
    timer = window.setTimeout(() => {
      btn.classList.remove('is-stamped');
    }, 420);
  });
}

function initScrollProgressFallback(): void {
  const progress = document.getElementById('readProgress') as HTMLElement | null;
  if (!progress || CSS.supports('animation-timeline', 'scroll()')) return;

  const update = () => {
    const scrollable = document.documentElement.scrollHeight - window.innerHeight;
    const ratio = scrollable > 0 ? Math.min(1, Math.max(0, window.scrollY / scrollable)) : 0;
    progress.style.transform = `scaleX(${ratio})`;
  };

  window.addEventListener('scroll', update, { passive: true });
  update();
}

function initPapersToggleAll(): void {
  const container = document.getElementById('papers-list');
  const button = document.getElementById('papersToggleAll') as HTMLButtonElement | null;
  if (!container || !button) return;

  const getDetails = (): HTMLDetailsElement[] =>
    Array.from(container.querySelectorAll<HTMLDetailsElement>('details.disclosure'));

  const syncExpandedState = () => {
    const items = getDetails();
    const allOpen = items.length > 0 && items.every((item) => item.open);
    button.setAttribute('aria-expanded', String(allOpen));
  };

  const toggleAll = () => {
    const expand = button.getAttribute('aria-expanded') !== 'true';
    for (const details of getDetails()) {
      details.open = expand;
    }
    syncExpandedState();
  };

  if ('commandForElement' in HTMLButtonElement.prototype) {
    container.addEventListener('command', (event) => {
      const cmdEvent = event as Event & { command?: string };
      if (cmdEvent.command !== '--toggle-all') return;
      toggleAll();
    });
  } else {
    button.addEventListener('click', toggleAll);
  }

  document.addEventListener(
    'toggle',
    (event) => {
      const target = event.target;
      if (!(target instanceof HTMLDetailsElement) || !container.contains(target)) return;
      syncExpandedState();
    },
    { capture: true }
  );

  // If navigated directly to /papers#<paper-id>, reveal its abstract for immediate reading
  const revealHashPaper = () => {
    const id = window.location.hash.slice(1);
    if (!id) return;
    const targetPaper = document.getElementById(id);
    if (!targetPaper || !container.contains(targetPaper)) return;
    const firstDisclosure = targetPaper.querySelector<HTMLDetailsElement>('details.disclosure');
    if (firstDisclosure && !firstDisclosure.open) {
      firstDisclosure.open = true;
      syncExpandedState();
    }
  };

  revealHashPaper();
  window.addEventListener('hashchange', revealHashPaper);
  syncExpandedState();
}

function initThoughtScrollspy(): void {
  const toc = document.getElementById('articleToc');
  if (!toc) return;

  const links = Array.from(toc.querySelectorAll<HTMLAnchorElement>('a[href^="#"]'));
  if (links.length === 0) return;

  const headingPairs = links
    .map((link) => {
      const id = decodeURIComponent((link.getAttribute('href') ?? '').slice(1));
      const heading = id ? document.getElementById(id) : null;
      if (heading && !heading.hasAttribute('tabindex')) {
        heading.setAttribute('tabindex', '-1');
      }
      return { link, heading };
    })
    .filter((pair): pair is { link: HTMLAnchorElement; heading: HTMLElement } => pair.heading !== null);

  if (headingPairs.length === 0) return;

  if (CSS.supports('scroll-target-group: auto')) {
    const syncAriaCurrent = () => {
      const currentLink = toc.querySelector<HTMLAnchorElement>('a:target-current');
      for (const { link } of headingPairs) {
        link.setAttribute('aria-current', link === currentLink ? 'true' : 'false');
      }
    };
    syncAriaCurrent();
    document.addEventListener('scrollend', syncAriaCurrent, { passive: true });
    window.addEventListener('hashchange', () => requestAnimationFrame(syncAriaCurrent));
    toc.addEventListener('click', () => requestAnimationFrame(syncAriaCurrent));
    return;
  }

  const setActive = (activeLink: HTMLAnchorElement | null) => {
    for (const { link } of headingPairs) {
      const isActive = link === activeLink;
      link.classList.toggle('target-current', isActive);
      link.setAttribute('aria-current', isActive ? 'true' : 'false');
    }
  };

  const computeActiveHeading = (): HTMLAnchorElement => {
    const atBottom =
      window.scrollY > 0 &&
      window.scrollY + window.innerHeight >= document.documentElement.scrollHeight - 4;
    if (atBottom) {
      return headingPairs[headingPairs.length - 1].link;
    }

    const activeOffset = 120;
    let current = headingPairs[0].link;
    for (const { link, heading } of headingPairs) {
      if (heading.getBoundingClientRect().top <= activeOffset) {
        current = link;
      } else {
        break;
      }
    }
    return current;
  };

  let rafPending = false;
  const scheduleSync = () => {
    if (rafPending) return;
    rafPending = true;
    requestAnimationFrame(() => {
      rafPending = false;
      setActive(computeActiveHeading());
    });
  };

  const syncFromHash = () => {
    const id = decodeURIComponent(window.location.hash.slice(1));
    const match = id ? headingPairs.find((pair) => pair.heading.id === id) : undefined;
    if (match) {
      setActive(match.link);
    } else {
      scheduleSync();
    }
  };

  window.addEventListener('scroll', scheduleSync, { passive: true });
  window.addEventListener('resize', scheduleSync, { passive: true });
  window.addEventListener('hashchange', syncFromHash);
  toc.addEventListener('click', (event) => {
    const link = (event.target as HTMLElement | null)?.closest<HTMLAnchorElement>('a[href^="#"]');
    if (link) setActive(link);
  });

  syncFromHash();
}

function initThoughtFilter(): void {
  const toolbar = document.querySelector<HTMLElement>('[data-thought-filter]');
  if (!toolbar) return;

  const buttons = Array.from(toolbar.querySelectorAll<HTMLButtonElement>('[data-filter-tag]'));
  const rows = Array.from(document.querySelectorAll<HTMLElement>('[data-thought-tags]'));
  const yearGroups = Array.from(document.querySelectorAll<HTMLElement>('[data-year-group]'));
  const statusEl = document.getElementById('thoughtFilterStatus');
  const emptyEl = document.getElementById('thoughtFilterEmpty');

  // Roving tabindex & arrow-key navigation fallback when native focusgroup is unsupported
  if (!('focusGroup' in HTMLElement.prototype) && buttons.length > 0) {
    const setRovingTab = (activeBtn: HTMLButtonElement) => {
      for (const btn of buttons) {
        btn.tabIndex = btn === activeBtn ? 0 : -1;
      }
    };

    const initialActive = buttons.find((b) => b.getAttribute('aria-pressed') === 'true') ?? buttons[0];
    setRovingTab(initialActive);

    toolbar.addEventListener('focusin', (event) => {
      const btn = (event.target as HTMLElement | null)?.closest<HTMLButtonElement>('[data-filter-tag]');
      if (btn && buttons.includes(btn)) {
        setRovingTab(btn);
      }
    });

    toolbar.addEventListener('keydown', (event) => {
      const current = document.activeElement as HTMLButtonElement | null;
      const idx = current ? buttons.indexOf(current) : -1;
      if (idx === -1) return;

      const rtl = getComputedStyle(toolbar).direction === 'rtl';
      let nextIdx = -1;
      if (event.key === 'ArrowRight') {
        nextIdx = (idx + (rtl ? -1 : 1) + buttons.length) % buttons.length;
      } else if (event.key === 'ArrowLeft') {
        nextIdx = (idx + (rtl ? 1 : -1) + buttons.length) % buttons.length;
      } else if (event.key === 'Home') {
        nextIdx = 0;
      } else if (event.key === 'End') {
        nextIdx = buttons.length - 1;
      }

      if (nextIdx !== -1) {
        event.preventDefault();
        const nextBtn = buttons[nextIdx];
        setRovingTab(nextBtn);
        nextBtn.focus();
      }
    });
  }

  const applyFilter = (selectedTag: string) => {
    let visibleCount = 0;

    for (const btn of buttons) {
      btn.setAttribute('aria-pressed', btn.dataset.filterTag === selectedTag ? 'true' : 'false');
    }

    for (const row of rows) {
      const tags = (row.dataset.thoughtTags ?? '').split(',').filter(Boolean);
      const matches = selectedTag === 'all' || tags.includes(selectedTag);
      row.hidden = !matches;
      if (matches) visibleCount += 1;
    }

    for (const group of yearGroups) {
      const hasVisible = Array.from(group.querySelectorAll<HTMLElement>('[data-thought-tags]')).some(
        (row) => !row.hidden
      );
      group.hidden = !hasVisible;
    }

    if (emptyEl) {
      emptyEl.hidden = visibleCount > 0;
    }

    if (statusEl) {
      statusEl.textContent =
        selectedTag === 'all'
          ? `Showing all ${visibleCount} thoughts`
          : `Showing ${visibleCount} thought${visibleCount === 1 ? '' : 's'} tagged ${selectedTag}`;
    }
  };

  toolbar.addEventListener('click', (event) => {
    const btn = (event.target as HTMLElement | null)?.closest<HTMLButtonElement>('[data-filter-tag]');
    if (!btn) return;
    applyFilter(btn.dataset.filterTag ?? 'all');
  });
}

async function copyText(text: string): Promise<boolean> {
  if (!navigator.clipboard?.writeText) return false;
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    return false;
  }
}

function initCopyButtons(): void {
  const timers = new WeakMap<HTMLElement, number>();

  document.addEventListener('click', async (event) => {
    const target = (event.target as HTMLElement | null)?.closest<HTMLButtonElement>(
      '[data-copy-text], [data-copy-url]'
    );
    if (!target) return;

    const text = target.hasAttribute('data-copy-url')
      ? window.location.href
      : (target.dataset.copyText ?? '');
    const feedbackLabel = target.dataset.copyLabel ?? 'Copied';
    const status = target.parentElement?.querySelector<HTMLElement>('.copy-status');
    const ok = await copyText(text);

    const prevTimer = timers.get(target);
    if (prevTimer) window.clearTimeout(prevTimer);

    if (ok) {
      target.dataset.copied = 'true';
      if (status) status.textContent = '';
      showToast({
        text: feedbackLabel,
        kind: 'status',
        icon: 'check',
        sheen: true,
        triggerEl: target,
      });
      document.dispatchEvent(new CustomEvent('site:copied', { detail: { label: feedbackLabel } }));

      const nextTimer = window.setTimeout(() => {
        delete target.dataset.copied;
      }, 2200);
      timers.set(target, nextTimer);
    } else {
      delete target.dataset.copied;
      const codeEl = target.closest('.disclosure-panel')?.querySelector<HTMLElement>('pre code');
      if (codeEl && window.getSelection) {
        const range = document.createRange();
        range.selectNodeContents(codeEl);
        const selection = window.getSelection();
        selection?.removeAllRanges();
        selection?.addRange(range);
      }
      if (status) {
        status.textContent = codeEl
          ? 'Copy unavailable — BibTeX selected, press Ctrl/Cmd+C'
          : 'Copy unavailable — select text to copy';
        const nextTimer = window.setTimeout(() => {
          status.textContent = '';
        }, 4500);
        timers.set(target, nextTimer);
      }
    }
  });
}

function initCommandPalette(): void {
  const dialog = document.getElementById('commandPalette') as HTMLDialogElement | null;
  const trigger = document.getElementById('cmdTrigger') as HTMLButtonElement | null;
  const closeBtn = document.getElementById('cmdCloseBtn') as HTMLButtonElement | null;
  const input = document.getElementById('cmdSearchInput') as HTMLInputElement | null;
  const emptyEl = document.getElementById('cmdEmpty') as HTMLElement | null;
  const statusEl = document.getElementById('cmdStatus') as HTMLElement | null;
  if (!dialog || !input) return;

  const groups = Array.from(dialog.querySelectorAll<HTMLElement>('[data-cmd-group]'));
  const items = Array.from(dialog.querySelectorAll<HTMLElement>('[data-cmd-item]'));
  let activeIndex = -1;

  const getVisibleItems = (): HTMLElement[] =>
    items.filter((el) => !el.closest('li')?.hidden);

  const setActiveIndex = (
    nextIdx: number,
    options: { scroll?: boolean; focus?: boolean } = {}
  ) => {
    const { scroll = true, focus = false } = options;
    const visible = getVisibleItems();
    for (const item of items) {
      item.classList.remove('is-selected');
    }
    if (visible.length === 0) {
      activeIndex = -1;
      return;
    }
    activeIndex = ((nextIdx % visible.length) + visible.length) % visible.length;
    const current = visible[activeIndex];
    current.classList.add('is-selected');
    if (focus) {
      current.focus({ preventScroll: !scroll });
    }
    if (scroll) {
      current.scrollIntoView({ block: 'nearest' });
    }
  };

  const applyFilter = (query: string) => {
    const tokens = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
    let visibleCount = 0;

    for (const item of items) {
      const haystack = item.dataset.cmdSearch ?? '';
      const matches = tokens.every((token) => haystack.includes(token));
      const li = item.closest('li');
      if (li) li.hidden = !matches;
      if (matches) visibleCount += 1;
    }

    for (const group of groups) {
      const hasVisible = Array.from(group.querySelectorAll<HTMLElement>('li')).some(
        (li) => !li.hidden
      );
      group.hidden = !hasVisible;
    }

    if (emptyEl) {
      emptyEl.hidden = visibleCount > 0;
      if (visibleCount === 0) {
        const trimmed = query.trim();
        const fallback = emptyEl.dataset.emptyDefault ?? 'No matching entries in the index.';
        const isZh = document.documentElement.lang.startsWith('zh');
        emptyEl.textContent = trimmed
          ? isZh
            ? `未找到与「${trimmed}」匹配的条目。`
            : `No entries match "${trimmed}".`
          : fallback;
      }
    }

    if (statusEl) {
      statusEl.textContent =
        tokens.length === 0
          ? ''
          : visibleCount === 0
            ? 'No matching entries'
            : `${visibleCount} matching ${visibleCount === 1 ? 'entry' : 'entries'}`;
    }

    setActiveIndex(visibleCount > 0 ? 0 : -1, { scroll: false, focus: false });
  };

  const prepareOpen = () => {
    dialog.removeAttribute('data-closing');
    dialog.removeAttribute('data-instant-close');
    // Set recede origin to current viewport center so scaling behind dialog never jumps vertically
    document.documentElement.style.setProperty(
      '--recede-origin-y',
      `${Math.round(window.scrollY + window.innerHeight * 0.4)}px`
    );
    input.value = '';
    applyFilter('');
    requestAnimationFrame(() => {
      input.focus();
    });
  };

  const openPalette = () => {
    if (dialog.open) {
      if (dialog.hasAttribute('data-closing')) {
        prepareOpen();
      }
      return;
    }
    dialog.removeAttribute('data-closing');
    dialog.removeAttribute('data-instant-close');
    dialog.showModal();
  };

  const closePalette = () => closeTopLayerDialog(dialog);

  // Sync state whether opened via declarative command="show-modal" or JS showModal()
  const mo = new MutationObserver(() => {
    if (dialog.open) {
      prepareOpen();
    }
  });
  mo.observe(dialog, { attributes: true, attributeFilter: ['open'] });

  // Fallback for browsers without Invoker Commands (commandfor/command)
  if (trigger && !('commandForElement' in HTMLButtonElement.prototype)) {
    trigger.addEventListener('click', () => {
      openPalette();
    });
  }

  closeBtn?.addEventListener('click', () => {
    void closePalette();
  });

  // Route native cancel (Esc / closedby) through top-layer exit fallback when needed
  dialog.addEventListener('cancel', (event) => {
    if (!supportsTopLayerExit()) {
      event.preventDefault();
      void closePalette();
    }
  });

  dialog.addEventListener('close', () => {
    dialog.returnValue = '';
    dialog.removeAttribute('data-closing');
  });

  // Mandatory light-dismiss fallback when <dialog closedby="any"> is unsupported (e.g. Safari)
  if (!('closedBy' in HTMLDialogElement.prototype)) {
    const isOutside = (e: PointerEvent): boolean => {
      const r = dialog.getBoundingClientRect();
      return e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom;
    };
    let pressedOutside = false;
    dialog.addEventListener('pointerdown', (e) => {
      pressedOutside = isOutside(e);
    });
    dialog.addEventListener('pointercancel', () => {
      pressedOutside = false;
    });
    dialog.addEventListener('pointerup', (e) => {
      if (pressedOutside && isOutside(e)) {
        void closePalette();
      }
      pressedOutside = false;
    });
  }

  input.addEventListener('input', () => {
    applyFilter(input.value);
  });

  dialog.addEventListener('focusin', (event) => {
    const item = (event.target as HTMLElement | null)?.closest<HTMLElement>('[data-cmd-item]');
    if (!item) return;
    const visible = getVisibleItems();
    const idx = visible.indexOf(item);
    if (idx !== -1 && idx !== activeIndex) {
      setActiveIndex(idx, { scroll: false, focus: false });
    }
  });

  dialog.addEventListener('keydown', (event) => {
    const focusedItem = (document.activeElement as HTMLElement | null)?.closest<HTMLElement>(
      '[data-cmd-item]'
    );

    if (event.key === 'ArrowDown') {
      event.preventDefault();
      const visible = getVisibleItems();
      if (visible.length === 0) return;
      const next = activeIndex < 0 ? 0 : activeIndex + 1;
      setActiveIndex(next, { scroll: true, focus: true });
    } else if (event.key === 'ArrowUp') {
      event.preventDefault();
      const visible = getVisibleItems();
      if (visible.length === 0) return;
      const next = activeIndex <= 0 ? visible.length - 1 : activeIndex - 1;
      setActiveIndex(next, { scroll: true, focus: true });
    } else if (event.key === 'Home' && document.activeElement !== input) {
      event.preventDefault();
      setActiveIndex(0, { scroll: true, focus: true });
    } else if (event.key === 'End' && document.activeElement !== input) {
      event.preventDefault();
      setActiveIndex(getVisibleItems().length - 1, { scroll: true, focus: true });
    } else if (event.key === 'Enter' && document.activeElement === input) {
      const visible = getVisibleItems();
      const target = activeIndex >= 0 ? visible[activeIndex] : visible[0];
      if (target) {
        event.preventDefault();
        target.click();
      }
    } else if (
      focusedItem &&
      !event.metaKey &&
      !event.ctrlKey &&
      !event.altKey &&
      (event.key === 'Backspace' || (event.key.length === 1 && event.key !== ' '))
    ) {
      event.preventDefault();
      input.focus();
      input.value = event.key === 'Backspace' ? input.value.slice(0, -1) : input.value + event.key;
      applyFilter(input.value);
    }
  });

  dialog.addEventListener('pointermove', (event) => {
    if (event.pointerType === 'touch' || document.activeElement !== input) return;
    const item = (event.target as HTMLElement | null)?.closest<HTMLElement>('[data-cmd-item]');
    if (!item) return;
    const visible = getVisibleItems();
    const idx = visible.indexOf(item);
    if (idx !== -1 && idx !== activeIndex) {
      setActiveIndex(idx, { scroll: false, focus: false });
    }
  });

  dialog.addEventListener('click', async (event) => {
    const item = (event.target as HTMLElement | null)?.closest<HTMLElement>('[data-cmd-item]');
    if (!item) return;

    const action = item.dataset.cmdAction;
    if (!action) {
      // Standard <a> navigation: close dialog cleanly (critical for same-page hash anchors)
      void closePalette();
      return;
    }

    event.preventDefault();

    if (action === 'toggle-theme') {
      // Dismiss synchronously with zero top-layer exit transition so Dawn Aperture
      // snapshots a clean page without a ghosted dialog or dimmed backdrop.
      dialog.setAttribute('data-instant-close', '');
      dialog.removeAttribute('data-closing');
      dialog.close();
      void dialog.offsetWidth;
      requestAnimationFrame(() => {
        requestAnimationFrame(() => {
          dialog.removeAttribute('data-instant-close');
          toggleThemeFn?.();
        });
      });
      return;
    }

    await closePalette();

    if (action.startsWith('set-ink:')) {
      const ink = action.slice('set-ink:'.length);
      if (isInkId(ink)) {
        applyInkFn?.(ink, true);
      }
    } else if (action === 'copy-email') {
      const value = item.dataset.cmdValue ?? '';
      if (value) {
        const ok = await copyText(value);
        const label = ok ? (document.documentElement.lang.startsWith('zh') ? '邮箱已复制' : 'Email copied') : `Email: ${value}`;
        showToast({
          text: label,
          kind: 'status',
          icon: 'check',
          sheen: ok,
          triggerEl: trigger,
        });
        document.dispatchEvent(
          new CustomEvent('site:copied', {
            detail: { label },
          })
        );
      }
    } else if (action === 'pet-wave') {
      document.dispatchEvent(new CustomEvent('site:pet-wave'));
    }
  });

  document.addEventListener('keydown', (event) => {
    if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'k') {
      event.preventDefault();
      if (dialog.open && !dialog.hasAttribute('data-closing')) {
        void closePalette();
      } else {
        openPalette();
      }
      return;
    }

    if (
      event.key === '/' &&
      !event.metaKey &&
      !event.ctrlKey &&
      !event.altKey &&
      !dialog.open
    ) {
      const active = document.activeElement as HTMLElement | null;
      const isEditable =
        active &&
        (active.tagName === 'INPUT' ||
          active.tagName === 'TEXTAREA' ||
          active.tagName === 'SELECT' ||
          active.isContentEditable);
      if (!isEditable) {
        event.preventDefault();
        openPalette();
      }
    }
  });
}

function initNotFoundPath(): void {
  const wrap = document.getElementById('notFoundPathWrap');
  const code = document.getElementById('notFoundPath');
  if (!wrap || !code) return;
  const pathname = window.location.pathname;
  if (pathname && pathname !== '/404' && pathname !== '/404/' && pathname !== '/404.html') {
    code.textContent = pathname;
    wrap.hidden = false;
  }
}

function initLangSwitcher(): void {
  document.addEventListener('click', (event) => {
    const link = (event.target as HTMLElement | null)?.closest<HTMLAnchorElement>('[data-lang-switch]');
    if (!link) return;
    const targetLang = link.dataset.langSwitch;
    if (targetLang === 'en' || targetLang === 'zh') {
      try {
        localStorage.setItem('site-lang', targetLang);
      } catch {}
    }
    if (window.location.hash && !link.hash) {
      const href = link.getAttribute('href');
      if (href) {
        link.setAttribute('href', `${href}${window.location.hash}`);
      }
    }
  });
}

function initTouchActiveSupport(): void {
  // iOS Safari only applies :active on touch when the document listens for touchstart
  document.addEventListener('touchstart', () => {}, { passive: true });
}

function initMobileDock(): void {
  const dockWrap = document.getElementById('mobileDock') as HTMLElement | null;
  if (!dockWrap) return;

  const reducedMotionMql = window.matchMedia('(prefers-reduced-motion: reduce)');
  const mode = dockWrap.dataset.dockMode;
  const dock = dockWrap.querySelector<HTMLElement>('.mobile-dock');
  if (!dock) return;

  // Tapping the current view tab smoothly scrolls back to top (023 3b)
  if (mode === 'tabs') {
    const activeTab = dock.querySelector<HTMLAnchorElement>('.mobile-tab-item[aria-current="page"]');
    activeTab?.addEventListener('click', (event) => {
      if (dockWrap.dataset.folded === 'true') return;
      event.preventDefault();
      window.scrollTo({
        top: 0,
        behavior: reducedMotionMql.matches ? 'auto' : 'smooth',
      });
    });
  }

  let folded = false;
  let lastY = window.scrollY;
  let deltaAccum = 0;
  let lastDir: 'down' | 'up' | null = null;
  let lockedUntil = 0;
  let pendingState: boolean | null = null;
  let pendingTimer: number | undefined;

  const FOLD_THRESHOLD = 8;
  const TOP_OPEN_ZONE = 48;
  const LOCK_MS = 320;

  const setFolded = (next: boolean, immediate = false) => {
    if (folded === next) return;
    if (next && dockWrap.matches(':focus-within')) return;

    const now = performance.now();
    if (!immediate && now < lockedUntil && !reducedMotionMql.matches) {
      pendingState = next;
      window.clearTimeout(pendingTimer);
      pendingTimer = window.setTimeout(() => {
        if (pendingState !== null) {
          const target = pendingState;
          pendingState = null;
          setFolded(target, false);
        }
      }, lockedUntil - now + 10);
      return;
    }

    window.clearTimeout(pendingTimer);
    folded = next;
    dockWrap.dataset.folded = folded ? 'true' : 'false';
    lockedUntil = reducedMotionMql.matches ? 0 : now + LOCK_MS;
    pendingState = null;
  };

  // Tapping the folded capsule opens it immediately before navigating
  dock.addEventListener(
    'click',
    (event) => {
      if (!folded) return;
      event.preventDefault();
      event.stopPropagation();
      setFolded(false, true);
    },
    { capture: true }
  );

  // Never fold while keyboard focus is inside; entering focus expands immediately
  dockWrap.addEventListener('focusin', () => {
    if (folded) setFolded(false, true);
  });

  window.addEventListener(
    'scroll',
    () => {
      const y = window.scrollY;
      const maxScroll = Math.max(0, document.documentElement.scrollHeight - window.innerHeight);

      // Ignore rubber-band bounce past either end
      if (y < 0 || (maxScroll > 0 && y > maxScroll)) {
        lastY = Math.max(0, Math.min(maxScroll, y));
        return;
      }

      if (y <= TOP_OPEN_ZONE) {
        lastY = y;
        deltaAccum = 0;
        lastDir = null;
        setFolded(false, true);
        return;
      }

      const diff = y - lastY;
      lastY = y;

      // Ignore jumps larger than a viewport (restored position, anchor jump)
      if (Math.abs(diff) > window.innerHeight || diff === 0) {
        deltaAccum = 0;
        lastDir = null;
        return;
      }

      const dir: 'down' | 'up' = diff > 0 ? 'down' : 'up';
      if (dir !== lastDir) {
        lastDir = dir;
        deltaAccum = Math.abs(diff);
      } else {
        deltaAccum += Math.abs(diff);
      }

      if (deltaAccum >= FOLD_THRESHOLD) {
        setFolded(dir === 'down');
        deltaAccum = 0;
      }
    },
    { passive: true }
  );
}

interface ViewTransitionLike {
  finished: Promise<void>;
  types?: Set<string>;
}

interface PageNavigationEventLike extends Event {
  viewTransition?: ViewTransitionLike | null;
  activation?: {
    from?: { url?: string | null } | null;
    entry?: { url?: string | null } | null;
  } | null;
}

function extractThoughtSlug(urlString: string | null | undefined): string | null {
  if (!urlString) return null;
  try {
    const pathname = new URL(urlString, window.location.origin).pathname.replace(/\/+$/, '');
    const match = pathname.match(/^\/(?:zh\/)?thoughts\/([^/]+)$/);
    return match ? decodeURIComponent(match[1]) : null;
  } catch {
    return null;
  }
}

function initThoughtContinuity(): void {
  // Record prev/next direction when clicking adjacent article navigation links
  document.addEventListener('click', (event) => {
    const navLink = (event.target as HTMLElement | null)?.closest<HTMLAnchorElement>('[data-thought-nav]');
    if (!navLink) return;
    try {
      sessionStorage.setItem('site-thought-nav', navLink.dataset.thoughtNav ?? '');
    } catch {}
  });

  const assignSharedNames = (slug: string): HTMLElement[] => {
    const tagged: HTMLElement[] = [];
    const safeSlug = CSS.escape(slug);
    const titleEl = document.querySelector<HTMLElement>(`[data-thought-slug="${safeSlug}"]`);
    if (titleEl) {
      titleEl.style.viewTransitionName = 'thought-title';
      tagged.push(titleEl);
    }
    const dateEl = document.querySelector<HTMLElement>(`[data-thought-date="${safeSlug}"]`);
    if (dateEl) {
      dateEl.style.viewTransitionName = 'thought-date';
      tagged.push(dateEl);
    }
    return tagged;
  };

  const clearSharedNames = (elements: HTMLElement[]) => {
    for (const el of elements) {
      el.style.removeProperty('view-transition-name');
    }
  };

  window.addEventListener('pageswap', (rawEvent) => {
    const event = rawEvent as PageNavigationEventLike;
    if (!event.viewTransition || !event.activation) return;
    const fromSlug = extractThoughtSlug(event.activation.from?.url);
    const toSlug = extractThoughtSlug(event.activation.entry?.url);

    let tagged: HTMLElement[] = [];
    if (!fromSlug && toSlug) {
      event.viewTransition.types?.add('thought-forward');
      tagged = assignSharedNames(toSlug);
    } else if (fromSlug && !toSlug) {
      event.viewTransition.types?.add('thought-back');
      tagged = assignSharedNames(fromSlug);
    }

    if (tagged.length > 0) {
      event.viewTransition.finished.finally(() => clearSharedNames(tagged));
    }
  });

  window.addEventListener('pagereveal', (rawEvent) => {
    const event = rawEvent as PageNavigationEventLike;
    if (!event.viewTransition) return;
    const activation = (window as Window & { navigation?: { activation?: PageNavigationEventLike['activation'] } })
      .navigation?.activation;
    if (!activation) return;

    const fromSlug = extractThoughtSlug(activation.from?.url);
    const toSlug = extractThoughtSlug(activation.entry?.url);

    let tagged: HTMLElement[] = [];
    if (!fromSlug && toSlug) {
      event.viewTransition.types?.add('thought-forward');
      tagged = assignSharedNames(toSlug);
    } else if (fromSlug && !toSlug) {
      event.viewTransition.types?.add('thought-back');
      tagged = assignSharedNames(fromSlug);
    } else if (fromSlug && toSlug && fromSlug !== toSlug) {
      let navDir = '';
      try {
        navDir = sessionStorage.getItem('site-thought-nav') ?? '';
        sessionStorage.removeItem('site-thought-nav');
      } catch {}
      if (navDir === 'prev') event.viewTransition.types?.add('thought-prev');
      if (navDir === 'next') event.viewTransition.types?.add('thought-next');
    }

    if (tagged.length > 0) {
      event.viewTransition.finished.finally(() => clearSharedNames(tagged));
    }
  });
}

function initCodeBlocks(): void {
  const blocks = Array.from(document.querySelectorAll<HTMLPreElement>('.prose pre'));
  if (blocks.length === 0) return;
  const labels = getToastLabels();

  for (const pre of blocks) {
    if (pre.parentElement?.classList.contains('code-figure')) continue;

    const rawLang =
      pre.getAttribute('data-language') ||
      pre.querySelector('code')?.className.match(/language-([\w-]+)/)?.[1] ||
      '';
    const langLabel = rawLang && rawLang !== 'plaintext' && rawLang !== 'text' ? rawLang : 'code';
    const codeText = pre.querySelector('code')?.textContent ?? pre.textContent ?? '';

    const figure = document.createElement('div');
    figure.className = 'code-figure';

    const toolbar = document.createElement('div');
    toolbar.className = 'code-toolbar';

    const badge = document.createElement('span');
    badge.className = 'code-lang';
    badge.textContent = langLabel;

    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'copy-btn copy-btn--quiet code-copy-btn';
    btn.dataset.copyText = codeText.replace(/\n$/, '');
    btn.dataset.copyLabel = labels.codeCopied;
    btn.innerHTML =
      `<span class="copy-icon-default" aria-hidden="true"><svg class="ui-icon" width="13" height="13" viewBox="0 0 16 16" fill="none"><rect x="5.5" y="5.5" width="7.5" height="8" rx="1.5" stroke="currentColor" stroke-width="1.4"/><path d="M10.5 5.5V3.75C10.5 3.06 9.94 2.5 9.25 2.5H3.75C3.06 2.5 2.5 3.06 2.5 3.75V9.25C2.5 9.94 3.06 10.5 3.75 10.5H5.5" stroke="currentColor" stroke-width="1.4" stroke-linecap="round"/></svg></span>` +
      `<span class="copy-icon-done" aria-hidden="true"><svg class="ui-icon" width="13" height="13" viewBox="0 0 16 16" fill="none"><path d="M3.5 8.5L6.5 11.5L12.75 4.75" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/></svg></span>` +
      `<span class="copy-btn-label">${labels.copyCode}</span>`;

    toolbar.append(badge, btn);
    pre.parentNode?.insertBefore(figure, pre);
    figure.append(toolbar, pre);
  }
}

function initTruncationTooltips(): void {
  const selector = '.cmd-item-title, .cmd-item-sub, .mobile-pager-title, .article-toc a';
  const syncTitle = (event: Event) => {
    const el = (event.target as HTMLElement | null)?.closest<HTMLElement>(selector);
    if (!el) return;
    const isTruncated = el.scrollWidth > el.clientWidth + 1;
    if (isTruncated) {
      const text = el.textContent?.trim();
      if (text) el.setAttribute('title', text);
    } else if (el.hasAttribute('title')) {
      el.removeAttribute('title');
    }
  };
  document.addEventListener('pointerover', syncTitle, { passive: true });
  document.addEventListener('focusin', syncTitle, { passive: true });
}

export function initSite(): void {
  initTouchActiveSupport();
  initToast();
  initNavbar();
  initColorSchemeToggle();
  initInkSwitcher();
  initLangSwitcher();
  initHeroSeal();
  initScrollProgressFallback();
  initPapersToggleAll();
  initThoughtScrollspy();
  initThoughtFilter();
  initCopyButtons();
  initCommandPalette();
  initMobileDock();
  initThoughtContinuity();
  initCodeBlocks();
  initTruncationTooltips();
  initNotFoundPath();
  initPixelPet();
}
