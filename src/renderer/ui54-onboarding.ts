// YOUS-PRO Studio 5.4/5.5 (Path C) — first-run onboarding tour.
// 5.5: 8 steps (adds Color/Audio + shortcuts/motion), progress bar,
// arrow-key navigation, focus trap, target highlight, reduced motion.
// ONBOARDING_STEPS54 stays the original 6 for compatibility.
//
// The pure state machine (shouldShow / mark / reset) is unit-testable in
// Node; the DOM overlay (OnboardingTour54) only runs in the renderer.
// The tour shows exactly once per browser profile: closing or skipping it
// records the "seen" flag in localStorage, and it can be reopened on
// demand from the timeline toolbar button (the Settings drawer is owned
// by another path, so the toolbar is the documented reopen entry point).
import {
  currentReducedMotion55, formatUi54, t54, UI54_ONBOARDING_KEY,
  REDUCED_MOTION_CLASS55, type Ui54Locale,
} from './ui54-i18n.js';

export interface OnboardingStep54 {
  id: string;
  titleKey: string;
  bodyKey: string;
  /** CSS selector of the UI area this step talks about (informational). */
  target: string;
}

export const ONBOARDING_STEPS54: readonly OnboardingStep54[] = [
  { id: 'welcome', titleKey: 'onboarding.step1.title', bodyKey: 'onboarding.step1.body', target: '#topbar' },
  { id: 'timeline', titleKey: 'onboarding.step2.title', bodyKey: 'onboarding.step2.body', target: '#timeline-panel' },
  { id: 'library', titleKey: 'onboarding.step3.title', bodyKey: 'onboarding.step3.body', target: '#library-panel' },
  { id: 'preview', titleKey: 'onboarding.step4.title', bodyKey: 'onboarding.step4.body', target: '#preview-panel' },
  { id: 'palette', titleKey: 'onboarding.step5.title', bodyKey: 'onboarding.step5.body', target: '#btn-palette-open' },
  { id: 'export', titleKey: 'onboarding.step6.title', bodyKey: 'onboarding.step6.body', target: '#btn-export-open' },
];

/** 5.5 tour: the 5.4 steps plus Color/Audio and shortcuts/motion (8). */
export const ONBOARDING_STEPS55: readonly OnboardingStep54[] = [
  ...ONBOARDING_STEPS54.slice(0, 5),
  { id: 'color-audio', titleKey: 'onboarding.step7.title', bodyKey: 'onboarding.step7.body', target: '#color-panel' },
  { id: 'shortcuts-motion', titleKey: 'onboarding.step8.title', bodyKey: 'onboarding.step8.body', target: '#btn-palette-open' },
  ONBOARDING_STEPS54[5]!,
];

/** True when the tour should be shown (never shown before). */
export function shouldShowOnboarding54(seen: boolean | null): boolean {
  return seen !== true;
}

/** Parse the stored flag: only the exact string '1' counts as seen. */
export function parseOnboardingSeen54(raw: string | null): boolean {
  return raw === '1';
}

/** Index of the next step, clamped to the last step. */
export function nextOnboardingStep54(
  current: number, total: number = ONBOARDING_STEPS54.length,
): number {
  return Math.min(Math.max(0, total - 1), current + 1);
}

/** Index of the previous step, clamped to the first step. */
export function prevOnboardingStep54(current: number): number {
  return Math.max(0, current - 1);
}

/** Tour completion 0..1 for the progress bar (5.5). */
export function onboardingProgress55(step: number, total: number): number {
  if (total <= 1) return 1;
  return Math.min(1, Math.max(0, step / (total - 1)));
}

