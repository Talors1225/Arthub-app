import { byId as $, phone, readStorage, writeStorage } from './workspace-controls.mjs?v=20261127-studio-nav1';
import { translateLabel } from './workspace-language.mjs?v=20261128-picture-crop';

const STORAGE_KEY = 'arthub.onboarding.v1';

export function buildMaskPath(viewportW, viewportH, rect, radius = 10) {
  const w = Math.max(0, Math.round(viewportW));
  const h = Math.max(0, Math.round(viewportH));
  const outer = `M0 0H${w}V${h}H0Z`;
  if (!rect || rect.width <= 0 || rect.height <= 0) return outer;
  const x = Math.max(0, Math.min(w, rect.left));
  const y = Math.max(0, Math.min(h, rect.top));
  const right = Math.max(x, Math.min(w, rect.left + rect.width));
  const bottom = Math.max(y, Math.min(h, rect.top + rect.height));
  const rw = right - x;
  const rh = bottom - y;
  if (rw < 2 || rh < 2) return outer;
  const r = Math.max(0, Math.min(radius, rw / 2, rh / 2));
  const inner =
    `M${x + r} ${y}` +
    `H${right - r}` +
    `A${r} ${r} 0 0 1 ${right} ${y + r}` +
    `V${bottom - r}` +
    `A${r} ${r} 0 0 1 ${right - r} ${bottom}` +
    `H${x + r}` +
    `A${r} ${r} 0 0 1 ${x} ${bottom - r}` +
    `V${y + r}` +
    `A${r} ${r} 0 0 1 ${x + r} ${y}Z`;
  return `${outer} ${inner}`;
}

export function mergeRects(rects) {
  const valid = rects.filter((r) => r && r.width > 1 && r.height > 1);
  if (!valid.length) return null;
  const left = Math.min(...valid.map((r) => r.left));
  const top = Math.min(...valid.map((r) => r.top));
  const right = Math.max(...valid.map((r) => r.right));
  const bottom = Math.max(...valid.map((r) => r.bottom));
  return { left, top, right, bottom, width: right - left, height: bottom - top };
}

export function computeFallbackPosition(
  viewportW,
  viewportH,
  rect,
  cardW,
  cardH,
  side = 'center',
  gap = 12,
  margin = 12
) {
  const clampX = (x) => Math.round(Math.max(margin, Math.min(viewportW - cardW - margin, x)));
  const clampY = (y) => Math.round(Math.max(margin, Math.min(viewportH - cardH - margin, y)));
  if (!rect || side === 'center') {
    return {
      left: clampX((viewportW - cardW) / 2),
      top: clampY((viewportH - cardH) / 2),
    };
  }
  const candidates = [];
  const push = (mode) => {
    if (mode === 'right') {
      const space = viewportW - rect.right - gap - margin;
      candidates.push({
        fits: space >= cardW,
        left: rect.right + gap,
        top: rect.top + (rect.height - cardH) / 2,
      });
    } else if (mode === 'left' || mode === 'left-top' || mode === 'left-bottom') {
      const space = rect.left - gap - margin;
      const top =
        mode === 'left-top'
          ? rect.top
          : mode === 'left-bottom'
            ? rect.bottom - cardH
            : rect.top + (rect.height - cardH) / 2;
      candidates.push({
        fits: space >= cardW,
        left: rect.left - cardW - gap,
        top,
      });
    } else if (mode === 'bottom' || mode === 'bottom-right') {
      const space = viewportH - rect.bottom - gap - margin;
      const left = mode === 'bottom-right' ? rect.right - cardW : rect.left;
      candidates.push({
        fits: space >= cardH,
        left,
        top: rect.bottom + gap,
      });
    } else if (mode === 'top') {
      const space = rect.top - gap - margin;
      candidates.push({
        fits: space >= cardH,
        left: rect.left + (rect.width - cardW) / 2,
        top: rect.top - cardH - gap,
      });
    }
  };
  const orderMap = {
    right: ['right', 'left', 'bottom', 'top'],
    left: ['left', 'right', 'bottom', 'top'],
    'left-top': ['left-top', 'left', 'bottom', 'top'],
    'left-bottom': ['left-bottom', 'left', 'top', 'bottom'],
    bottom: ['bottom', 'top', 'right', 'left'],
    'bottom-right': ['bottom-right', 'bottom', 'top', 'left'],
    top: ['top', 'bottom', 'right', 'left'],
  };
  for (const mode of orderMap[side] || ['bottom', 'top', 'right', 'left']) push(mode);
  const chosen = candidates.find((c) => c.fits) || candidates[0];
  return { left: clampX(chosen.left), top: clampY(chosen.top) };
}

