/*
 * ArtHub 离线版 · 首次启动使用声明（免责/版权提示）
 * - 首次启动或声明版本更新时弹出，必须明确选择后才可继续使用；
 * - 记录写入 localStorage（键含声明版本号），之后不再打扰；
 * - 首页「免责声明」入口可随时重新查看；
 * - 内嵌查看器 iframe（embed=1）不重复弹窗，由外层工作区统一负责。
 */
(function () {
  'use strict';

  var TERMS_VERSION = '2026-12-11';
  var STORAGE_KEY = 'arthub.terms.accepted.v1';
  var DIALOG_ID = 'arthubTermsGate';
  var STYLE_ID = 'arthub-terms-style';
  var open = false;
  var readonlyMode = false;
  var homeHintEl = null;
  var AGREE_DELAY_MS = 5000;
  var agreeCountdownTimer = null;

  function stopAgreeCountdown() {
    if (agreeCountdownTimer) {
      clearInterval(agreeCountdownTimer);
      agreeCountdownTimer = null;
    }
  }

  // 首次启动的声明必须停留 5 秒后才允许点击「同意并继续」。
  function startAgreeCountdown(agreeBtn, hintEl) {
    stopAgreeCountdown();
    if (!agreeBtn) return;
    var startedAt = Date.now();
    agreeBtn.disabled = true;
    agreeBtn.setAttribute('aria-disabled', 'true');
    agreeBtn.textContent = '同意并继续（5s）';
    if (hintEl) hintEl.textContent = '请先阅读上述声明，5 秒后可点击「同意并继续」。';
    var tick = function () {
      var remain = Math.max(0, AGREE_DELAY_MS - (Date.now() - startedAt));
      var seconds = Math.ceil(remain / 1000);
      if (seconds <= 0) {
        stopAgreeCountdown();
        agreeBtn.disabled = false;
        agreeBtn.removeAttribute('aria-disabled');
        agreeBtn.textContent = '同意并继续';
        if (hintEl) hintEl.textContent = '已可点击「同意并继续」。';
        return;
      }
      agreeBtn.textContent = '同意并继续（' + seconds + 's）';
    };
    tick();
    agreeCountdownTimer = setInterval(tick, 200);
  }

  function appendStyle() {
    if (document.getElementById(STYLE_ID)) return;
    var css = ''
      + '.arthub-terms-dialog{border:1px solid var(--border2,var(--ui-edge,#3a3a3a));border-radius:16px;padding:0;'
      + 'width:min(720px,calc(100vw - 32px));max-height:min(84vh,820px);margin:auto;background:var(--panel2,var(--ui-field,#1e1e1e));'
      + 'color:var(--text,var(--ui-ink,#efefef));box-shadow:0 26px 90px rgba(0,0,0,.6);overflow:hidden;}'
      + '.arthub-terms-dialog::backdrop{background:rgba(0,0,0,.74);backdrop-filter:blur(6px);}'
      + '.arthub-terms-dialog[open]{display:flex;flex-direction:column;}'
      + '.arthub-terms-head{padding:20px 24px 8px;flex:none;}'
      + '.arthub-terms-title{margin:0;font-size:18px;line-height:1.4;font-weight:600;color:var(--text,var(--ui-ink,#efefef));}'
      + '.arthub-terms-sub{margin:8px 0 0;font-size:12px;line-height:1.5;color:var(--text-dim,var(--ui-muted,#a9a9a9));}'
      + '.arthub-terms-body{padding:4px 24px 8px;overflow:auto;flex:1 1 auto;min-height:0;}'
      + '.arthub-terms-list{margin:0;padding:0;list-style:none;display:grid;gap:10px;}'
      + '.arthub-terms-list li{font-size:13px;line-height:1.75;color:var(--text,var(--ui-ink,#efefef));}'
      + '.arthub-terms-list b{color:var(--text,var(--ui-ink,#ffffff));font-weight:600;}'
      + '.arthub-terms-note{margin:14px 0 2px;padding:10px 12px;border:1px solid var(--border2,var(--ui-edge,#3a3a3a));'
      + 'border-radius:10px;font-size:12px;line-height:1.7;color:var(--text-dim,var(--ui-muted,#b3b3b3));'
      + 'background:color-mix(in srgb,var(--accent,var(--ui-accent,#c87b50)) 8%,transparent);}'
      + '.arthub-terms-hint{margin:6px 0 0;font-size:12px;line-height:1.6;color:var(--text-dim,var(--ui-muted,#b3b3b3));min-height:1em;}'
      + '.arthub-terms-actions{display:flex;gap:10px;justify-content:flex-end;padding:14px 24px 18px;flex:none;'
      + 'border-top:1px solid var(--border2,var(--ui-edge,#3a3a3a));}'
      + '.arthub-terms-btn{appearance:none;min-height:36px;padding:8px 18px;border-radius:9px;font-size:13px;line-height:1.2;'
      + 'cursor:pointer;white-space:nowrap;border:1px solid var(--border2,var(--ui-edge,#3a3a3a));'
      + 'background:var(--panel2,var(--ui-field,#242424));color:var(--text,var(--ui-ink,#efefef));}'
      + '.arthub-terms-btn:hover{border-color:var(--accent,var(--ui-accent,#c87b50));color:var(--accent,var(--ui-accent,#c87b50));}'
      + '.arthub-terms-btn.primary{background:var(--accent,var(--ui-accent,#c87b50));border-color:var(--accent,var(--ui-accent,#c87b50));'
      + 'color:var(--accent-ink,#181818);font-weight:600;}'
      + '.arthub-terms-btn.primary:hover{opacity:.92;color:var(--accent-ink,#181818);}'
      + '.arthub-terms-reopen{appearance:none;background:none;border:0;padding:0;margin:0;font:inherit;color:inherit;cursor:pointer;}'
      + '@media (max-width:520px){.arthub-terms-head{padding:16px 16px 6px}.arthub-terms-body{padding:2px 16px 6px}'
      + '.arthub-terms-list li{font-size:13px;line-height:1.65}.arthub-terms-actions{padding:12px 16px 14px;flex-direction:column-reverse}'
      + '.arthub-terms-btn{width:100%;min-height:40px}.arthub-terms-title{font-size:16px}}';
    var style = document.createElement('style');
    style.id = STYLE_ID;
    style.textContent = css;
    (document.head || document.documentElement).appendChild(style);
  }

  function readAccepted() {
    try {
      var raw = window.localStorage.getItem(STORAGE_KEY);
      if (!raw) return null;
      var parsed = JSON.parse(raw);
      if (!parsed || parsed.version !== TERMS_VERSION) return null;
      return parsed;
    } catch (e) { return null; }
  }

  function writeAccepted() {
    try {
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify({ version: TERMS_VERSION, acceptedAt: new Date().toISOString() }));
    } catch (e) { /* 隐私模式等场景下仅本次会话生效 */ }
  }

  function termsSections() {
    return [
      ['性质', '本软件为个人学习、研究用途的本地美术资源查看工具，并非游戏官方产品，与游戏开发商、发行商无任何关联。'],
      ['资源与版权', '本工具不内置资源，请自行导入你合法拥有或有权使用的资源。你在本工具中查看、导入的资源版权归原权利人所有，仅限个人学习研究使用，不得用于商业用途、二次分发或公开传播。'],
      ['禁止用途', '不得利用本软件破解、绕过付费或版权保护机制，不得用于制作、传播违法或侵权内容。'],
      ['离线与隐私', '本软件在本机离线运行，不上传你的本地文件；仅在由你主动触发的功能中访问网络。'],
      ['导出内容', '通过本软件导出、截图、录制的图像或视频仅限个人使用，请勿传播或用于商业用途。'],
      ['风险与责任', '软件按“现状”提供，不保证兼容性、稳定性或适用性。因使用或无法使用本软件造成的任何直接或间接损失，由使用者自行承担；作者与贡献者不承担赔偿责任。'],
      ['声明变更', '本声明可能随版本更新；更新后会再次提示。如不同意本声明，请退出并不再使用本软件。'],
    ];
  }

  function buildDialog() {
    var existing = document.getElementById(DIALOG_ID);
    if (existing) return existing;
    var dlg = document.createElement('dialog');
    dlg.id = DIALOG_ID;
    dlg.className = 'arthub-terms-dialog';
    dlg.setAttribute('role', 'dialog');
    dlg.setAttribute('aria-modal', 'true');
    dlg.setAttribute('aria-labelledby', 'arthubTermsTitle');
    dlg.setAttribute('aria-describedby', 'arthubTermsBody');

    var head = document.createElement('div');
    head.className = 'arthub-terms-head';
    var title = document.createElement('h2');
    title.id = 'arthubTermsTitle';
    title.className = 'arthub-terms-title';
    title.textContent = '使用前请阅读并同意';
    var sub = document.createElement('p');
    sub.className = 'arthub-terms-sub';
    sub.textContent = 'ArtHub · 使用声明 · 声明版本 ' + TERMS_VERSION;
    head.appendChild(title);
    head.appendChild(sub);

    var body = document.createElement('div');
    body.className = 'arthub-terms-body';
    body.id = 'arthubTermsBody';
    var list = document.createElement('ul');
    list.className = 'arthub-terms-list';
    termsSections().forEach(function (entry, index) {
      var li = document.createElement('li');
      var b = document.createElement('b');
      b.textContent = (index + 1) + '. ' + entry[0] + '：';
      li.appendChild(b);
      li.appendChild(document.createTextNode(entry[1]));
      list.appendChild(li);
    });
    body.appendChild(list);
    var note = document.createElement('p');
    note.className = 'arthub-terms-note';
    note.textContent = '点击「同意并继续」即表示你已阅读并同意以上声明。如不同意，请点击「退出」并停止使用本软件。';
    body.appendChild(note);
    var hint = document.createElement('p');
    hint.className = 'arthub-terms-hint';
    hint.setAttribute('role', 'status');
    homeHintEl = hint;
    body.appendChild(hint);

    var actions = document.createElement('div');
    actions.className = 'arthub-terms-actions';
    var exitBtn = document.createElement('button');
    exitBtn.type = 'button';
    exitBtn.className = 'arthub-terms-btn';
    exitBtn.id = 'arthubTermsExit';
    exitBtn.textContent = '退出';
    exitBtn.addEventListener('click', exitApp);
    var agreeBtn = document.createElement('button');
    agreeBtn.type = 'button';
    agreeBtn.className = 'arthub-terms-btn primary';
    agreeBtn.id = 'arthubTermsAgree';
    agreeBtn.textContent = '同意并继续';
    agreeBtn.setAttribute('autofocus', '');
    agreeBtn.addEventListener('click', function () {
      writeAccepted();
      closeDialog();
    });
    var closeBtn = document.createElement('button');
    closeBtn.type = 'button';
    closeBtn.className = 'arthub-terms-btn primary';
    closeBtn.id = 'arthubTermsClose';
    closeBtn.textContent = '关闭';
    closeBtn.addEventListener('click', closeDialog);
    actions.appendChild(exitBtn);
    actions.appendChild(agreeBtn);
    actions.appendChild(closeBtn);

    dlg.appendChild(head);
    dlg.appendChild(body);
    dlg.appendChild(actions);

    dlg.addEventListener('cancel', function (event) {
      // 首次启动必须明确选择：不允许 Esc 直接跳过
      if (!readonlyMode) {
        event.preventDefault();
        if (homeHintEl) homeHintEl.textContent = '请点击「同意并继续」或「退出」完成选择。';
      }
    });
    document.body.appendChild(dlg);
    return dlg;
  }

  function closeDialog() {
    stopAgreeCountdown();
    var dlg = document.getElementById(DIALOG_ID);
    if (dlg && dlg.open) {
      try { dlg.close(); } catch (e) { dlg.removeAttribute('open'); }
    }
    open = false;
    document.documentElement.classList.remove('arthub-terms-open');
    if (!readonlyMode) document.dispatchEvent(new Event('arthub:terms-accepted'));
  }

  function exitApp() {
    try {
      if (window.chrome && window.chrome.webview && typeof window.chrome.webview.postMessage === 'function') {
        window.chrome.webview.postMessage('{"cmd":"close"}');
        return;
      }
    } catch (e) { /* noop */ }
    try { window.close(); } catch (e) { /* noop */ }
    if (homeHintEl) homeHintEl.textContent = '请关闭当前页面以退出。';
  }

  function show(options) {
    var opts = options || {};
    readonlyMode = !!opts.readonly;
    appendStyle();
    var dlg = buildDialog();
    var exitBtn = dlg.querySelector('#arthubTermsExit');
    var agreeBtn = dlg.querySelector('#arthubTermsAgree');
    var closeBtn = dlg.querySelector('#arthubTermsClose');
    var note = dlg.querySelector('.arthub-terms-note');
    if (readonlyMode) {
      if (exitBtn) exitBtn.hidden = true;
      if (agreeBtn) agreeBtn.hidden = true;
      if (closeBtn) closeBtn.hidden = false;
      if (note) note.textContent = '本声明为使用前已知悉的风险与版权提示；如需帮助，请阅读项目说明。';
    } else {
      if (exitBtn) exitBtn.hidden = false;
      if (agreeBtn) agreeBtn.hidden = false;
      if (closeBtn) closeBtn.hidden = true;
      if (note) note.textContent = '点击「同意并继续」即表示你已阅读并同意以上声明。如不同意，请点击「退出」并停止使用本软件。';
    }
    if (homeHintEl) homeHintEl.textContent = '';
    if (readonlyMode) {
      stopAgreeCountdown();
      if (agreeBtn) {
        agreeBtn.disabled = false;
        agreeBtn.removeAttribute('aria-disabled');
        agreeBtn.textContent = '同意并继续';
      }
    } else {
      startAgreeCountdown(agreeBtn, homeHintEl);
    }
    open = true;
    document.documentElement.classList.add('arthub-terms-open');
    document.dispatchEvent(new Event('arthub:terms-show'));
    if (dlg && dlg.showModal && !dlg.open) {
      try { dlg.showModal(); } catch (e) { dlg.setAttribute('open', ''); }
    }
    var focusTarget = readonlyMode ? closeBtn : (agreeBtn && !agreeBtn.disabled ? agreeBtn : exitBtn);
    if (focusTarget && typeof focusTarget.focus === 'function') {
      try { focusTarget.focus(); } catch (e) { /* noop */ }
    }
  }

  function ensureReopenEntry() {
    var group = document.querySelector('.home-nav-group');
    if (group && !document.getElementById('arthubTermsReopen')) {
      var btn = document.createElement('button');
      btn.type = 'button';
      btn.id = 'arthubTermsReopen';
      btn.className = 'arthub-terms-reopen';
      btn.textContent = '免责声明';
      btn.title = '重新查看使用声明';
      btn.addEventListener('click', function () { show({ readonly: true }); });
      group.appendChild(btn);
    }
    var anchor = document.getElementById('replay-onboarding');
    if (anchor && anchor.parentElement && !document.getElementById('arthubTermsReopenSettings')) {
      var settingsBtn = document.createElement('button');
      settingsBtn.type = 'button';
      settingsBtn.id = 'arthubTermsReopenSettings';
      settingsBtn.className = anchor.className || 'settings-guide-btn';
      settingsBtn.textContent = '查看使用声明';
      settingsBtn.addEventListener('click', function (event) {
        event.preventDefault();
        show({ readonly: true });
      });
      anchor.parentElement.insertBefore(settingsBtn, anchor.nextSibling);
    }
  }

  function init() {
    if (open) return;
    // 内嵌查看器 / 工作区 iframe 由外层页面统一负责弹窗，避免重复
    try {
      var params = new URLSearchParams(location.search);
      if (params.get('embed') === '1') return;
      if (window.frameElement && window.frameElement.dataset && window.frameElement.dataset.workspace === 'viewer') return;
    } catch (e) { /* noop */ }
    appendStyle();
    ensureReopenEntry();
    if (!readAccepted()) show({ readonly: false });
  }

  try {
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init, { once: true });
    else init();
  } catch (e) {
    try { document.addEventListener('DOMContentLoaded', init, { once: true }); } catch (_) { /* noop */ }
  }

  window.ArtHubTerms = {
    version: TERMS_VERSION,
    accepted: function () { return !!readAccepted(); },
    show: function (options) { show(options || {}); },
    showTerms: function () { show({ readonly: true }); },
    reset: function () {
      try { window.localStorage.removeItem(STORAGE_KEY); } catch (e) { /* noop */ }
    },
  };
})();