export interface OnboardingStore54 {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

/** Read the seen flag through a storage-like object (localStorage in prod). */
export function readOnboardingSeen54(store: OnboardingStore54): boolean {
  try {
    return parseOnboardingSeen54(store.getItem(UI54_ONBOARDING_KEY));
  } catch {
    return false;
  }
}

/** Persist "tour shown" through a storage-like object. */
export function markOnboardingSeen54(store: OnboardingStore54): void {
  try {
    store.setItem(UI54_ONBOARDING_KEY, '1');
  } catch {
    // Storage unavailable (private mode, etc.): the tour simply shows
    // again next launch; never crash the app over onboarding state.
  }
}

/** Clear the seen flag so the tour shows again (reopen / reset path). */
export function resetOnboarding54(store: OnboardingStore54): void {
  try {
    store.removeItem(UI54_ONBOARDING_KEY);
  } catch {
    // Ignore storage errors; see markOnboardingSeen54.
  }
}

// ------------------------------------------------------------ DOM overlay
export interface OnboardingTourHost54 {
  locale(): Ui54Locale;
  /** Called once when the tour is dismissed (seen flag already stored). */
  onDone(): void;
}

/**
 * DOM tour (5.5): centred dialog over a highlighted target, progress bar,
 * step dots, Back/Next/Skip/Done, arrow-key + Escape navigation and a
 * focus trap. No innerHTML; all text comes from the i18n dictionary.
 * `show(force)` reopens the tour even when already seen. Reduced-motion
 * preference adds .ui55-reduced-motion (Lane A styles it; transitions
 * are also disabled inline so it works before styles land).
 */
export class OnboardingTour54 {
  private overlay: HTMLElement | null = null;
  private step = 0;
  private highlighted: HTMLElement | null = null;
  private readonly host: OnboardingTourHost54;

  constructor(host: OnboardingTourHost54) {
    this.host = host;
  }

  get visible(): boolean {
    return this.overlay !== null;
  }

  show(store: OnboardingStore54, force = false): void {
    if (this.overlay) return;
    if (!force && readOnboardingSeen54(store)) return;
    this.step = 0;
    this.render();
  }

  close(store: OnboardingStore54): void {
    markOnboardingSeen54(store);
    this.clearHighlight();
    this.overlay?.remove();
    this.overlay = null;
    this.host.onDone();
  }

  private clearHighlight(): void {
    if (!this.highlighted) return;
    this.highlighted.classList.remove('ui55-tour-target');
    this.highlighted.style.outline = '';
    this.highlighted.style.outlineOffset = '';
    this.highlighted = null;
  }

  private highlight(target: string): void {
    this.clearHighlight();
    let node: HTMLElement | null = null;
    try { node = document.querySelector<HTMLElement>(target); } catch { node = null; }
    if (!node) return;
    node.classList.add('ui55-tour-target');
    node.style.outline = '2px solid var(--accent-2, #ffb340)';
    node.style.outlineOffset = '2px';
    this.highlighted = node;
  }

  private go(step: number): void {
    this.step = Math.min(ONBOARDING_STEPS55.length - 1, Math.max(0, step));
    this.rerender();
  }