let supportsDisplayTransition;
function canTransitionDisplay() {
  if (supportsDisplayTransition !== undefined) return supportsDisplayTransition;
  if (!window.CSS?.supports?.('transition-behavior', 'allow-discrete') || !document.body) {
    return false;
  }
  const probe = document.createElement('div');
  probe.style.cssText = 'transition: display 1s allow-discrete !important; display: block;';
  document.body.appendChild(probe);
  getComputedStyle(probe).display;
  probe.style.display = 'none';
  supportsDisplayTransition = getComputedStyle(probe).display === 'block';
  probe.remove();
  return supportsDisplayTransition;
}

function supportsTopLayerExit() {
  return !!window.CSS?.supports?.('overlay', 'auto') && canTransitionDisplay();
}

function rectInViewport(el, frameRect = null) {
  if (!el) return null;
  if (el.hidden || el.closest?.('[hidden]')) return null;
  const win = el.ownerDocument?.defaultView;
  if (win) {
    const cs = win.getComputedStyle(el);
    if (cs.display === 'none' || cs.visibility === 'hidden' || cs.opacity === '0') return null;
  }
  const r = el.getBoundingClientRect();
  if (r.width < 2 || r.height < 2) return null;
  const ox = frameRect ? frameRect.left : 0;
  const oy = frameRect ? frameRect.top : 0;
  const left = r.left + ox;
  const top = r.top + oy;
  const right = r.right + ox;
  const bottom = r.bottom + oy;
  if (right <= 0 || bottom <= 0 || left >= window.innerWidth || top >= window.innerHeight) return null;
  return { left, top, right, bottom, width: r.width, height: r.height };
}

function padRect(rect, pad = 6) {
  if (!rect) return null;
  const left = Math.max(0, rect.left - pad);
  const top = Math.max(0, rect.top - pad);
  const right = Math.min(window.innerWidth, rect.right + pad);
  const bottom = Math.min(window.innerHeight, rect.bottom + pad);
  return { left, top, right, bottom, width: Math.max(0, right - left), height: Math.max(0, bottom - top) };
}

