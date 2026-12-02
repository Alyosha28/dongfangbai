import { supportsTopLayerExit } from './transitions';

export interface ToastOptions {
  text: string;
  kind?: 'status' | 'action';
  icon?: 'check' | 'ink';
  sheen?: boolean;
  duration?: number;
  actionLabel?: string;
  onAction?: () => { text: string; duration?: number } | void;
  triggerEl?: HTMLElement | null;
}

type DocWithAriaNotify = Document & {
  ariaNotify?: (message: string, options?: { priority?: 'normal' | 'high' }) => void;
};

let dismissTimer: number | undefined;
let remainingMs = 0;
let timerStartedAt = 0;
let isPaused = false;
let pendingToast: ToastOptions | null = null;
let lastTriggerEl: HTMLElement | null = null;
let currentOnAction: ToastOptions['onAction'] | undefined;
let initialized = false;

function getElements() {
  const region = document.getElementById('siteToastRegion') as HTMLElement | null;
  const toast = document.getElementById('siteToast') as HTMLElement | null;
  const textEl = document.getElementById('siteToastText') as HTMLElement | null;
  const actionBtn = document.getElementById('siteToastAction') as HTMLButtonElement | null;
  const closeBtn = document.getElementById('siteToastClose') as HTMLButtonElement | null;
  const liveEl = document.getElementById('siteToastLive') as HTMLElement | null;
  return { region, toast, textEl, actionBtn, closeBtn, liveEl };
}

function announce(text: string, hasAction: boolean): void {
  const { liveEl } = getElements();
  const doc = document as DocWithAriaNotify;
  const message = hasAction ? `${text}.` : text;
  if (typeof doc.ariaNotify === 'function') {
    try {
      doc.ariaNotify(message, { priority: 'normal' });
      return;
    } catch {}
  }
  if (!liveEl) return;
  if (liveEl.textContent === message) {
    liveEl.textContent = '';
    requestAnimationFrame(() => {
      liveEl.textContent = message;
    });
  } else {
    liveEl.textContent = message;
  }
}

function isToastVisible(toast: HTMLElement): boolean {
  try {
    return toast.matches(':popover-open') || toast.hasAttribute('data-open');
  } catch {
    return toast.classList.contains(':popover-open') || toast.hasAttribute('data-open');
  }
}

function openPopover(toast: HTMLElement): void {
  toast.removeAttribute('data-closing');
  if (typeof toast.showPopover === 'function') {
    try {
      if (!isToastVisible(toast)) {
        toast.showPopover();
      }
      return;
    } catch {}
  }
  toast.setAttribute('data-open', '');
}

async function closePopover(toast: HTMLElement, restoreFocus = false): Promise<void> {
  window.clearTimeout(dismissTimer);
  dismissTimer = undefined;
  remainingMs = 0;

  if (!isToastVisible(toast)) return;

  const shouldRestoreFocus =
    restoreFocus &&
    toast.contains(document.activeElement) &&
    lastTriggerEl &&
    lastTriggerEl.isConnected;

  if (!supportsTopLayerExit()) {
    toast.setAttribute('data-closing', '');
    const animations = toast.getAnimations({ subtree: true });
    if (animations.length > 0) {
      await Promise.race([
        Promise.allSettled(animations.map((a) => a.finished)),
        new Promise((r) => window.setTimeout(r, 320)),
      ]);
    }
    if (!toast.hasAttribute('data-closing')) return;
    toast.removeAttribute('data-closing');
  }

  if (typeof toast.hidePopover === 'function') {
    try {
      toast.hidePopover();
    } catch {}
  }
  toast.removeAttribute('data-open');
  toast.removeAttribute('data-sheen');

  if (shouldRestoreFocus) {
    lastTriggerEl?.focus();
  }
}

function scheduleDismiss(toast: HTMLElement, ms: number): void {
  window.clearTimeout(dismissTimer);
  remainingMs = ms;
  if (isPaused) return;
  timerStartedAt = performance.now();
  dismissTimer = window.setTimeout(() => {
    void closePopover(toast, false);
  }, ms);
}

function pauseTimer(): void {
  if (isPaused) return;
  isPaused = true;
  if (dismissTimer !== undefined) {
    window.clearTimeout(dismissTimer);
    dismissTimer = undefined;
    const elapsed = performance.now() - timerStartedAt;
    remainingMs = Math.max(1200, remainingMs - elapsed);
  }
}

function resumeTimer(): void {
  const { toast } = getElements();
  if (!isPaused) return;
  isPaused = false;
  if (toast && isToastVisible(toast) && remainingMs > 0) {
    scheduleDismiss(toast, remainingMs);
  }
}