  private render(): void {
    const locale = this.host.locale();
    const total = ONBOARDING_STEPS55.length;
    const step = ONBOARDING_STEPS55[this.step]!;
    const last = this.step === total - 1;
    const reduced = currentReducedMotion55();

    const overlay = document.createElement('div');
    overlay.className = 'ui54-onboarding-overlay ui55-onboarding-overlay';
    if (reduced) overlay.classList.add(REDUCED_MOTION_CLASS55);
    overlay.setAttribute('role', 'dialog');
    overlay.setAttribute('aria-modal', 'true');
    overlay.setAttribute('aria-label', t54(locale, 'onboarding.title'));

    const dialog = document.createElement('div');
    dialog.className = 'ui54-onboarding-dialog ui55-onboarding-dialog';
    if (!reduced) dialog.style.transition = 'opacity .18s ease, transform .18s ease';

    const counter = document.createElement('p');
    counter.className = 'ui54-onboarding-counter';
    counter.textContent = formatUi54(locale, 'onboarding.progress',
      { step: this.step + 1, total });

    const progress = document.createElement('div');
    progress.className = 'ui55-onboarding-progress';
    progress.setAttribute('role', 'progressbar');
    progress.setAttribute('aria-valuemin', '0');
    progress.setAttribute('aria-valuemax', String(total));
    progress.setAttribute('aria-valuenow', String(this.step + 1));
    progress.setAttribute('aria-label', t54(locale, 'onboarding.title'));
    progress.style.height = '4px';
    progress.style.borderRadius = '2px';
    progress.style.background = 'var(--panel-3, #2a2e3d)';
    progress.style.overflow = 'hidden';
    const bar = document.createElement('div');
    bar.className = 'ui55-onboarding-progress-bar';
    bar.style.height = '100%';
    bar.style.width = `${Math.round(((this.step + 1) / total) * 100)}%`;
    bar.style.background = 'var(--accent, #4f8cff)';
    if (!reduced) bar.style.transition = 'width .18s ease';
    progress.append(bar);

    const title = document.createElement('h2');
    title.textContent = t54(locale, step.titleKey);
    const body = document.createElement('p');
    body.className = 'ui54-onboarding-body';
    body.setAttribute('aria-live', 'polite');
    body.textContent = t54(locale, step.bodyKey);
    const keysHint = document.createElement('p');
    keysHint.className = 'ui55-onboarding-keys hint';
    keysHint.textContent = t54(locale, 'onboarding.keyboardHint');

    const dots = document.createElement('div');
    dots.className = 'ui54-onboarding-dots';
    dots.setAttribute('aria-label', t54(locale, 'onboarding.title'));
    ONBOARDING_STEPS55.forEach((s, i) => {
      const dot = document.createElement('button');
      dot.type = 'button';
      dot.className = 'ui54-onboarding-dot';
      dot.classList.toggle('active', i === this.step);
      dot.setAttribute('aria-label', t54(locale, s.titleKey));
      dot.setAttribute('aria-current', i === this.step ? 'step' : 'false');
      dot.addEventListener('click', () => this.go(i));
      dots.append(dot);
    });

    const actions = document.createElement('div');
    actions.className = 'ui54-onboarding-actions';
    const skip = document.createElement('button');
    skip.type = 'button';
    skip.textContent = t54(locale, 'onboarding.skip');
    skip.addEventListener('click', () => this.close(window.localStorage));
    if (this.step > 0) {
      const back = document.createElement('button');
      back.type = 'button';
      back.textContent = t54(locale, 'onboarding.back');
      back.addEventListener('click', () =>
        this.go(prevOnboardingStep54(this.step)));
      actions.append(back);
    }
    const next = document.createElement('button');
    next.type = 'button';
    next.className = 'ui54-primary';
    next.textContent = last ? t54(locale, 'onboarding.done') : t54(locale, 'onboarding.next');
    next.addEventListener('click', () => {
      if (last) this.close(window.localStorage);
      else this.go(nextOnboardingStep54(this.step, total));
    });
    actions.append(skip, next);

    dialog.append(counter, progress, title, body, keysHint, dots, actions);
    overlay.append(dialog);
    overlay.addEventListener('pointerdown', (ev) => {
      if (ev.target === overlay) this.close(window.localStorage);
    });
    overlay.addEventListener('keydown', (ev) => {
      // In RTL the visual "forward" arrow flips; keep logical order:
      // ArrowRight always means next step in LTR time, previous in RTL.
      const rtl = locale === 'ar';
      if (ev.key === 'Escape') {
        ev.preventDefault();
        this.close(window.localStorage);
      } else if (ev.key === (rtl ? 'ArrowLeft' : 'ArrowRight')) {
        ev.preventDefault();
        if (last) this.close(window.localStorage);
        else this.go(nextOnboardingStep54(this.step, total));
      } else if (ev.key === (rtl ? 'ArrowRight' : 'ArrowLeft')) {
        ev.preventDefault();
        this.go(prevOnboardingStep54(this.step));
      } else if (ev.key === 'Tab') {
        // Focus trap: cycle within the dialog.
        const focusables = [...dialog.querySelectorAll<HTMLElement>('button')];
        if (focusables.length === 0) return;
        const first = focusables[0]!;
        const lastEl = focusables[focusables.length - 1]!;
        if (ev.shiftKey && document.activeElement === first) {
          ev.preventDefault(); lastEl.focus();
        } else if (!ev.shiftKey && document.activeElement === lastEl) {
          ev.preventDefault(); first.focus();
        }
      }
    });
    document.body.append(overlay);
    this.overlay = overlay;
    this.highlight(step.target);
    next.focus();
  }

  private rerender(): void {
    if (this.overlay === null) return;
    this.overlay.remove();
    this.overlay = null;
    this.render();
  }
}