export function createOnboarding({
  getViewer,
  getActiveGame,
  isInLibrary,
  isHome,
  navigation,
  getLanguage,
  onBeforeStart,
}) {
  const backdrop = document.createElement('div');
  backdrop.id = 'onboarding-backdrop';
  backdrop.hidden = true;
  backdrop.innerHTML =
    '<svg class="onboarding-mask" aria-hidden="true"><path class="onboarding-scrim-path" fill-rule="evenodd"></path></svg>' +
    '<div id="onboarding-spotlight" hidden></div>';

  const tour = document.createElement('dialog');
  tour.id = 'onboarding-tour';
  tour.setAttribute('popover', 'manual');
  tour.setAttribute('aria-labelledby', 'onboarding-title');
  tour.setAttribute('aria-describedby', 'onboarding-body');
  tour.innerHTML =
    '<header class="onboarding-head">' +
      '<span class="onboarding-badge" id="onboarding-step-label"></span>' +
      '<button type="button" class="onboarding-close" aria-label="关闭指引" title="关闭指引 (Esc)">×</button>' +
    '</header>' +
    '<h2 id="onboarding-title"></h2>' +
    '<p id="onboarding-body"></p>' +
    '<ul class="onboarding-hints" id="onboarding-hints" hidden></ul>' +
    '<footer class="onboarding-foot">' +
      '<div class="onboarding-progress">' +
        '<div class="onboarding-dots" aria-label="指引进度"></div>' +
      '</div>' +
      '<div class="onboarding-actions">' +
        '<button type="button" class="onboarding-prev">上一步</button>' +
        '<button type="button" class="onboarding-skip">跳过</button>' +
        '<button type="button" class="onboarding-next">下一步</button>' +
      '</div>' +
    '</footer>';

  document.body.append(backdrop, tour);

  const maskSvg = backdrop.querySelector('.onboarding-mask');
  const maskPath = backdrop.querySelector('.onboarding-scrim-path');
  const spotlight = backdrop.querySelector('#onboarding-spotlight');
  const stepLabel = tour.querySelector('#onboarding-step-label');
  const titleEl = tour.querySelector('#onboarding-title');
  const bodyEl = tour.querySelector('#onboarding-body');
  const hintsEl = tour.querySelector('#onboarding-hints');
  const dotsEl = tour.querySelector('.onboarding-dots');
  const closeBtn = tour.querySelector('.onboarding-close');
  const skipBtn = tour.querySelector('.onboarding-skip');
  const prevBtn = tour.querySelector('.onboarding-prev');
  const nextBtn = tour.querySelector('.onboarding-next');

  const supportsPopover =
    Object.hasOwn(HTMLElement.prototype, 'popover') && typeof tour.showPopover === 'function';

  let active = false;
  let currentMode = 'workspace';
  let steps = [];
  let index = 0;
  let invoker = null;
  let autoTimer = 0;
  let rafId = 0;
  let openedDirectoryForTour = false;
  let keyAbort = null;

  const t = (text) => translateLabel(text, getLanguage?.() || 'zh-CN');

  function readState() {
    return readStorage(localStorage, STORAGE_KEY, { workspaceDone: false });
  }

  function markWorkspaceDone() {
    const state = readState();
    if (state.workspaceDone) return;
    writeStorage(localStorage, STORAGE_KEY, { ...state, workspaceDone: true });
  }

  function viewerTarget(selectors) {
    const api = getViewer?.();
    const doc = api?.doc;
    const frame = api?.frame || api?.win?.frameElement;
    if (!doc || !frame) return null;
    const frameRect = frame.getBoundingClientRect();
    const rects = [];
    for (const sel of selectors) {
      const el = doc.querySelector(sel);
      const r = rectInViewport(el, frameRect);
      if (r) rects.push(r);
    }
    return mergeRects(rects);
  }

  const touchUI = () => phone.matches || !!window.__arthubMobileShell || matchMedia('(pointer: coarse)').matches;
  function buildWorkspaceSteps() {
    const inLib = !!isInLibrary?.();
    const activeGame = getActiveGame?.();
    const hasSidebar =
      activeGame !== 'local-mod' && $('workspace')?.classList.contains('sidebar-catalog');
    const list = [];

    if (!inLib) {
      list.push({
        id: 'stage',
        title: '缩放与移动画面',
        body: touchUI() ? '双指缩放，单指拖动画面。打开「互动」后，点按圆点触发动作。' : '滚轮缩放，拖动画面，按 F 适应窗口。打开「互动」后，点击圆点触发动作。',
        resolve() {
          return { rect: null, side: 'center', radius: 12 };
        },
      });
    }

    if (activeGame !== 'local-mod' && activeGame !== 'pack-viewer' && activeGame !== 'engine-fated') {
      list.push({
        id: 'directory',
        title: '左侧目录 · 分类与按角色查找',
        body: '点「分类」可按资源类型筛选、搜索名称，或选择「按角色」将同一角色的全部皮肤、立绘与演出聚合浏览；拖动目录右边缘可自由调节宽窄，双击恢复默认。',
        hints: ['分类含按角色聚合', '拖动右边缘 调宽窄', '/ 快速搜索'],
        onEnter() {
          if (!phone.matches && hasSidebar && !navigation.directoryVisible) {
            openedDirectoryForTour = true;
            navigation.showDirectory();
          }
        },
        resolve() {
          const dirRect = rectInViewport($('resources'));
          if (dirRect && !phone.matches) {
            return { rect: dirRect, side: 'right', radius: 0 };
          }
          const btnRect = rectInViewport($('reveal-list'));
          if (btnRect) {
            return { rect: padRect(btnRect, 6), side: 'bottom', radius: 10 };
          }
          return { rect: null, side: 'center', radius: 10 };
        },
      });
    }

    list.push({
      id: 'context-nav',
      title: '返回首页与切换角色',
      body: '点左上角的房子图标返回首页。点「目录」查看当前资源库中的其他角色。',
      resolve() {
        const navRect = rectInViewport($('context-nav'));
        const badgeRect = rectInViewport($('stage-badge'));
        const merged = mergeRects([navRect, badgeRect]);
        if (merged) {
          return { rect: padRect(merged, 6), side: 'bottom', radius: 12 };
        }
        return { rect: null, side: 'center', radius: 10 };
      },
    });

    if (!inLib) {
      list.push({
        id: 'playback',
        title: '播放与动作',
        body: '在「播放」中选择动作，或暂停、循环播放。点倍速按钮可调速和逐帧查看。',
        resolve() {
          const btn = viewerTarget(['#sitePlayback']) || viewerTarget(['#siteMobileDock [data-action-label="播放"]']);
          if (btn) return { rect: padRect(btn, 5), side: 'left-top', radius: 10 };
          return { rect: null, side: 'center', radius: 10 };
        },
      });

      list.push({
        id: 'tools',
        title: '右侧功能面板',
        body: '在工具栏选择部件、声音、画面或导出。再次点选当前工具即可收起面板。',
        resolve() {
          const toolsRect = viewerTarget(['#siteMobileDock']) || viewerTarget([
            '#siteParts', '#btnInteractTab', '#btnVoiceTab', '#siteVoice', '#siteExport', '#btnBg',
          ]);
          if (toolsRect) return { rect: padRect(toolsRect, 5), side: 'left', radius: 10 };
          return { rect: null, side: 'center', radius: 10 };
        },
      });
    }

    list.push({
      id: 'settings',
      title: '界面与外观',
      body: window.__arthubMobileShell
        ? '回到首页，点右上角的齿轮。可切换主题、关闭面板毛玻璃或更改导出画质。'
        : '打开「设置」可切换主题、关闭面板毛玻璃或更改导出画质。',
      resolve() {
        const settingsBtn = rectInViewport($('site-tools')?.querySelector('[data-settings]'));
        if (settingsBtn) {
          return { rect: padRect(settingsBtn, 6), side: 'left-bottom', radius: 10 };
        }
        const gameSwitch = rectInViewport($('game-switch'));
        if (gameSwitch) {
          return { rect: padRect(gameSwitch, 6), side: 'bottom', radius: 10 };
        }
        return { rect: null, side: 'center', radius: 10 };
      },
    });

    return list;
  }

  function buildLibrarySteps() {
    const step = (id, title, body, selectors) => ({
      id, title, body,
      resolve() {
        return { rect: padRect(viewerTarget(selectors), 4), side: 'bottom', radius: 10 };
      },
    });
    return [
      step('library-search', '查找资源', '输入角色名，查找当前资源库中的内容。', ['#btnSearchToggle', '#modSearch']),
      step('library-more', '管理当前库', '点「＋」导入资源。点「…」管理角色或更改排序。', ['#catalogMore']),
      step('library-back', '返回首页', '点库名左边的箭头，回到所有资源库的封面。', ['#btnBackHome']),
    ];
  }

  function buildHomeSteps() {
    // The empty state and a populated library use different controls. Ignore
    // the copy of "New library" inside the closed overflow menu.
    const button = (selectors) => Array.from(document.querySelectorAll(selectors))
      .find(el => el.getClientRects().length && !el.closest('[hidden]'));
    const empty = !!button('#home .ah-empty-guide .lib-card-add');
    function guide(id, title, body, selector) {
      const target = () => button(selector);
      return {
        id, title, body, scrollEl: target,
        resolve() {
          return { rect: padRect(rectInViewport(target()), 4), side: 'bottom-right', radius: 10 };
        },
      };
    }
    return [
      guide('home-add-lib', '导入资源', window.__arthubMobileShell
        ? '选择 ZIP 或文件夹导入。资源会复制到应用内，原文件保留在手机上。'
        : '选择存放模型的文件夹。导入后，点资源库封面查看角色。',
        '#home .ah-import'),
      empty
        ? guide('home-manage-lib', '新建空资源库', '也可以先设置名称和封面，稍后再添加模型。', '#home .ah-empty-guide .lib-card-add')
        : guide('home-manage-lib', '整理资源库', '点「…」可新建或管理资源库，也能更改排序和切换视图。', '#offline-home-more'),
      guide('home-controls', '界面与外观', '点齿轮可切换主题、关闭面板毛玻璃或调整默认导出画质。',
        '#offline-top-controls .otc-settings'),
    ];
  }

  function applyLayout() {
    if (!active || !steps[index]) return;
    const step = steps[index];
    const resolved = step.resolve();
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const rect = resolved?.rect || null;
    const radius = resolved?.radius ?? 10;
    const side = rect ? resolved?.side || 'bottom' : 'center';

    maskSvg.setAttribute('viewBox', `0 0 ${vw} ${vh}`);
    maskPath.setAttribute('d', buildMaskPath(vw, vh, rect, radius));

    if (rect) {
      spotlight.hidden = false;
      spotlight.style.left = `${Math.round(rect.left)}px`;
      spotlight.style.top = `${Math.round(rect.top)}px`;
      spotlight.style.width = `${Math.round(rect.width)}px`;
      spotlight.style.height = `${Math.round(rect.height)}px`;
      spotlight.style.borderRadius = `${radius}px`;
    } else {
      spotlight.hidden = true;
    }

    // Use the same measured placement on rotation and on the first frame,
    // even in WebViews without CSS anchors. Transforms do not affect offsetWidth.
    const pos = computeFallbackPosition(vw, vh, rect, tour.offsetWidth, tour.offsetHeight, side);
    tour.style.left = pos.left + 'px';
    tour.style.top = pos.top + 'px';
  }

  function scheduleLayout() {
    if (!active) return;
    cancelAnimationFrame(rafId);
    rafId = requestAnimationFrame(applyLayout);
  }

  function renderStep() {
    if (!active || !steps.length) return;
    const step = steps[index];
    step.onEnter?.();

    const total = steps.length;
    stepLabel.textContent = `${t('使用导引')} · ${index + 1} / ${total}`;
    titleEl.textContent = t(step.title);
    bodyEl.textContent = t(step.body);

    const closeText = t('关闭指引');
    closeBtn.setAttribute('aria-label', closeText);
    closeBtn.title = `${closeText} (Esc)`;
    skipBtn.textContent = t('跳过');
    prevBtn.textContent = t('上一步');
    prevBtn.hidden = index === 0;
    skipBtn.hidden = index !== 0;
    const isLast = index === total - 1;
    nextBtn.textContent = t(isLast ? (currentMode === 'home' ? '完成指引' : '开始使用') : '下一步');

    hintsEl.replaceChildren();
    if (step.hints?.length) {
      for (const item of step.hints) {
        const li = document.createElement('li');
        li.textContent = t(item);
        hintsEl.append(li);
      }
      hintsEl.hidden = false;
    } else {
      hintsEl.hidden = true;
    }

    dotsEl.replaceChildren();
    for (let i = 0; i < total; i++) {
      const dot = document.createElement('button');
      dot.type = 'button';
      dot.className = 'onboarding-dot';
      dot.setAttribute('aria-label', `${i + 1} / ${total}`);
      if (i === index) dot.setAttribute('aria-current', 'step');
      dot.addEventListener('click', () => {
        if (i === index) return;
        index = i;
        renderStep();
      });
      dotsEl.append(dot);
    }

    step.scrollEl?.()?.scrollIntoView({ block: 'nearest', inline: 'nearest', behavior: 'instant' });

    applyLayout();
    scheduleLayout();
  }

  let backdropTimer = 0;

  function openSurface() {
    clearTimeout(backdropTimer);
    tour.removeAttribute('data-closing');
    backdrop.hidden = false;
    backdrop.classList.remove('is-open');
    if (supportsPopover) {
      if (!tour.matches(':popover-open')) tour.showPopover();
    } else {
      tour.setAttribute('data-fallback-open', '');
    }
    requestAnimationFrame(() => {
      if (active) backdrop.classList.add('is-open');
    });
  }

  async function closeSurface() {
    backdrop.classList.remove('is-open');
    const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;
    clearTimeout(backdropTimer);
    if (reduce) {
      if (!active) backdrop.hidden = true;
    } else {
      backdropTimer = setTimeout(() => {
        if (!active) backdrop.hidden = true;
      }, 220);
    }
    if (supportsPopover) {
      if (tour.matches(':popover-open')) {
        if (!supportsTopLayerExit()) {
          tour.setAttribute('data-closing', '');
          const animations = tour.getAnimations({ subtree: true });
          if (animations.length > 0) {
            await Promise.race([
              Promise.allSettled(animations.map((a) => a.finished)),
              new Promise((r) => setTimeout(r, 400)),
            ]);
          }
          if (!tour.hasAttribute('data-closing')) return;
          tour.removeAttribute('data-closing');
        }
        if (tour.matches(':popover-open')) tour.hidePopover();
      }
    } else {
      tour.removeAttribute('data-fallback-open');
    }
  }

  function attachKeys() {
    keyAbort?.abort();
    keyAbort = new AbortController();
    const { signal } = keyAbort;
    const onKeyDown = (e) => {
      if (!active) return;
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        close({ markDone: true, restoreFocus: true });
        return;
      }
      const inEditable = e.target?.closest?.('input,textarea,select');
      if (inEditable) return;
      if (e.key === 'ArrowRight') {
        e.preventDefault();
        next();
      } else if (e.key === 'ArrowLeft') {
        e.preventDefault();
        prev();
      }
    };
    window.addEventListener('keydown', onKeyDown, { capture: true, signal });
    window.addEventListener('resize', scheduleLayout, { passive: true, signal });
    window.addEventListener('scroll', scheduleLayout, { capture: true, passive: true, signal });
    const viewerWin = getViewer?.()?.win;
    if (viewerWin && viewerWin !== window) {
      try {
        viewerWin.addEventListener('keydown', onKeyDown, { capture: true, signal });
      } catch {}
    }
  }

  function termsVisible() {
    return document.documentElement.classList.contains('arthub-terms-open') || $('arthubTermsGate')?.open;
  }

  function start({ mode = null, manual = true, trigger = null } = {}) {
    clearTimeout(autoTimer);
    if (termsVisible()) return false;
    onBeforeStart?.();
    const library = isInLibrary?.() && getActiveGame?.() === 'pack-viewer';
    const resolvedMode = mode || (isHome?.() ? 'home' : library ? 'library' : 'workspace');
    const nextSteps = resolvedMode === 'home' ? buildHomeSteps()
      : resolvedMode === 'library' ? buildLibrarySteps() : buildWorkspaceSteps();
    if (!nextSteps.length) return false;

    currentMode = resolvedMode;
    steps = nextSteps;
    index = 0;
    openedDirectoryForTour = false;
    invoker = manual ? trigger || document.activeElement : null;
    active = true;

    openSurface();
    renderStep();
    attachKeys();

    // Per persistent-app-tours: only shift programmatic focus on explicit user action,
    // never hijack focus on automatic first-load appearance.
    if (manual) {
      requestAnimationFrame(() => {
        if (active) nextBtn.focus({ preventScroll: true });
      });
    }
    return true;
  }

  function close({ markDone = true, restoreFocus = false } = {}) {
    clearTimeout(autoTimer);
    cancelAnimationFrame(rafId);
    if (!active) return;
    active = false;
    keyAbort?.abort();
    keyAbort = null;
    if (markDone && currentMode === 'workspace') markWorkspaceDone();
    if (openedDirectoryForTour) {
      openedDirectoryForTour = false;
      navigation.closeDirectory?.();
    }
    const targetToFocus = restoreFocus ? invoker : null;
    invoker = null;
    closeSurface();
    if (targetToFocus?.isConnected && typeof targetToFocus.focus === 'function') {
      requestAnimationFrame(() => targetToFocus.focus({ preventScroll: true }));
    }
  }

  function next() {
    if (!active) return;
    if (index < steps.length - 1) {
      index++;
      renderStep();
    } else {
      close({ markDone: true, restoreFocus: true });
    }
  }

  function prev() {
    if (!active || index <= 0) return;
    index--;
    renderStep();
  }

  function maybeAutoStart() {
    if (termsVisible() || active || isHome?.() || isInLibrary?.()) return;
    if ($('settings')?.open || $('workspace')?.classList.contains('immersive')) return;
    if (readState().workspaceDone) return;
    clearTimeout(autoTimer);
    autoTimer = setTimeout(() => {
      if (termsVisible() || active || isHome?.() || isInLibrary?.()) return;
      if ($('settings')?.open || $('workspace')?.classList.contains('immersive')) return;
      if (readState().workspaceDone) return;
      start({ mode: 'workspace', manual: false });
    }, 650);
  }

  // Opening the consent dialog takes precedence even when the viewer becomes
  // ready first. Only a first-run confirmation may resume the automatic tour.
  document.addEventListener('arthub:terms-show', () => {
    clearTimeout(autoTimer);
    if (active) close({ markDone: false, restoreFocus: false });
  });
  document.addEventListener('arthub:terms-accepted', maybeAutoStart);
  closeBtn.addEventListener('click', () => close({ markDone: true, restoreFocus: true }));
  skipBtn.addEventListener('click', () => close({ markDone: true, restoreFocus: true }));
  prevBtn.addEventListener('click', prev);
  nextBtn.addEventListener('click', next);
  phone.addEventListener('change', scheduleLayout);

  return {
    get open() {
      return active;
    },
    start,
    close,
    maybeAutoStart,
    refreshLanguage() {
      if (active) renderStep();
    },
  };
}