function triggerSheen(toast: HTMLElement, enabled: boolean): void {
  toast.removeAttribute('data-sheen');
  if (!enabled) return;
  void toast.offsetWidth;
  toast.setAttribute('data-sheen', 'true');
}

function renderToast(options: ToastOptions): void {
  const { toast, textEl, actionBtn } = getElements();
  if (!toast || !textEl || !actionBtn) return;

  const {
    text,
    kind = 'status',
    icon = 'check',
    sheen = kind === 'status',
    actionLabel,
    onAction,
    triggerEl,
  } = options;

  const defaultDuration =
    kind === 'action' ? 5200 : Math.min(5000, Math.max(3200, 2400 + text.length * 45));
  const duration = options.duration ?? defaultDuration;

  lastTriggerEl = triggerEl ?? (document.activeElement as HTMLElement | null);
  currentOnAction = onAction;

  const alreadyOpen = isToastVisible(toast) && !toast.hasAttribute('data-closing');

  toast.dataset.kind = kind;
  toast.dataset.icon = icon;
  textEl.textContent = text;

  if (kind === 'action' && actionLabel && onAction) {
    actionBtn.textContent = actionLabel;
    actionBtn.hidden = false;
  } else {
    actionBtn.textContent = '';
    actionBtn.hidden = true;
  }

  if (alreadyOpen) {
    toast.setAttribute('data-morph', 'true');
    window.setTimeout(() => toast.removeAttribute('data-morph'), 360);
  }

  openPopover(toast);
  triggerSheen(toast, sheen);
  announce(text, kind === 'action' && Boolean(actionLabel));
  scheduleDismiss(toast, duration);
}

export function initToast(): void {
  if (initialized) return;
  const { toast, actionBtn, closeBtn } = getElements();
  if (!toast || !actionBtn || !closeBtn) return;
  initialized = true;

  toast.addEventListener('pointerenter', pauseTimer);
  toast.addEventListener('pointerleave', resumeTimer);
  toast.addEventListener('focusin', pauseTimer);
  toast.addEventListener('focusout', (event) => {
    const nextFocus = event.relatedTarget as Node | null;
    if (!nextFocus || !toast.contains(nextFocus)) {
      resumeTimer();
    }
  });

  toast.addEventListener('keydown', (event) => {
    if (event.key === 'Escape') {
      event.preventDefault();
      void closePopover(toast, true);
    }
  });

  closeBtn.addEventListener('click', (event) => {
    if (!supportsTopLayerExit() || typeof toast.hidePopover !== 'function') {
      event.preventDefault();
      void closePopover(toast, true);
    } else {
      window.clearTimeout(dismissTimer);
      if (toast.contains(document.activeElement) && lastTriggerEl?.isConnected) {
        requestAnimationFrame(() => lastTriggerEl?.focus());
      }
    }
  });

  actionBtn.addEventListener('click', () => {
    const handler = currentOnAction;
    if (!handler) return;
    currentOnAction = undefined;
    const result = handler();
    if (result && result.text) {
      renderToast({
        text: result.text,
        kind: 'status',
        icon: 'check',
        sheen: true,
        duration: result.duration ?? 1600,
        triggerEl: lastTriggerEl,
      });
    } else {
      void closePopover(toast, true);
    }
  });
}

export function showToast(options: ToastOptions): void {
  initToast();

  // Never surface a toast behind an open modal dialog (it would be inert / missed)
  const openDialog = document.querySelector<HTMLDialogElement>('dialog[open]');
  if (openDialog) {
    pendingToast = options;
    openDialog.addEventListener(
      'close',
      () => {
        if (!pendingToast) return;
        const queued = pendingToast;
        pendingToast = null;
        requestAnimationFrame(() => renderToast(queued));
      },
      { once: true }
    );
    return;
  }

  renderToast(options);
}

export function getToastLabels(): {
  undo: string;
  inkPrefix: string;
  inkRevertedPrefix: string;
  copyCode: string;
  codeCopied: string;
} {
  const region = document.getElementById('siteToastRegion');
  return {
    undo: region?.dataset.undoLabel || 'Undo',
    inkPrefix: region?.dataset.inkPrefix || 'Ink: ',
    inkRevertedPrefix: region?.dataset.inkRevertedPrefix || 'Restored ',
    copyCode: region?.dataset.copyCodeLabel || 'Copy',
    codeCopied: region?.dataset.codeCopiedLabel || 'Code copied',
  };
}
