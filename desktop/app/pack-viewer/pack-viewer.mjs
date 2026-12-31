import { combineStageModels, interactionPaths } from '../engines/fated/pack-paths.mjs';
import { createHintModes } from '../common/interaction-hint-modes.mjs?v=20261227-align1';
import { importBundle, discoverModels } from '../local-mod/viewer/bundle.mjs?v=20261227-release1';
import { loadSpine, loadLive2D } from '../local-mod/viewer/runtimes.mjs?v=20261227-replay1';
import { loadCutsceneScene } from '../engines/cutscene-scene/compositor.mjs?v=20261211-cutscene6';
import {
  VOICE_CATEGORIES,
  VoicePlayer,
  AZUR_HIT_CUES,
  applyPackExactVoiceIndex,
  autoBindPackLocalGuides,
  autoDiscoverPackVoices,
  autoMatchPackVoices,
  batchImportVoicesForPack,
  buildSampleVoiceManifest,
  categoryLabel,
  deleteVoiceBinding,
  getPackVoiceConfig,
  getRememberedVoiceDirectory,
  getVoiceBinding,
  importVoicesForModel,
  listPackVoiceBindings,
  loadPackAutoVoiceIndex,
  loadCrossCoreInteractionModel,
  packFileUrl,
  pickCrossCoreArea,
  pickVoiceDirectory,
  readDirectoryFiles,
  rememberVoiceDirectory,
  resolveEndpointTemplate,
  resolveVoicesForModel,
  savePackVoiceConfig,
  saveVoiceBinding,
  scanVoiceDirectory,
  smartAutoBindVoices,
  voiceSubtitle,
} from '../common/voice-bridge.mjs?v=20261227-voice21';

const K = window.SpineKit;
const $ = (id) => document.getElementById(id);

// 多阶段手势互动识别用的骨骼候选：二进制 .skel 与文本 Spine JSON（含 .json.gz）都算，
// 排除 Live2D 与配置类 JSON，避免每个 Live2D 资源都白跑一次识别。
const FATED_SKELETON_RE = /\.(?:skel(?:\.bytes)?|json(?:\.gz)?)$/i;
const FATED_SKIP_RE = /(?:motion3|exp3|physics3|pose3|cdi3|model3|interaction|package_manifest|catalog|manifest|config|atlas)\.json(?:\.gz)?$/i;
const isFatedSkeleton = (file) => {
  const path = String(file || '');
  return FATED_SKELETON_RE.test(path) && !FATED_SKIP_RE.test(path);
};

const PAGE_SIZE = 36;
const OFFSCREEN_W = 640;
const OFFSCREEN_H = 480;
const THUMB_W = 480;
const THUMB_H = 300;

const state = {
  packId: '',
  items: [],
  filtered: [],
  page: 0,
  keyword: '',
  type: 'all',
  sort: 'default',
  current: null,       // 当前舞台模型 item
  eng: null,           // 当前舞台引擎
  bundle: null,        // 当前舞台 bundle
  loading: false,
  thumbAbort: false,
  thumbJob: false,
  packInfo: null,
  voiceBindings: new Map(), // modelId -> binding record
  packVoiceCfg: null,
  currentVoices: { clips: [], sources: [], endpointUrl: '', binding: null, error: '' },
  voiceFilter: '',
  voiceCategory: 'all',
  catalogEdit: false,
  editSelected: new Set(),
  packList: [],
  catalogLayout: { order: [], hidden: [], moved: [] },
};

let draggingCatalogId = '';
let historyUI;

let ui = null;
let voicePlayer = null;
let voiceDialogTarget = null;
let voiceSyncToken = 0;

const isMobileTouch = () => {
  try {
    if (window.ArthubMobile?.isMobile) return true;
    return /Android|iPhone|iPad|iPod|Mobile/i.test(navigator.userAgent || '');
  } catch {
    return false;
  }
};

/* ---------- 通用工具 ---------- */

function setStatus(text) {
  const el = $('status');
  if (el) el.textContent = text || '';
}

function showEl(id, show) {
  const el = $(id);
  if (el) el.hidden = !show;
}

// Share a cache key across search, sort and pagination. A fresh scan invalidates it.
let catalogRevision = Date.now();
function thumbSrc(url) {
  // 本机资源包使用 blob: 缩略图，不能再拼 ?t= 缓存参数
  if (!url) return url;
  if (/^(blob:|data:)/i.test(url)) return url;
  return url + (url.includes('?') ? '&' : '?') + 't=' + catalogRevision;
}

function esc(s) {
  return String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  }[c]));
}

function qsParam(name) {
  try {
    return new URLSearchParams(window.location.search).get(name) || '';
  } catch {
    return '';
  }
}

async function getJSON(url) {
  const res = await fetch(url, { cache: 'no-store' });
  if (!res.ok) throw new Error(`${url} -> HTTP ${res.status}`);
  return res.json();
}

function openDialog(dlg) {
  if (!dlg) return;
  if (typeof dlg.showModal === 'function') {
    if (!dlg.open) dlg.showModal();
  } else {
    dlg.setAttribute('open', '');
  }
}

function closeDialog(dlg) {
  if (!dlg) return;
  if (typeof dlg.close === 'function') {
    if (dlg.open) dlg.close();
  } else {
    dlg.removeAttribute('open');
  }
}

function itemVoiceCount(item) {
  if (!item) return 0;
  const binding = state.voiceBindings.get(item.id);
  const localCount = binding && Array.isArray(binding.clips) ? binding.clips.length : 0;
  const packCount = Array.isArray(item.voices) ? item.voices.length : Number(item.voiceCount || 0);
  if (localCount || packCount) return localCount + packCount;
  if (binding?.endpointUrl || (catalogItemPackId(item) === state.packId && state.packVoiceCfg?.endpointTemplate)) return -1; // 接口已配置
  return 0;
}

/* ---------- 语音播放器与面板渲染 ---------- */

function ensureVoicePlayer() {
  if (voicePlayer) return voicePlayer;
  voicePlayer = new VoicePlayer({
    onHint: (msg) => flashTouchHint(msg),
    onSubtitle: text => K.setStageSubtitle?.(text),
    onError: (msg) => {
      setStatus(msg);
      flashTouchHint(msg);
    },
    onStateChange: () => {
      syncVoiceControlsUI();
      renderVoiceClipList();
    },
  });
  return voicePlayer;
}

function syncVoiceControlsUI() {
  const vp = ensureVoicePlayer();
  const snap = vp.snapshot();
  const btnTab = $('btnVoiceTab');
  if (btnTab) {
    btnTab.classList.toggle('on', snap.enabled && snap.clipCount > 0);
    btnTab.classList.toggle('is-playing', !!snap.activeClipId);
    btnTab.title = snap.clipCount > 0 ? `角色语音（${snap.clipCount} 条）` : '角色语音（未连接）';
  }
  const chkEn = $('chkVoiceEnabled');
  if (chkEn) chkEn.checked = snap.enabled;
  const chkTap = $('chkTapVoice');
  if (chkTap) chkTap.checked = snap.tapToSpeak;
  const vol = $('voiceVolume');
  if (vol) vol.value = String(Math.round(snap.volume * 100));
  const volVal = $('voiceVolumeVal');
  if (volVal) volVal.textContent = `${Math.round(snap.volume * 100)}%`;
  const stopBtn = $('btnVoiceStop');
  if (stopBtn) stopBtn.disabled = !snap.activeClipId;
  const level = $('voiceLevelLabel');
  if (level) level.textContent = !snap.enabled ? '角色已静音' :
    document.querySelector('[data-sound-header] .site-sound-pct')?.textContent || '';
}

function renderVoiceCategoryChips() {
  const wrap = $('voiceCatChips');
  if (!wrap) return;
  const clips = state.currentVoices.clips || [];
  const counts = new Map();
  for (const c of clips) counts.set(c.category, (counts.get(c.category) || 0) + 1);
  const visibleCats = VOICE_CATEGORIES.filter((cat) => cat.id === 'all' || (counts.get(cat.id) || 0) > 0);
  wrap.hidden = visibleCats.length <= 2;
  if (wrap.hidden || !visibleCats.some((c) => c.id === state.voiceCategory)) state.voiceCategory = 'all';
  wrap.innerHTML = visibleCats.map((cat) => {
    const count = cat.id === 'all' ? clips.length : (counts.get(cat.id) || 0);
    const active = state.voiceCategory === cat.id ? ' on' : '';
    return `<button type="button" class="pv-voice-cat${active}" data-vcat="${esc(cat.id)}">${esc(cat.label)}<span>${count}</span></button>`;
  }).join('');
}

function renderVoiceClipList() {
  const listEl = $('voiceClipList');
  if (!listEl) return;
  const clips = state.currentVoices.clips || [];
  const kw = state.voiceFilter.trim().toLowerCase();
  const activeId = voicePlayer ? voicePlayer.activeClipId : '';

  const cues = new Map();
  for (const action of crossCoreHit?.model?.actions || []) {
    if (!action.sName || !Array.isArray(action.audioId)) continue;
    const label = action.sName === 'in' ? '入场' : friendlyActionLabel(action.sName);
    action.audioId.forEach((id,i) => {
      const key = String(id);
      if (!cues.has(key)) cues.set(key, label + (action.audioId.length > 1 ? ' · ' + (i+1) : ''));
    });
  }
  const shown = clips.map((c, i) => {
    const rawName = String(c.name || c.title || '').replace(/\.[a-z0-9]{2,5}$/i,'');
    const number = rawName.match(/^\d{5,}$/)?.[0] || String(c.trigger || '').match(/^\d{5,}$/)?.[0];
    const alias = cues.get(number) || '';
    const title = String(c.title || c.name || '');
    const numeric = /^\d{5,}(?:\.[a-z0-9]+)?$/i.test(title.trim());
    const line = voiceSubtitle(c);
    const label = numeric ? alias || '语音 ' + String(i+1).padStart(2,'0') : title || alias || '语音 ' + (i+1);
    const detail = line ? (line === label ? '' : line) : ['无字幕',number].filter(Boolean).join(' · ');
    return {c,label,detail,alias};
  }).filter(({c,label,detail,alias}) => {
    if (state.voiceCategory !== 'all' && c.category !== state.voiceCategory) return false;
    if (!kw) return true;
    return [label,detail,alias,categoryLabel(c.category),c.title,c.name,c.trigger,c.text,c.subtitle,c.line].join(' ').toLowerCase().includes(kw);
  });

  if (!clips.length) {
    listEl.innerHTML = '<div class="pv-voice-empty">当前模型暂无可播放的语音</div>';
    return;
  }
  if (!shown.length) {
    listEl.innerHTML = '<div class="pv-voice-empty">没有匹配的语音</div>';
    return;
  }

  listEl.innerHTML = shown.map(({c,label,detail}) => {
    const playing = c.id === activeId;
    return `<button type="button" class="pv-voice-row${playing ? ' is-playing' : ''}" data-clip-id="${esc(c.id)}" title="${esc(c.name || c.title)}">
      <span class="pv-voice-row-icon" aria-hidden="true">${playing ? '■' : '▶'}</span>
      <span class="pv-voice-copy"><span class="pv-voice-row-title">${esc(label)}</span>${detail ? '<span class="pv-voice-detail">'+esc(detail)+'</span>' : ''}</span>
      <span class="pv-voice-row-tag">${esc(categoryLabel(c.category))}</span>
    </button>`;
  }).join('');
}

function renderVoicePanel() {
  syncVoiceControlsUI();
  const empty = !state.currentVoices.clips.length;
  const box = $('voiceClipList')?.closest('.pv-voice-box');
  box?.classList.toggle('has-no-clips', empty);
  const audio = box?.querySelector('[data-sound-header]');
  const settings = box?.querySelector('details.voice-settings');
  if (settings && audio) {
    if (empty && settings.contains(audio)) settings.before(audio);
    if (!empty && !settings.contains(audio)) settings.querySelector('summary').after(audio);
  }
  const summaryEl = $('voiceSourceSummary');
  if (summaryEl) {
    const { clips, sources, endpointUrl, error } = state.currentVoices;
    if (error) {
      summaryEl.textContent = error;
      summaryEl.classList.add('is-error');
    } else if (clips.length) {
      summaryEl.classList.remove('is-error');
      const srcLabel = sources.length ? sources.join(' + ') : '已连接';
      summaryEl.textContent = `已连接 ${clips.length} 条语音 · 来源：${srcLabel}`;
    } else if (endpointUrl) {
      summaryEl.classList.remove('is-error');
      summaryEl.textContent = `已绑定接口（暂无返回台词）：${endpointUrl}`;
    } else {
      summaryEl.classList.remove('is-error');
      summaryEl.textContent = state.current ? `未连接语音 · 资源 ID：${state.current.id}` : '请先打开一个模型';
    }
  }
  const folderBtn = $('btnVoiceImportFolder');
  if (folderBtn) folderBtn.hidden = isMobileTouch();
  renderVoiceCategoryChips();
  renderVoiceClipList();
}

async function syncCurrentModelVoices() {
  const item = state.current;
  const vp = ensureVoicePlayer();
  const token = ++voiceSyncToken;
  if (!item || !state.packId) {
    state.currentVoices = { clips: [], sources: [], endpointUrl: '', binding: null, error: '' };
    vp.setClips([]);
    renderVoicePanel();
    return;
  }
  // 切角色瞬间先清空旧列表与播放器：避免异步解析期间点击立绘播到上一个角色的语音。
  state.currentVoices = { clips: [], sources: [], endpointUrl: '', binding: null, error: '' };
  vp.setClips([]);
  renderVoicePanel();
  const resolved = await resolveVoicesForModel(catalogItemPackId(item), sourceItem(item), {
    includeCutscene: !!state.eng?.isCutsceneScene,
    includeSfx: !!state.eng?.isCutsceneScene,
  });
  if (token !== voiceSyncToken || state.current?.id !== item.id) return;
  state.currentVoices = resolved;
  vp.setClips(resolved.clips || []);
  renderVoicePanel();
  syncHitAreaVisibility();
}

async function refreshVoiceMetadata() {
  if (!state.packId) return;
  const map = new Map();
  for (const id of new Set(state.items.map(catalogItemPackId))) {
    const bindings = await listPackVoiceBindings(id);
    for (const item of state.items) {
      if (catalogItemPackId(item) === id && bindings.has(catalogItemModelId(item)))
        map.set(item.id, bindings.get(catalogItemModelId(item)));
    }
  }
  state.voiceBindings = map;
  state.packVoiceCfg = await getPackVoiceConfig(state.packId);
}

async function autoConfigurePackVoices({notify=true}={}) {
  for (const [packId,items] of state.catalogs || []) {
    const info = state.allPacks.find(p=>p.id === packId);
    if (info && items.length) await configureSource(packId,items.map(sourceItem),info,notify);
  }
}
async function configureSource(packId,items,info,notify) {
  let indexName = '';
  let exactResult = null;
  const noPackVoices = items.length === 1 && items[0].packVoiceCount === 0;
  try {
    const index = await loadPackAutoVoiceIndex(packId, {
      probe: !noPackVoices, scannedAt: info.scannedAt, root: items.length === 1 ? items[0].packRoot : ''
    });
    if (index && index.name) indexName = index.name;
    // 精确清单（voices.json / audio-map.json / scene.json 音频映射 / arthub-voices.json）
    // 优先落库：覆盖到的模型直接绑定清单音频，未覆盖的模型清掉旧模糊绑定，杜绝串音。
    if (indexName) exactResult = await applyPackExactVoiceIndex(packId, items);
  } catch { /* 包内没有索引用精确清单时继续走目录匹配 */ }

  let result = null;
  // 1) 桌面端零点击：挂载资源库目录拿到文件清单，挑出音频自动绑定。
  //    已经加载了包内索引时不再重复列目录（索引才是大资源库的完整来源）。
  // 各格式专用索引（catalog / resourceVoiceSets / role index）。
  // 场景互动包的通用索引键是骨骼目录全名，需要按前缀再对一次，所以也要跑。
  const needsGuided = !noPackVoices && (!indexName || /crosscore/i.test(indexName));
  if (needsGuided) {
    // 拿挂载清单：互动语音包需要靠它把索引里的 .wav 换成实际存在的文件
    try {
      result = await autoDiscoverPackVoices(packId, items, info);
    } catch { result = null; }
  }
  if (needsGuided) {
    try {
      const guided = await autoBindPackLocalGuides(packId, items, { files: (result && result.files) || [] });
      if (guided && guided.matched) {
        result = {
          matched: guided.matched,
          clips: guided.clips,
          audio: guided.clips,
          reason: '',
          folder: '',
          strategies: guided.strategies,
          files: (result && result.files) || [],
          truncated: Boolean(result && result.truncated),
        };
      }
    } catch { /* 单库适配失败不影响其它路径 */ }
  }
  if (!indexName) {
    // 退回「记住的语音目录」（浏览器 / 手机端，或包外单独放音频的情况）
    if (!result || !result.matched) {
      try {
        const fallback = await autoMatchPackVoices(packId, items);
        if (fallback && (fallback.matched || !result || !result.audio)) result = fallback;
      } catch { /* 没有授权目录时静默跳过 */ }
    }
  }

  await refreshVoiceMetadata();
  // 统计以真实绑定为准，避免多策略重复计数导致提示数字虚高
  let boundModels = 0;
  let boundClips = 0;
  for (const [, record] of state.voiceBindings) {
    const list = (record && Array.isArray(record.clips) ? record.clips : []).filter((c) => c && c.source === 'pack');
    if (list.length) { boundModels += 1; boundClips += list.length; }
  }
  const matched = boundModels || (result ? result.matched : 0);
  if (indexName || matched) {
    renderGrid();
    if (state.current && catalogItemPackId(state.current) === packId) await syncCurrentModelVoices();
    if (notify) {
      const parts = [];
      if (indexName) parts.push(`已加载包内语音索引 ${indexName}（精确匹配）`);
      if (exactResult && exactResult.clips) parts.push(`精确绑定 ${exactResult.clips} 条语音`);
      if (matched) parts.push(`已自动匹配 ${matched} 个角色（语音条数见卡片上的 ♪）`);
      if (result && result.truncated) parts.push('有单个目录超过 2500 个文件，那部分没列全；建议把语音分子目录或放一份语音索引');
      if (parts.length) flashTouchHint(parts.join(' · '));
    }
  }
  return result;
}

/* ---------- 单资源语音导入与接口配置弹窗 ---------- */

async function openVoiceDialog(item) {
  if (!item) return;
  voiceDialogTarget = item;
  const dlg = $('voiceDialog');
  if (!dlg) return;

  const binding = await getVoiceBinding(state.packId, item.id);
  const packCfg = await getPackVoiceConfig(state.packId);
  const defaultApi = `/__packs/${encodeURIComponent(state.packId)}/voices/${encodeURIComponent(item.id)}`;
  const tplResolved = packCfg?.endpointTemplate ? resolveEndpointTemplate(packCfg.endpointTemplate, item, state.packId) : '';

  if ($('voiceDlgTitle')) $('voiceDlgTitle').textContent = `角色语音 · ${item.name || item.id}`;
  if ($('voiceDlgApiPath')) $('voiceDlgApiPath').value = binding?.endpointUrl || tplResolved || defaultApi;
  if ($('voiceEndpointInput')) $('voiceEndpointInput').value = binding?.endpointUrl || '';
  if ($('voiceSetIdInput')) $('voiceSetIdInput').value = binding?.voiceSetId || '';
  if ($('voiceBaseUrlInput')) $('voiceBaseUrlInput').value = binding?.baseUrl || '';

  // 这里必须走真实解析：语音可能来自包内索引 / 记住的语音目录 / 接口，
  // 只看 binding 会误报「未绑定」，用户就以为连不上语音了。
  const resolved = await resolveVoicesForModel(state.packId, item).catch(() => null);
  const resolvedClips = (resolved && Array.isArray(resolved.clips)) ? resolved.clips : [];
  const localCount = resolvedClips.filter((c) => c && c.source === 'local').length;
  const builtInCount = Math.max(0, resolvedClips.length - localCount);
  const totalCount = resolvedClips.length;
  const sources = (resolved && resolved.sources) || [];
  const hasApi = Boolean(binding?.endpointUrl || tplResolved);
  const badgeEl = $('voiceDlgBadge');
  if (badgeEl) {
    badgeEl.classList.remove('is-bound', 'is-api');
    if (totalCount > 0) {
      badgeEl.textContent = `已连接 ${totalCount} 条`;
      badgeEl.classList.add('is-bound');
    } else if (hasApi) {
      badgeEl.textContent = '已连接口';
      badgeEl.classList.add('is-api');
    } else {
      badgeEl.textContent = '未绑定';
    }
  }
  const clearBtn = $('btnClearModelVoice');
  if (clearBtn) clearBtn.disabled = !binding;
  const adv = $('voiceDlgAdvanced');
  if (adv) adv.open = false;

  if ($('voiceDlgStatus')) {
    if (totalCount > 0) {
      const from = sources.length ? sources.join(' · ') : '未知来源';
      $('voiceDlgStatus').textContent = `当前已就绪 ${totalCount} 条语音（来源：${from}；本地导入 ${localCount} 条 · 资源包/索引 ${builtInCount} 条）`;
    } else if (hasApi) {
      $('voiceDlgStatus').textContent = `已配置自定义语音接口，展开下方「高级」可查看或修改`;
    } else {
      $('voiceDlgStatus').textContent = `暂未绑定语音：直接拖入或选择音频/ZIP/文件夹即可自动识别绑定`;
    }
  }
  const folderBtn = $('btnDlgPickVoiceFolder');
  if (folderBtn) folderBtn.hidden = isMobileTouch();

  openDialog(dlg);
}

async function openBatchVoiceDialog() {
  const dlg = $('batchVoiceDialog');
  if (!dlg) return;
  const packCfg = await getPackVoiceConfig(state.packId);
  if ($('batchVoiceTemplateInput')) $('batchVoiceTemplateInput').value = packCfg?.endpointTemplate || '';
  if ($('batchVoiceIndexBaseInput')) $('batchVoiceIndexBaseInput').value = packCfg?.indexBaseUrl || '';
  if ($('batchVoiceStatus')) {
    const boundCount = state.items.filter((it) => itemVoiceCount(it) !== 0).length;
    const idxTip = packCfg?.indexFileName ? ` · 已加载索引：${packCfg.indexFileName}` : '';
    const dirHandle = await getRememberedVoiceDirectory(state.packId).catch(() => null);
    const dirTip = dirHandle ? ` · 已记住语音文件夹：${dirHandle.name}` : '';
    $('batchVoiceStatus').textContent = `当前资源库共 ${state.items.length} 个模型，已连接语音 ${boundCount} 个${idxTip}${dirTip}`;
  }
  const folderBtn = $('btnBatchPickFolder');
  if (folderBtn) folderBtn.hidden = isMobileTouch();
  openDialog(dlg);
}

function downloadJsonFile(filename, data) {
  const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/* ---------- 按需单模型流式加载 ---------- */

async function fetchModelBundle(item, onProgress) {
  const rawFiles = Array.isArray(item.files) ? item.files : [];
  if (!rawFiles.length) throw new Error('模型没有文件清单');
  // 音频由 voice-bridge 按需流式播放，不占模型内存包和移动端 WebView 并发通道
  const files = rawFiles.filter((rel) => !/\.(?:mp3|ogg|wav|m4a|aac|flac|opus)$/i.test(String(rel || '')));
  if (!files.length) throw new Error('模型没有可加载的骨架或贴图文件');
  const base = `/__packs/${encodeURIComponent(item.__packId || state.packId)}/files/`;
  let done = 0;
  // 单个资源兜底超时，避免请求卡住导致 state.loading 一直为 true、整个网格点不动
  const abort = new AbortController();
  const timer = setTimeout(() => abort.abort(new Error('读取超时（120 秒），请检查资源大小或重新添加资源库')), 120000);
  const built = new Array(files.length);
  const concurrency = Math.min(8, files.length);
  let cursor = 0;
  async function worker() {
    while (cursor < files.length) {
      const idx = cursor++;
      const rel = files[idx];
      const url = base + rel.split('/').map(encodeURIComponent).join('/');
      const res = await fetch(url, { cache: 'force-cache', signal: abort.signal });
      if (!res.ok) throw new Error(`拉取文件失败：${rel}`);
      const blob = await res.blob();
      done += 1;
      if (onProgress) onProgress(done, files.length);
      const name = rel.split('/').pop() || rel;
      built[idx] = new File([blob], name, { type: blob.type || 'application/octet-stream' });
    }
  }
  try {
    await Promise.all(Array.from({ length: concurrency }, () => worker()));
  } catch (error) {
    clearTimeout(timer);
    if (abort.signal.aborted) throw abort.signal.reason || error;
    throw error;
  }
  clearTimeout(timer);
  // 保证 File 携带原始 relativePath 信息
  built.forEach((f, i) => {
    try {
      Object.defineProperty(f, 'relativePath', { value: files[i], configurable: true });
    } catch { /* 忽略不可定义环境 */ }
  });
  clearTimeout(timer);
  const bundle = await importBundle(built);
  const discovered = await discoverModels(bundle);
  const model = discovered && discovered.models && discovered.models[0];
  if (!model) {
    try { bundle.dispose && bundle.dispose(); } catch { /* noop */ }
    const hint = discovered && discovered.issues && discovered.issues.length
      ? `（${discovered.issues.slice(0, 2).join('；')}）`
      : '';
    throw new Error('未能从打包文件中识别模型' + hint);
  }
  return { bundle, model, discovered };
}

/* ---------- 资源释放 ---------- */

let openingTimer = null;
let openingSerial = 0;

function cancelOpeningMotion() {
  openingSerial += 1;
  if (openingTimer) {
    clearInterval(openingTimer);
    openingTimer = null;
  }
}

function tryPlayOpeningMotion(eng) {
  cancelOpeningMotion();
  if (!eng || !K.autoOpeningEnabled?.() || typeof eng.play !== 'function') return;
  const anims = Array.isArray(eng.animations) ? eng.animations : [];
  if (anims.length < 2) return;
  const openingName = K.pickOpeningAnimation?.(anims);
  if (!openingName) return;
  const idleAnim = anims.find((a) => /^(idle|normal|loop|default)$/i.test(a.name))
    || anims.find((a) => /^idle/i.test(a.name))
    || anims.find((a) => a.name !== openingName);
  const idleName = idleAnim?.name || '';
  if (!idleName || openingName === idleName) return;
  const mySerial = ++openingSerial;
  const startedAt = performance.now();
  let expectedMs = 0;
  try {
    const p = eng.play(openingName, false);
    Promise.resolve(p).then(() => {
      if (mySerial !== openingSerial || state.eng !== eng) return;
      const pb = eng.playback?.();
      const dur = Number(pb?.duration || anims.find((a) => a.name === openingName)?.duration || 0);
      expectedMs = dur > 0.15 ? Math.min(20000, dur * 1000 + 180) : 4500;
      openingTimer = setInterval(() => {
        if (mySerial !== openingSerial || state.eng !== eng) {
          cancelOpeningMotion();
          return;
        }
        if (exporting) return;
        const cur = eng.playback?.();
        const elapsed = performance.now() - startedAt;
        const done = (cur && cur.name === openingName && cur.duration > 0.05 && cur.time >= cur.duration - 0.04)
          || elapsed >= expectedMs;
        if (done) {
          cancelOpeningMotion();
          try {
            const ret = eng.play(idleName, true);
            Promise.resolve(ret).then(() => ui?.refreshAnimations?.()).catch(() => {});
          } catch { /* noop */ }
        }
      }, 120);
    }).catch(() => {});
  } catch { /* noop */ }
}

function disposeStage() {
  cancelOpeningMotion();
  voiceSyncToken += 1;
  stopHitOverlay();
  tapActions = [];
  spineTapIdx = 0;
  markInteractionAction = null;
  crossCoreHit = null;
  crossCoreActiveRole = 1;
  live2dDots = [];
  syncCrossCoreRoleSelector();
  setInteractFeedback('轻点画面中的互动点，或选择下方动作', '');
  try { K.setStageSubtitle?.(''); } catch { /* noop */ }
  if (voicePlayer) {
    try { voicePlayer.stop(); voicePlayer.setClips([]); } catch { /* noop */ }
  }
  // 同步清空「右侧声音列表」数据源，防止换角色后仍显示/播放上一个角色的语音
  state.currentVoices = { clips: [], sources: [], endpointUrl: '', binding: null, error: '' };
  if (state.eng) {
    try { state.eng.dispose(); } catch { /* noop */ }
    state.eng = null;
  }
  if (state.bundle) {
    try { state.bundle.dispose(); } catch { /* noop */ }
    state.bundle = null;
  }
  state.current = null;
}

/* ---------- 打开模型到舞台 ---------- */

const stage = $('stage');
let canvas = $('canvas');
let exporting = false;
const view = { zoom: 1, x: 0, y: 0, playing: true, speed: 1 };
let rafStarted = false;
let lastFrameTime = performance.now();

// 切换资源时的加载预览：用下一张缩略图/深色占位盖住旧画布，
// 避免「旧引擎销毁 → 新引擎贴图未就绪」期间露出棋盘格底纹的闪屏。
let loadingPreview = null;
let loadPreviewSeq = 0;
function ensureLoadingPreview() {
  if (!loadingPreview && typeof K.createLoadingPreview === 'function') {
    try { loadingPreview = K.createLoadingPreview(stage); } catch (e) { loadingPreview = null; }
  }
  return loadingPreview;
}
function reportLoadProgress(seq, text) {
  if (seq === loadPreviewSeq && state.loading) $('modelLoadStep').textContent = text;
  setStatus(text);
  try { loadingPreview?.progress?.(seq, text); } catch (e) { /* noop */ }
}

function openPanel(value, tab = null) {
  const fp = $('floatPanel');
  if (!fp) return;
  // The shared viewer also changes tabs (parts picking, pose and voice tools).
  // Keep the active page and all toolbar toggles on the same source of truth.
  if (tab) ui?.showTab(tab);
  if (value && fp.dataset.tab === 'voice') renderVoicePanel();
  fp.classList.toggle('open', !!value);
  for (const [id, name] of [['btnAnimTab', 'anim'], ['btnInteractTab', 'interact'], ['btnVoiceTab', 'voice']]) {
    $(id)?.setAttribute('aria-expanded', String(!!value && fp.dataset.tab === name));
  }
  K.refreshStageUI?.();
}

function togglePanelTab(tab) {
  const fp = $('floatPanel');
  if (fp.classList.contains('open')) {
    const same = fp.dataset.tab === tab;
    $('panel-close').click(); // also releases part picking / pose editing
    if (same) return;
  }
  openPanel(true, tab);
}

let zoomHudTimer = 0;
function syncZoomReadout(pulse = false) {
  const pct = Math.round(view.zoom * 100) + '%';
  if ($('zPct')) $('zPct').textContent = pct;
  if ($('hudZoomPct')) $('hudZoomPct').textContent = pct;
  const hud = $('stageZoomHud');
  if (hud) {
    hud.hidden = !state.eng;
    if (pulse) {
      hud.classList.add('is-active');
      clearTimeout(zoomHudTimer);
      zoomHudTimer = window.setTimeout(() => hud.classList.remove('is-active'), 1600);
    }
  }
}

function resetView() {
  view.x = 0;
  view.y = 0;
  zoom(1);
}

function zoom(next) {
  view.zoom = K.stageZoom.clamp(next);
  syncZoomReadout(true);
}

function zoomAt(factor, x, y) {
  const old = view.zoom;
  const next = K.stageZoom.clamp(old * factor);
  if (next === old) return;
  const rect = canvas.getBoundingClientRect();
  const cx = rect.left + (rect.width - (K.offlineToolInset || 0)) / 2;
  const cy = rect.top + rect.height / 2;
  const ax = Number.isFinite(x) ? x : cx;
  const ay = Number.isFinite(y) ? y : cy;
  const wx = (ax - cx - view.x) / old;
  const wy = (ay - cy - view.y) / old;
  view.x = ax - cx - wx * next;
  view.y = ay - cy - wy * next;
  view.zoom = next;
  syncZoomReadout(true);
}

let touchHintTimer = 0;
function flashTouchHint(text) {
  const el = $('touch-hint');
  if (!el) return;
  el.textContent = text || '';
  el.classList.add('show');
  clearTimeout(touchHintTimer);
  touchHintTimer = window.setTimeout(() => el.classList.remove('show'), 1800);
}

let spineTapIdx = 0;
let tapActions = [];
let markInteractionAction = null;
function nextTapAction() {
  if (!tapActions.length) return null;
  const next = tapActions[spineTapIdx];
  spineTapIdx = (spineTapIdx + 1) % tapActions.length;
  return next;
}
let crossCoreHit = null;
let crossCoreActiveRole = 1;
let hintModes = null;
let interactionSuspended = false;
function suspendInteraction(paused) {
  interactionSuspended = paused;
  syncHitAreaVisibility();
  if (paused) {
    voicePlayer?.stop();
    $('panel-close')?.click();
    flashTouchHint('已退出互动，点「互动」可恢复');
  }
}

function friendlyActionLabel(raw) {
  const n = String(raw || '').trim();
  if (!n) return '互动点位';
  if (/^touch_?head$/i.test(n)) return '触摸头部';
  if (/^touch_?body$/i.test(n)) return '触摸身体';
  if (/^touch_?special$/i.test(n)) return '特殊互动';
  if (/^touch_?drag(\d+)$/i.test(n)) return '拖拽互动 ' + RegExp.$1;
  if (/^touch_?idle(\d+)$/i.test(n)) return '待机互动 ' + RegExp.$1;
  if (/^click(\d+)(?:_(.+))?$/i.test(n)) return '点击互动 ' + RegExp.$1 + (RegExp.$2 ? '·' + RegExp.$2 : '');
  if (/^ring$/i.test(n)) return '誓约互动';
  if (/^wedding$/i.test(n)) return '誓约演出';
  if (/^login$/i.test(n)) return '登录演出';
  if (/^home$/i.test(n)) return '归来互动';
  if (/^mail$/i.test(n)) return '邮件互动';
  if (/^mission_?complete$/i.test(n)) return '任务完成';
  if (/^mission$/i.test(n)) return '任务互动';
  if (/^complete$/i.test(n)) return '完成互动';
  if (/^main_?(\d+)$/i.test(n)) return '主界面台词 ' + RegExp.$1;
  if (/^change_?in$/i.test(n)) return '入场演出';
  if (/^change_?out$/i.test(n)) return '退场演出';
  if (/^effect$/i.test(n)) return '特效演出';
  if (/^idle(\d+)_(\d+)$/i.test(n)) return '待机 ' + RegExp.$1 + '·' + RegExp.$2;
  if (/^idle(\d*)$/i.test(n)) return RegExp.$1 ? ('待机 ' + RegExp.$1) : '待机';
  if (/^guochang$/i.test(n)) return '过场演出';
  if (/^in$/i.test(n)) return '入场';
  if (/^hitarea_?head$/i.test(n)) return '头部';
  if (/^hitarea_?breast([lr])?$/i.test(n)) return '胸部' + (RegExp.$1 ? (RegExp.$1.toUpperCase() === 'L' ? '·左' : '·右') : '');
  if (/^hitarea_?belly$/i.test(n)) return '腹部';
  if (/^hitarea_?skirt$/i.test(n)) return '裙摆';
  if (/^hitarea_?hand([lr])?$/i.test(n)) return '手部' + (RegExp.$1 ? (RegExp.$1.toUpperCase() === 'L' ? '·左' : '·右') : '');
  if (/^hitarea_?leg([lr]?\d*)$/i.test(n)) return '腿部' + (RegExp.$1 ? ' ' + RegExp.$1.toUpperCase() : '');
  if (/^hitarea_?pants([lr]?\d*)$/i.test(n)) return '下装' + (RegExp.$1 ? ' ' + RegExp.$1.toUpperCase() : '');
  if (/^hitarea_?wound(\d*)$/i.test(n)) return '战损互动' + (RegExp.$1 ? ' ' + RegExp.$1 : '');
  if (/^hitarea_?enemy$/i.test(n)) return '特殊互动';
  if (/^hitarea_?kit$/i.test(n)) return '道具互动';
  if (/^hitarea_(.+)$/i.test(n)) return RegExp.$1;
  return n;
}

function setInteractFeedback(msg, subtitle = '') {
  const fb = $('interFeedback');
  if (fb && msg) fb.textContent = msg;
  const sub = $('interSubtitle');
  if (sub && subtitle !== undefined) sub.textContent = subtitle;
}

function readSitePref(key, fallback) {
  try {
    const p = JSON.parse(localStorage.getItem('arthub.sitePrefs') || '{}');
    return p && p[key] !== undefined ? p[key] : fallback;
  } catch { return fallback; }
}

function initHintModes() {
  if (hintModes) return hintModes;
  const target = $('btnShowHintLegacy');
  if (!target) return null;
  hintModes = createHintModes({
    target,
    onChange(mode) {
      const chk = $('chkShowHitAreas');
      if (chk) chk.checked = mode !== 'off';
      syncHitAreaVisibility();
    },
  });
  const prefMode = readSitePref('defaultHintMode', 'dots');
  if (['dots', 'full', 'off'].includes(prefMode) && typeof hintModes.setMode === 'function') {
    try { hintModes.setMode(prefMode); } catch {}
  }
  window.addEventListener('arthub:immersive-change', () => syncHitAreaVisibility());
  window.addEventListener('storage', (ev) => {
    if (ev.key && ev.key !== 'arthub.sitePrefs') return;
    const nextMode = readSitePref('defaultHintMode', 'dots');
    if (['dots', 'full', 'off'].includes(nextMode) && typeof hintModes.setMode === 'function') {
      try { hintModes.setMode(nextMode); } catch {}
    }
    syncHitAreaVisibility();
  });
  return hintModes;
}

async function handleStageTap(clientX, clientY) {
  if (!state.eng || exporting || interactionSuspended || !$('interaction-empty').hidden) return;
  const engine = state.eng;
  const allowInteract = !$('chkTapInteract') || $('chkTapInteract').checked;
  let triggeredAnim = '';
  if (allowInteract && state.eng.type === 'live2d' && typeof state.eng.tap === 'function') {
    cancelOpeningMotion();
    let res = null;
    try {
      res = await engine.tap(clientX, clientY);
      if (engine !== state.eng) return;
      if (res) {
        if (res.motion) markInteractionAction?.(res.motion);
        view.playing = true;
        triggeredAnim = res.motion || res.label || '';
        const txt = `${res.label} · ${friendlyActionLabel(res.motion)}`;
        flashTouchHint(txt);
        setInteractFeedback(`已触发：${txt}`);
      }
    } catch {}
    if (voicePlayer && state.currentVoices.clips.length) {
      // 先按点击部位取对应台词（TouchHead/TouchBody/TouchSpecial），取不到再退回分类随机
      const cue = (res && (AZUR_HIT_CUES[res.area] || AZUR_HIT_CUES[res.motion])) || '';
      void voicePlayer.playForTrigger('touch', triggeredAnim, cue);
    }
    return;
  }
  if (allowInteract) {
    // 场景矩形互动点位：先做矩形命中，命中就播该点位绑定的语音并切到对应动作
    if (crossCoreHit && crossCoreHit.areas.length && typeof state.eng.hitAt === 'function') {
      const point = state.eng.hitAt(clientX, clientY);
      const hit = pickCrossCoreArea(crossCoreHit.areas, point);
      // A miss must not start an unrelated action or stop the opening.
      if (!hit) return;
      cancelOpeningMotion();
      {
        const animName = hit.name && (state.eng.animations || []).some((a) => a.name === hit.name) ? hit.name : '';
        if (animName) {
          try {
            await engine.play(animName, false);
            if (engine !== state.eng) return;
            markInteractionAction?.(animName);
            view.playing = true;
          } catch {}
        }
        const label = friendlyActionLabel(hit.label || hit.name);
        if (hit.ids && hit.ids.length) {
          // A raw ZIP stores these under <model>/voices. Prefer its exact
          // clip (audio plus dialogue), keeping the older combined-pack path.
          const ids = new Set(hit.ids.map(String));
          const bound = state.currentVoices.clips.filter(c => c.kind === 'portrait' &&
            ids.has(String(c.trigger || '')));
          const take = bound[Math.floor(Math.random() * bound.length)];
          const audioId = take?.trigger || hit.ids[Math.floor(Math.random() * hit.ids.length)];
          if (voicePlayer?.enabled && voicePlayer.tapToSpeak) {
            if (take) void voicePlayer.playClip(take);
            else void voicePlayer.playUrl(packFileUrl(state.current?.__packId || state.packId, `interaction/voices/${audioId}.ogg`), `互动语音 ${audioId}`);
          }
          const msg = `${label} · 语音 ${audioId}`;
          flashTouchHint(msg);
          setInteractFeedback(`已触发：${msg}`);
        } else {
          flashTouchHint(`互动点位 · ${label}`);
          setInteractFeedback(`已触发：${label}`);
        }
        return;
      }
    }
    const anims = state.eng.animations || [];
    if (anims.length > 1) {
      cancelOpeningMotion();
      const next = nextTapAction();
      if (next && typeof engine.play === 'function') {
        try {
          await engine.play(next.name, $('pbLoop')?.getAttribute('aria-pressed') !== 'false');
          if (engine !== state.eng) return;
          markInteractionAction?.(next.name);
          view.playing = true;
          triggeredAnim = next.name;
          const label = friendlyActionLabel(next.name);
          flashTouchHint(`互动动作 · ${label}`);
          setInteractFeedback(`已触发：${label}`);
        } catch {}
      }
    }
  }
  if (voicePlayer && state.currentVoices.clips.length) {
    voicePlayer.playForTrigger('touch', triggeredAnim);
  }
}

const hitOverlay = { canvas:null, ctx:null, active:false, hover:-1, dots:[] };
const hitAreaOrder = new WeakMap();
const hitOffsets = [[0,0],[0,-.3],[0,.3],[-.3,0],[.3,0],[-.4,-.4],[.4,.4],[.4,-.4],[-.4,.4]];
let live2dDots = [];

function ensureHitOverlay() {
  if (hitOverlay.canvas && document.body.contains(hitOverlay.canvas)) return hitOverlay;
  const stage = $('stage');
  if (!stage) return hitOverlay;
  const canvas = document.createElement('canvas');
  canvas.className = 'pv-hit-overlay';
  stage.appendChild(canvas);
  hitOverlay.canvas = canvas;
  hitOverlay.ctx = canvas.getContext('2d');
  // The canvas is pointer-transparent. Listen to the owning stage and use
  // points from the frame on screen instead of projecting them again.
  stage.addEventListener('pointermove', (event) => {
    if (!hitOverlay.active || event.pointerType === 'touch' || event.buttons) return;
    const rect = canvas.getBoundingClientRect();
    const px = event.clientX - rect.left;
    const py = event.clientY - rect.top;
    const list = hitOverlay.dots;
    let best = -1;
    let bestDist = 18 * 18;
    list.forEach((dot, index) => {
      const dist = (dot.x - px) ** 2 + (dot.y - py) ** 2;
      if (dist < bestDist) { bestDist = dist; best = index; }
    });
    hitOverlay.hover = best;
  }, {passive:true});
  stage.addEventListener('pointerleave', () => { hitOverlay.hover = -1; });
  return hitOverlay;
}

// 当前模型的点位：交错用旋转矩形在 Spine 世界坐标中的实时投影（自动避让拥挤），
// Live2D 用 Cubism HitArea 顶点经 worldTransform 实时投影（缩放/拖拽/动画实时跟随）。
function currentHitDots() {
  const eng = state.eng;
  if (!eng) return [];
  if (eng.type === 'spine' && crossCoreHit && typeof eng.projectHit === 'function') {
    const out = [];
    const areas = crossCoreHit.areas;
    let sorted = hitAreaOrder.get(areas);
    if (!sorted) {
      sorted = areas.slice().sort((a, b) => a.halfW * a.halfH - b.halfW * b.halfH);
      hitAreaOrder.set(areas, sorted);
    }
    const right = eng.canvas.clientWidth - 8, bottom = eng.canvas.clientHeight - 8;
    const inFrame = p => p && p.x >= 8 && p.x <= right && p.y >= 8 && p.y <= bottom;
    for (const area of sorted) {
      // Avoid making off-screen markers jump between corners of a large
      // rectangle during a camera move. Offsets only resolve overlap.
      const center = eng.projectHit(area.cx, area.cy);
      if (!inFrame(center)) continue;
      const rad = (area.angle || 0) * Math.PI / 180;
      const cos = Math.cos(rad), sin = Math.sin(rad);
      let chosen = null;
      for (const sep of [24, 14, 0]) {
        for (const [u, v] of hitOffsets) {
          const wx = area.cx + u * (area.halfW * 2) * cos - v * (area.halfH * 2) * sin;
          const wy = area.cy + u * (area.halfW * 2) * sin + v * (area.halfH * 2) * cos;
          if (pickCrossCoreArea(areas, {x:wx,y:wy})?.index !== area.index) continue;
          const pt = (!u && !v) ? center : eng.projectHit(wx, wy);
          if (!inFrame(pt)) continue;
          if (sep === 0 || out.every(m => (pt.x - m.x) ** 2 + (pt.y - m.y) ** 2 >= sep * sep)) {
            chosen = pt;
            break;
          }
        }
        if (chosen) break;
      }
      if (chosen) out.push({ x: chosen.x, y: chosen.y, label: area.label || area.name || '', kind: 'spine', index:area.index });
    }
    return out;
  }
  if (eng.type === 'live2d') {
    if (typeof eng.projectHitAreas === 'function') {
      try {
        const liveAreas = eng.projectHitAreas() || [];
        return liveAreas.map((area) => ({ x: area.x, y: area.y, label: area.id || '', kind: 'live2d' }));
      } catch {}
    }
    return live2dDots;
  }
  return [];
}

function drawHitAreas() {
  const overlay = hitOverlay;
  const target = $('canvas');
  if (!overlay.canvas || !overlay.ctx || !target) return;
  const rect = target.getBoundingClientRect();
  const stageRect = $('stage').getBoundingClientRect();
  if (rect.width <= 0 || rect.height <= 0) return;
  const dpr = window.devicePixelRatio || 1;
  const canvas = overlay.canvas;
  const width = Math.round(rect.width * dpr), height = Math.round(rect.height * dpr);
  const left = Math.round(rect.left - stageRect.left), top = Math.round(rect.top - stageRect.top);
  // Setting canvas.width, even to the same value, reallocates the buffer.
  const resized = canvas.width !== width || canvas.height !== height || overlay.dpr !== dpr;
  if (resized || overlay.left !== left || overlay.top !== top) {
    if (canvas.width !== width) canvas.width = width;
    if (canvas.height !== height) canvas.height = height;
    Object.assign(overlay, {left, top, dpr});
    Object.assign(canvas.style, {left:left + 'px', top:top + 'px', width:rect.width + 'px', height:rect.height + 'px'});
  }
  const dots = currentHitDots();
  const mode = hintModes ? hintModes.mode : ($('chkShowHitAreas')?.checked ? 'dots' : 'off');
  if (!resized && overlay.mode === mode && overlay.paintedHover === overlay.hover &&
      dots.length === overlay.dots.length && dots.every((p, i) => {
        const previous = overlay.dots[i];
        return p.x === previous.x && p.y === previous.y && p.label === previous.label;
      })) return;
  overlay.mode = mode;
  overlay.paintedHover = overlay.hover;
  overlay.dots = dots;
  const ctx = overlay.ctx;
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, width / dpr, height / dpr);
  if (mode === 'off') return;
  ctx.font = '11px "Microsoft YaHei UI", system-ui, sans-serif';
  ctx.textBaseline = 'middle';
  const occupied = mode === 'full' || overlay.hover !== -1
    ? dots.map(d => ({ x: d.x - 9, y: d.y - 9, w: 18, h: 18 })) : null;
  dots.forEach((dot, index) => {
    const active = index === overlay.hover;
    const compact = rect.width < 520;
    const radius = active ? (compact ? 7.5 : 9.5) : (compact ? 5.2 : 7);
    ctx.beginPath();
    ctx.arc(dot.x, dot.y, radius, 0, Math.PI * 2);
    ctx.fillStyle = active ? 'rgba(240, 214, 170, .95)' : 'rgba(22, 24, 30, .74)';
    ctx.fill();
    ctx.lineWidth = active ? (compact ? 2 : 2.5) : (compact ? 1.5 : 2);
    ctx.strokeStyle = active ? '#f3e5c8' : 'rgba(224, 212, 188, .92)';
    ctx.stroke();
    if (mode !== 'full' && !active) return;
    const labelText = friendlyActionLabel(dot.label);
    if (labelText) {
      const tw = Math.ceil(ctx.measureText(labelText).width);
      const lw = tw + 12, lh = 20;
      const choices = [
        [dot.x + 13, dot.y - 10],
        [dot.x - 13 - lw, dot.y - 10],
        [dot.x - lw / 2, dot.y - 32],
        [dot.x - lw / 2, dot.y + 13],
      ];
      let bx = dot.x + 13, by = dot.y - 10;
      for (const [cx, cy] of choices) {
        const ux = Math.max(4, Math.min(rect.width - lw - 4, cx));
        const uy = Math.max(4, Math.min(rect.height - lh - 4, cy));
        if (!occupied.some((b) => ux < b.x + b.w + 2 && ux + lw + 2 > b.x && uy < b.y + b.h + 2 && uy + lh + 2 > b.y)) {
          bx = ux; by = uy;
          break;
        }
      }
      occupied.push({ x: bx, y: by, w: lw, h: lh });
      ctx.fillStyle = 'rgba(18, 20, 26, .88)';
      ctx.strokeStyle = 'rgba(224, 212, 188, .45)';
      ctx.lineWidth = 1;
      ctx.beginPath();
      if (ctx.roundRect) ctx.roundRect(bx, by, lw, lh, 5);
      else ctx.rect(bx, by, lw, lh);
      ctx.fill();
      ctx.stroke();
      ctx.fillStyle = '#f3e5c8';
      ctx.fillText(labelText, bx + 6, by + lh / 2);
    }
  });
}

function stopHitOverlay() {
  if (!hitOverlay.active) return;
  hitOverlay.active = false;
  hitOverlay.mode = '';
  hitOverlay.hover = -1;
  hitOverlay.dots = [];
  const {ctx, canvas} = hitOverlay;
  if (ctx && canvas) {
    ctx.resetTransform();
    ctx.clearRect(0, 0, canvas.width, canvas.height);
  }
}

function startHitOverlay() {
  ensureHitOverlay();
  hitOverlay.active = true;
  drawHitAreas();
}

// Live2D 没有矩形点位，采样画布网格算出每个 HitArea 的中心
function refreshLive2dDots() {
  live2dDots = [];
  const eng = state.eng;
  if (!eng || eng.type !== 'live2d') return;
  try {
    const areas = typeof eng.probeHitAreas === 'function' ? (eng.probeHitAreas() || []) : [];
    if (areas.length) {
      live2dDots = areas.map((area) => ({ x: area.x, y: area.y, label: area.id || '', kind: 'live2d' }));
      return;
    }
  } catch {}
}

function syncHitAreaVisibility() {
  initHintModes();
  const row = $('hitAreaToggleRow');
  const chk = $('chkShowHitAreas');
  const eng = state.eng;
  const available = !!(eng && (
    (eng.type === 'spine' && crossCoreHit && Array.isArray(crossCoreHit.areas) && crossCoreHit.areas.length && typeof eng.projectHit === 'function')
    || (eng.type === 'live2d' && typeof eng.probeHitAreas === 'function' && live2dDots.length)
  ));
  if (row) row.hidden = true;
  const empty = !!eng && !available && (eng.animations?.length || 0) <= 1 &&
    !findDualFormPartner(state.current) && !state.currentVoices.clips?.some(c=>c.category==='touch');
  $('interaction-empty').hidden = !empty;
  $('interaction-panel').hidden = empty;
  if (hintModes) {
    const note = $('interaction-note');
    if (note) {
      const tap = $('chkTapInteract')?.checked;
      if (empty) note.textContent = '暂无可用互动';
      else if (!tap) note.textContent = '可在「更多互动设置」开启点按。';
      else if (!available) note.textContent = '点按画面或选择快捷动作。';
      else if (hintModes.mode === 'off') note.textContent = '提示已隐藏，仍可点按互动。';
      else note.textContent = hintModes.mode === 'full' ? '点按标出的区域触发互动。' : '点按画面中的圆点触发互动。';
    }
    hintModes.setDisabled(!available);
    hintModes.group.closest('.hint-mode-field').hidden = !available;
    const label = $('activeHintLabel');
    if (label) label.textContent = !$('chkTapInteract')?.checked ? '点按已关' : available ?
      hintModes.group.querySelector('[aria-checked=true]')?.textContent || '' : '';
  }
  const hideForImmersive = document.body.classList.contains('viewer-immersive') && readSitePref('immersiveHideDots', true);
  if (empty || interactionSuspended || hideForImmersive || !available || !$('chkTapInteract')?.checked) {
    if (chk) chk.checked = false;
    stopHitOverlay();
    return;
  }
  const mode = hintModes ? hintModes.mode : (chk?.checked ? 'dots' : 'off');
  if (chk) chk.checked = mode !== 'off';
  if (mode !== 'off') startHitOverlay();
  else stopHitOverlay();
}

function syncCrossCoreRoleSelector() {
  const row = $('interRoleRow');
  const sel = $('interRoleSelect');
  if (!row || !sel) return;
  const all = crossCoreHit?.allAreas;
  if (!Array.isArray(all) || !all.length) {
    row.hidden = true;
    return;
  }
  const roles = [...new Set(all.filter((a) => !a.hidden).map((a) => a.role))].sort((a, b) => a - b);
  if (roles.length <= 1) {
    row.hidden = true;
    return;
  }
  row.hidden = false;
  if (!roles.includes(crossCoreActiveRole)) crossCoreActiveRole = roles[0];
  sel.innerHTML = roles.map((r) => `<option value="${r}">阶段 ${r}</option>`).join('');
  sel.value = String(crossCoreActiveRole);
  sel.onchange = () => {
    crossCoreActiveRole = Number(sel.value) || roles[0];
    crossCoreHit.areas = all.filter((a) => a.role === crossCoreActiveRole && !a.hidden);
    const message = `阶段 ${crossCoreActiveRole} · ${crossCoreHit.areas.length} 个互动点`;
    setInteractFeedback(message);
    flashTouchHint(message);
    syncHitAreaVisibility();
  };
}

// The number in the disclosure describes the entire set. Defer indexing
// and building buttons until opened, especially for multi-motion Live2D art.
function bindActionBrowser(anims, list) {
  const box = $('action-browser');
  const search = $('interActionSearch');
  const count = $('action-total');
  let entries, active = '';
  search.value = '';
  search.hidden = anims.length <= 12;
  count.textContent = String(anims.length);
  list.replaceChildren();
  function priority(name) {
    if (/^touch_?(head|body|special)$/i.test(name)) return 0;
    if (/wedding|login|home|main_|ring|click/i.test(name)) return 1;
    if (/touch_?drag/i.test(name)) return 2;
    if (/idle|normal|wait/i.test(name)) return 4;
    return 3;
  }
  const normalize = value => value.toLowerCase().replace(/[\s_·-]+/g, '');
  function mark(name) {
    active = name;
    list.querySelector('.last-triggered')?.classList.remove('last-triggered');
    if (name) entries?.find(item => item.button.title === name)?.button.classList.add('last-triggered');
  }
  function draw() {
    if (!box.open) return;
    if (!entries) {
      entries = anims.map(({name}) => {
        const button = document.createElement('button');
        const label = friendlyActionLabel(name);
        button.type = 'button';
        button.className = 'pv-inter-chip';
        button.title = name;
        button.textContent = label.replace(/^(点击|待机|拖拽)互动 /, '$1 ');
        button.setAttribute('aria-label', label);
        return {button, rank:priority(name), key:normalize([label, button.textContent, name].join('|'))};
      }).sort((a,b) => a.rank - b.rank);
    }
    const query = normalize(search.value);
    const matches = query ? entries.filter(item => item.key.includes(query)) : entries;
    count.textContent = (query ? matches.length + ' / ' : '') + entries.length;
    const fragment = document.createDocumentFragment();
    for (const {button} of matches) {
      button.classList.toggle('last-triggered', button.title === active);
      fragment.append(button);
    }
    if (!matches.length) {
      const empty = document.createElement('div');
      empty.className = 'pv-inter-empty';
      empty.setAttribute('role','status');
      empty.textContent = query ? '未找到匹配的动作' : '当前模型暂无快捷动作';
      fragment.append(empty);
    }
    list.replaceChildren(fragment);
  }
  list.onclick = async event => {
    const button = event.target.closest('.pv-inter-chip');
    const engine = state.eng;
    if (!button || !engine?.play) return;
    const name = button.title;
    try {
      await engine.play(name, /idle|normal|loop/i.test(name));
      if (engine !== state.eng) return;
      mark(name);
      view.playing = true;
      const message = '已触发 · ' + button.getAttribute('aria-label');
      flashTouchHint(message);
      setInteractFeedback(message);
      if (voicePlayer && state.currentVoices.clips.length) {
        const cue = AZUR_HIT_CUES[name] || AZUR_HIT_CUES[name.toLowerCase()];
        if (cue && typeof voicePlayer.playCue === 'function') voicePlayer.playCue(cue);
        else voicePlayer.playForTrigger(name, name);
      }
    } catch {
      if (engine === state.eng) flashTouchHint('当前动作暂时无法播放');
    }
  };
  search.oninput = draw;
  box.ontoggle = () => { if (!entries) draw(); };
  draw();
  return mark;
}

function renderInteractPanel() {
  initHintModes();
  const listEl = $('interActionList');
  if (!listEl) return;
  $('emptyShowPlayback').onclick = () => $('sitePlayback')?.click();
  const isL2d = state.eng?.type === 'live2d';
  if ($('gazeToggleRow')) $('gazeToggleRow').hidden = !isL2d;
  syncCrossCoreRoleSelector();
  syncHitAreaVisibility();
  const hintEl = $('hitAreaHint');
  if (hintEl) {
    const l2dNoDots = state.eng?.type === 'live2d' && !live2dDots.length;
    hintEl.hidden = !l2dNoDots;
    hintEl.textContent = l2dNoDots ? '此 Live2D 模型未导出互动点位；点击画布会按上/中/下判定头部/身体/特殊。' : '';
  }

  const partner = findDualFormPartner(state.current);
  const dualBtn = $('btnPanelDualForm');
  if (dualBtn) {
    dualBtn.hidden = !partner;
    if (partner) {
      dualBtn.textContent = /_hx$/i.test(state.current?.name || '') ? '切换原形态' : '切换 _hx 形态';
      dualBtn.onclick = () => openModel(partner);
    }
  }

  const anims = state.eng?.animations || [];
  const markAction = bindActionBrowser(anims, listEl);
  const preferred = anims.filter(a => !/^(idle|wait|loop|normal)$/i.test(a.name));
  tapActions = preferred.length ? preferred : anims;
  spineTapIdx = 0;
  markInteractionAction = markAction;
  const nextBtn = $('btnInterNext');
  if (nextBtn) {
    nextBtn.disabled = anims.length <= 1;
    nextBtn.onclick = async () => {
      if (!state.eng || anims.length <= 1) return;
      const next = nextTapAction();
      if (!next) return;
      try {
        const engine = state.eng;
        await engine.play(next.name, false);
        if (engine !== state.eng) return;
        markAction(next.name);
        view.playing = true;
        const label = friendlyActionLabel(next.name);
        flashTouchHint(`已触发 · ${label}`);
        setInteractFeedback(`已触发：${label}`);
      } catch {}
    };
  }
  const resetBtn = $('btnInterReset');
  if (resetBtn) {
    resetBtn.disabled = !state.eng;
    resetBtn.onclick = async () => {
      const engine = state.eng;
      if (!engine) return;
      spineTapIdx = 0;
      cancelOpeningMotion();
      const idleAnim = anims.find((a) => /^(idle|normal|wait|loop|default)$/i.test(a.name))
        || anims.find(a => /^idle/i.test(a.name)) || anims[0];
      if (idleAnim && typeof engine.play === 'function') {
        try { await engine.play(idleAnim.name, true); } catch {}
        if (engine !== state.eng) return;
        view.playing = true;
      }
      if (crossCoreHit?.allAreas?.length) {
        crossCoreActiveRole = crossCoreHit.initialRole;
        crossCoreHit.areas = crossCoreHit.allAreas.filter((a) => a.role === crossCoreActiveRole && !a.hidden);
        syncCrossCoreRoleSelector();
        syncHitAreaVisibility();
      }
      resetView();
      markAction('');
      setInteractFeedback('已重置互动状态与画面', '');
      flashTouchHint('已重置互动');
    };
  }
  const refitBtn = $('btnInterRefit');
  if (refitBtn) refitBtn.onclick = () => { resetView(); flashTouchHint('已适应画面 100%'); };
}

function findDualFormPartner(item) {
  if (!item || !item.name) return null;
  const n = item.name;
  const target = /_hx$/i.test(n) ? n.replace(/_hx$/i, '') : n + '_hx';
  return state.items.find((x) => x.id !== item.id && String(x.name || '').toLowerCase() === target.toLowerCase()) || null;
}

function syncDualFormButton() {
  let btn = $('btnDualForm');
  const partner = findDualFormPartner(state.current);
  if (!partner) {
    if (btn) btn.hidden = true;
    return;
  }
  if (!btn) {
    btn = document.createElement('button');
    btn.id = 'btnDualForm';
    btn.type = 'button';
    btn.title = '切换形态';
    btn.setAttribute('aria-label', '切换形态');
    btn.textContent = '切换形态';
    const strip = $('toolStrip');
    if (strip) strip.appendChild(btn);
  }
  btn.hidden = false;
  btn.onclick = () => {
    const p = findDualFormPartner(state.current);
    if (p) openModel(p);
  };
}

let stagePan = null;
function initStageControls() {
  if (ui) return;
  ensureVoicePlayer();
  $('zIn').onclick = () => zoomAt(K.stageZoom.step);
  $('zOut').onclick = () => zoomAt(1 / K.stageZoom.step);
  $('zPct').onclick = $('fit').onclick = () => { view.x = view.y = 0; zoom(1); };
  $('btnAnimTab').onclick = () => togglePanelTab('anim');
  if ($('btnInteractTab')) {
    $('btnInteractTab').dataset.actionLabel = '互动';
    $('btnInteractTab').innerHTML = '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M18 11V6a2 2 0 0 0-4 0v4"/><path d="M14 10V4a2 2 0 0 0-4 0v6"/><path d="M10 10.5V6a2 2 0 0 0-4 0v8"/><path d="M18 11a2 2 0 1 1 4 0v3a8 8 0 0 1-8 8h-2a8 8 0 0 1-6.5-3.4L3 14.5a2 2 0 0 1 3-2.5l1 .9"/></svg>';
    $('btnInteractTab').onclick = () => {
      if (interactionSuspended) suspendInteraction(false);
      togglePanelTab('interact');
    };
    $('exit-interaction').onclick = () => suspendInteraction(true);
  }
  if ($('btnVoiceTab')) {
    $('btnVoiceTab').dataset.actionLabel = '声音';
    $('btnVoiceTab').innerHTML = '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M11 5 6 9H3v6h3l5 4V5Z"/><path d="M15.5 8.5a5 5 0 0 1 0 7"/><path d="M18.5 5.5a9 9 0 0 1 0 13"/></svg>';
    $('btnVoiceTab').onclick = () => togglePanelTab('voice');
  }
  $('panel-close').onclick = () => openPanel(false);

  ui = window.createInteractionViewerUI({
    animationLabel: name => {
      const localized = friendlyActionLabel(name);
      return localized === name ? K.animationTitle(name) : localized;
    },
    animations: () => state.eng?.animations || [],
    playback: () => ({
      ready: !!state.eng,
      key: state.current?.id || '',
      name: '',
      duration: 0,
      time: 0,
      loop: true,
      ...(state.eng?.playback ? state.eng.playback() : {}),
      playing: view.playing,
      speed: view.speed,
      canSeek: true,
    }),
    setPlaying: (p) => { view.playing = p; },
    setSpeed: (s) => { view.speed = s; },
    setLoop: (l) => { state.eng?.loop?.(l); },
    selectAnimation: async (name) => {
      if (!state.eng) return;
      await state.eng.play(name, $('pbLoop')?.getAttribute('aria-pressed') !== 'false');
      view.playing = true;
    },
    seek: (t) => { state.eng?.seek?.(t); },
    canvas: () => canvas,
    onError: (e) => { K.toast?.(e?.message || String(e), 'err'); },
    tools: {
      identity: () => state.current?.id || 'pack-model',
      editor: () => state.eng?.editor || null,
      name: () => state.current?.name || 'pack-model',
      reload: () => state.current && openModel(state.current),
      openPanel,
      setExporting: (v) => { exporting = !!v; },
      capture: (st) => state.eng.capture(st),
      setBackground: () => {},
      soundEnabled: () => ensureVoicePlayer().enabled,
      setSoundEnabled: (v) => ensureVoicePlayer().setEnabled(v),
      volume: () => ensureVoicePlayer().volume,
      setVolume: (v) => ensureVoicePlayer().setVolume(v),
      stopAudio: () => voicePlayer?.stop(),
      voiceTab: 'voice',
      cropKey: ({ variant, name }) => [state.current?.id || 'pack', variant, name, ''],
      allKeys: () => state.items.map((m) => [m.id, '', m.name, '']),
      drawableOrder: (part) => part.index || 0,
    },
  });

  $('btnGlobalSearch')?.remove();
  K.initStageUI({ canvas, refit: () => {} });
  if ($('btnStagePan')) $('btnStagePan').hidden = true;

  const isStageTarget = (target) => {
    if (!target || !stage.contains(target)) return false;
    return !target.closest('#stageZoomHud, #toolStrip, #floatPanel, #playbar, dialog, button, input, select, textarea, a, .stage-popup');
  };

  $('hudZoomOut')?.addEventListener('click', () => zoomAt(1 / K.stageZoom.step));
  $('hudZoomIn')?.addEventListener('click', () => zoomAt(K.stageZoom.step));
  $('hudZoomPct')?.addEventListener('click', resetView);
  $('hudZoomFit')?.addEventListener('click', resetView);

  stage.addEventListener('wheel', (event) => {
    if (!state.eng || exporting || !isStageTarget(event.target)) return;
    event.preventDefault();
    // 兼容 Windows 鼠标行滚动 (deltaMode === 1) 与翻页滚动 (deltaMode === 2)
    const rawDelta = event.deltaMode === 1
      ? event.deltaY * 32
      : (event.deltaMode === 2 ? event.deltaY * 240 : event.deltaY);
    const speedPref = readSitePref('wheelZoomSpeed', 'normal');
    const zoomScale = speedPref === 'slow' ? 0.65 : (speedPref === 'fast' ? 1.5 : 1);
    zoomAt(K.stageZoom.wheel(rawDelta * zoomScale), event.clientX, event.clientY);
  }, { passive: false });

  stage.addEventListener('dblclick', (event) => {
    if (!state.eng || exporting || !isStageTarget(event.target)) return;
    resetView();
    flashTouchHint('已复位画面 100%');
  });

  stagePan = K.createStagePan({
    stage,
    button: $('btnStagePan'),
    accepts: isStageTarget,
    ready: () => !!state.eng && !exporting,
    move: (x, y) => { view.x += x; view.y += y; },
    tap: (ev) => {
      if (ev && typeof ev.clientX === 'number') handleStageTap(ev.clientX, ev.clientY);
    },
  });

  stage.addEventListener('pointermove', (event) => {
    if (!isStageTarget(event.target) || exporting) return;
    if ($('chkGazeFollow') && !$('chkGazeFollow').checked) return;
    if (state.eng && state.eng.type === 'live2d' && typeof state.eng.focus === 'function') {
      state.eng.focus(event.clientX, event.clientY);
    }
  });

  K.bindPinch(stage, {
    ready: () => !!state.eng && !exporting,
    isChrome: (target) => !isStageTarget(target),
    isTap: () => true,
    cancelDrag: () => stagePan?.cancel(),
    zoom: (factor, x, y) => zoomAt(factor, x, y),
    pan: (dx, dy) => { view.x += dx; view.y += dy; },
    fit: () => { resetView(); flashTouchHint('已复位画面 100%'); },
  });
  for (const name of ['gesturestart', 'gesturechange']) {
    stage.addEventListener(name, (event) => event.preventDefault(), { passive: false });
  }

  K.framing?.subscribe?.(() => {
    if (state.eng && !exporting) {
      try { state.eng.render(0, view); } catch { /* noop */ }
    }
  });
  $('animList')?.addEventListener('pointerdown', () => cancelOpeningMotion(), true);
  $('interaction-panel')?.addEventListener('pointerdown', () => cancelOpeningMotion(), true);

  Object.assign(K.navigation, {
    step: (dir) => { if (state.current && !exporting && K.navigation.canStep()) return stepModel(dir); },
    canStep: () => (state.filtered.length || state.items.length) > 1,
    openLibrary: () => showGrid(true),
  });

}

function ensureRenderLoop() {
  if (rafStarted) return;
  rafStarted = true;
  let lastRenderAt = 0;
  function tick(now) {
    requestAnimationFrame(tick);
    const fpsLimit = Number(readSitePref('fpsLimit', '0')) || 0;
    if (fpsLimit > 0 && lastRenderAt && (now - lastRenderAt) < (1000 / fpsLimit) - 1) return;
    lastRenderAt = now;
    const dt = Math.min(0.1, (now - lastFrameTime) / 1000);
    lastFrameTime = now;
    const gv = $('gridView');
    const gridOpen = gv && gv.classList.contains('open');
    const pauseBg = readSitePref('pauseInBackground', true);
    if (state.eng && !exporting && !(pauseBg && document.hidden) && !gridOpen) {
      try { state.eng.render(dt, view); } catch {}
      // Use the model's frame clock so the hints cannot drift or redraw
      // independently while the catalog is open or an export is running.
      if (hitOverlay.active) drawHitAreas();
      if (state.eng.isCutsceneScene) { try { $('pvCutsceneModes')?.__sync?.(); } catch {} }
    }
    if (ui && ui.update) { try { ui.update(); } catch {} }
    if (ui && ui.tools && ui.tools.update) { try { ui.tools.update(); } catch {} }
  }
  requestAnimationFrame(tick);
}



async function probeCutsceneSceneConfig(packId, item, signal) {
  if (!packId || !item) return null;
  const samplePath = String(item.entry || (Array.isArray(item.files) && item.files[0]) || item.dir || item.id || '').replace(/\\/g, '/').replace(/^\/+|\/+$/g, '');
  if (!samplePath) return null;
  const segs = samplePath.split('/');
  if (segs.length && /\.[a-z0-9]{2,6}$/i.test(segs[segs.length - 1])) segs.pop();
  const prefixes = [];
  for (let cut = 0; cut <= 3; cut++) {
    if (segs.length - cut < 0) break;
    const keep = segs.slice(0, Math.max(0, segs.length - cut));
    prefixes.push(keep.join('/'));
    if (!keep.length) break;
  }
  const baseNameOf = (p) => String(p || '').replace(/\\/g, '/').split('/').pop().toLowerCase();
  const itemFileNames = new Set((Array.isArray(item.files) ? item.files : []).map(baseNameOf));
  const packBase = `/__packs/${encodeURIComponent(packId)}/files/`;
  const configs = state.visualConfigUrls?.get(packId);
  for (const dir of prefixes) {
    const base = dir ? packBase + dir.split('/').map(encodeURIComponent).join('/') + '/' : packBase;
    for (const fname of ['arthub-scene.json', 'scene.json']) {
      if (configs && !configs.has((base + fname).toLowerCase())) continue;
      try {
        const res = await fetch(`${base}${fname}`, { cache: 'no-store', signal });
        if (!res.ok) continue;
        const data = await res.json();
        if (!data || typeof data !== 'object' || !data.prefabs || !Object.keys(data.prefabs).length) continue;
        // 关键分流：只有当前模型确实包含 scene.json 指定的技能过场骨骼时才进过场舞台；
        // 普通单骨骼立绘（即使同目录里有别的过场资源）继续走原有居中缩放逻辑，绝不被污染。
        const sceneSpines = (Array.isArray(data.cutsceneSpineFiles) ? data.cutsceneSpineFiles : []).map(baseNameOf).filter(Boolean);
        if (sceneSpines.length && itemFileNames.size) {
          const matched = sceneSpines.some((n) => itemFileNames.has(n));
          if (!matched) continue;
        }
        // 可选：资源包可额外放一份精确音频时间轴，优先于 scene.json 里的推导
        if (!Array.isArray(data.audioTimeline)) {
          for (const tf of ['audio-timeline.json', 'cutscene-audio.json', 'arthub-audio-timeline.json']) {
            if (configs && !configs.has((base + tf).toLowerCase())) continue;
            try {
              const r = await fetch(`${base}${tf}`, { cache: 'no-store', signal });
              if (!r.ok) continue;
              const tj = await r.json();
              const list = Array.isArray(tj) ? tj : (Array.isArray(tj?.audioTimeline) ? tj.audioTimeline : (Array.isArray(tj?.events) ? tj.events : null));
              if (list && list.length) { data.audioTimeline = list; break; }
            } catch (e) { if (signal && signal.aborted) throw e; }
          }
        }
        return { sceneData: data, sceneBaseUrl: base };
      } catch (e) {
        if (signal && signal.aborted) throw e;
      }
    }
  }
  return null;
}

// 技能过场骨骼选择：优先按 scene.json 的 cutsceneSpineFiles 匹配，再按 cutscene_ 命名，最后退化为第一个模型。
// 老版本直接用 discovered.models[0]，当资源包含「普通立绘骨骼 + 过场骨骼」两套时会把立绘骨骼套进过场舞台，
// 导致人物停 setup pose / 位置出画（俗称“无头”）。这里必须挑过场骨骼。
function pickCutsceneModel(models, sceneData) {
  const list = Array.isArray(models) ? models.filter(Boolean) : [];
  if (!list.length) return null;
  const names = (Array.isArray(sceneData?.cutsceneSpineFiles) ? sceneData.cutsceneSpineFiles : [])
    .map((p) => String(p || '').replace(/\\/g, '/').split('/').pop().toLowerCase());
  const hit = list.find((m) => names.includes(String(m.path || '').split('/').pop().toLowerCase())
    || names.includes(String(m.atlas || '').split('/').pop().toLowerCase()));
  if (hit) return hit;
  const cut = list.find((m) => /cut_?scene/i.test(String(m.path || '') + ' ' + String(m.atlas || '')));
  return cut || list[0];
}

function syncCutscenePlayControls(eng, options = {}) {
  const animFilter = $('animFilter');
  let box = $('pvCutsceneModes');
  if (!eng || !eng.isCutsceneScene) {
    if (box) box.hidden = true;
    return;
  }
  const names = (eng.animations || []).map((a) => String(typeof a === 'string' ? a : (a && a.name) || '')).filter(Boolean);
  const isLoop = (n) => /(?:^|[_-])(idle|loop|stand)(?:[_-]?\d+)?$/i.test(n) || /_idle/i.test(n);
  const isCut = (n) => /cut/i.test(n) && !isLoop(n);
  const naturalCompare = (a, b) => a.localeCompare(b, undefined, { numeric: true, sensitivity: 'base' });
  // 严格按 cut 编号/字母顺序排序：1_cut → 2_cut → 3_cut；cut_A → cut_B。
  const cutRank = (name) => {
    let m = /(?:^|[_\-\s])(\d+)[_\-\s]*cut/i.exec(name) || /cut[_\-\s]*(\d+)/i.exec(name);
    if (m) return { group: 0, v: Number(m[1]) };
    m = /cut[_\-\s]*([a-z])(?![a-z])/i.exec(name) || /(?:^|[_\-\s])([a-z])[_\-\s]*cut/i.exec(name);
    if (m) return { group: 1, v: m[1].toLowerCase().charCodeAt(0) };
    return { group: 2, v: 999 };
  };
  const cuts = names.filter(isCut).sort((a, b) => {
    const A = cutRank(a), B = cutRank(b);
    return A.group - B.group || A.v - B.v || naturalCompare(a, b);
  });
  const loops = names.filter(isLoop).sort(naturalCompare);
  // 末尾若有专属 idle（如 3_cut_idle）放在 cut 序列之后收尾
  const tailIdle = names.find((n) => /cut[_\-\s]*idle/i.test(n)) || '';
  const seq = cuts.length ? [...cuts, ...(tailIdle ? [tailIdle] : [])] : names.slice();
  const loop1 = loops[0] || '';
  const loop2 = loops[1] || '';

  if (!box && animFilter && animFilter.parentElement) {
    box = document.createElement('div');
    box.id = 'pvCutsceneModes';
    box.style.cssText = 'display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:6px;margin-bottom:8px;';
    animFilter.parentElement.insertBefore(box, animFilter);
  }
  if (!box) return;
  box.hidden = false;
  box.innerHTML = '';
  const btns = [];
  const addBtn = (mode, label, fn) => {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'ctl';
    b.textContent = label;
    b.dataset.cutMode = mode;
    b.style.cssText = 'width:100%;min-height:32px;font-size:12px;white-space:nowrap;';
    b.onclick = () => {
      btns.forEach((x) => x.classList.toggle('on', x === b));
      fn();
      view.playing = true;
    };
    btns.push(b);
    box.appendChild(b);
    return b;
  };
  const bFull = addBtn('full', '完整演出', () => {
    if (seq.length) eng.playSequence?.(seq, true);
    else eng.setMode?.('full');
  });
  if (loop1) {
    addBtn('1', '循环 1', () => {
      eng.setMode?.('1');
    });
  }
  if (loop2) {
    addBtn('2', '循环 2', () => {
      eng.setMode?.('2');
    });
  }
  // 默认行为：打开技能过场就直接从第一段 cut 开始播放完整动画序列
  // （1_cut→2_cut→3_cut / cut_A→cut_B），播完自动回到循环舞台；用户仍可随时点「循环 1/2」切换。
  const syncActive = () => {
    const mode = eng.getMode?.() || 'full';
    btns.forEach((b) => b.classList.toggle('on', b.dataset.cutMode === mode));
  };
  box.__sync = syncActive;
  if (options.autoPlay !== false && cuts.length) {
    try {
      const started = eng.playSequence?.(seq, true);
      view.playing = true;
      if (!started && seq.length) eng.play?.(seq[0], true);
    } catch { /* 播放失败时保持循环 prefab，不要黑屏 */ }
  }
  syncActive();
}

async function openModel(item, { silentNav = false } = {}) {
  if (!item || exporting || state.loading) return;
  if (state.current?.id === item.id && state.eng) { showGrid(false); return; }
  // Lock before the very first async model/engine probe. Expose one status
  // surface even while the old library grid still covers the stage.
  state.loading = true;
  const card = document.querySelector('.pack-card[data-id="'+CSS.escape(item.id)+'"]');
  const busy = $('loadBusy');
  $('modelLoadName').textContent = modelLabel(item);
  $('modelLoadStep').textContent = '正在读取资源…';
  busy.hidden = false;
  card?.setAttribute('aria-busy','true');
  $('gridView').setAttribute('aria-busy','true');
  try {
    await loadModel(item, silentNav);
  } finally {
    card?.removeAttribute('aria-busy');
    $('gridView').removeAttribute('aria-busy');
    busy.hidden = true;
    state.loading = false;
  }
}

async function loadModel(item, silentNav) {
  // 若当前资源库绑定了多阶段手势互动引擎，点击卡片后进入对应手势互动舞台；
  // Live2D (.model3.json.gz) 与 Spine (.json.gz) 直接在通用舞台加载渲染与播放全部动作
  const sourceId = catalogItemPackId(item);
  const sourceInfo = state.allPacks?.find(p => p.id === sourceId) || state.packInfo;
  const engMode = sourceInfo?.engine || sourceInfo?.detectedEngine || 'auto';
  const fatedHay = `${item.dir || ''} ${item.name || ''} ${item.id || ''} ${item.entry || ''}`;
  const fatedHit = fatedHay.match(/dating\s*(\d+)/i);
  let fatedId = fatedHit ? 'dating' + fatedHit[1] : '';
  let fatedKnown = false;
  if (true) {
    try {
      window.__fatedIds ||= (await (await fetch('../engines/fated/catalog.json')).json()).models.map(x => x.id);
      fatedKnown = Boolean(fatedId) && window.__fatedIds.includes(fatedId);
      if (!fatedKnown && Array.isArray(item.files) && item.files.some(isFatedSkeleton)) {
        const { detectFatedId } = await import('../engines/fated/fated-detect.mjs');
        const base = `/__packs/${encodeURIComponent(item.__packId || sourceId)}/files/`;
        const found = await detectFatedId(item.files, rel => base + rel.split('/').map(encodeURIComponent).join('/'), (item.__packId || sourceId) + '|' + item.id);
        if (found && window.__fatedIds.includes(found)) { fatedId = found; fatedKnown = true; }
      }
    } catch {}
  }
  if (engMode === 'spine-multistage' || fatedKnown) {
    // 互动引擎需要 app/engines/fated/20261107/assets/Illust_<id>/interaction.json 这套内置资源。
    // 新版游戏角色（如 dating22/23）可能还没有内置资源，此时强行跳转会 404，
    // 用户看到的就是「加载失败 · 资源不存在」。这里先探测；缺资源就退回通用 Spine 预览。
    let engineAssetsReady = true;
    if (fatedKnown && fatedId) {
      let ready = false;
      try {
        const probe = await fetch(`../engines/fated/20261107/assets/Illust_${fatedId}/interaction.json`, { cache: 'force-cache' });
        ready = probe.ok;
      } catch {
        ready = false;
      }
      if (!ready) {
        // 新版角色（如 dating23）内置资源里还没有，但资源包本身带标准实例互动数据时，
        // engine-fated 现在会优先从包内 02_interaction/ 读取配置，这里按同样候选探测。
        for (const rel of interactionPaths(item.files)) {
          try {
            const r = await fetch(`/__packs/${encodeURIComponent(sourceId)}/files/` + rel.split('/').map(encodeURIComponent).join('/'), { cache: 'force-cache' });
            if (r.ok) { ready = true; break; }
          } catch { /* noop */ }
        }
      }
      if (!ready) {
        // 原版游戏资源包（dating22 等）只有 interact.json，没有 interaction.json；
        // engine-fated 会在运行时转换该文件，这里探测到同目录/根目录的 interact.json 就允许跳转。
        const rawCandidates = new Set(['interact.json']);
        const files = Array.isArray(item.files) ? item.files : [];
        for (const file of files) {
          let dir = String(file || '').replace(/\\/g, '/');
          for (let depth = 0; depth < 4; depth += 1) {
            if (!dir.includes('/')) { rawCandidates.add('interact.json'); break; }
            dir = dir.slice(0, dir.lastIndexOf('/'));
            rawCandidates.add(dir + '/interact.json');
          }
        }
        for (const rel of rawCandidates) {
          try {
            const r = await fetch(`/__packs/${encodeURIComponent(sourceId)}/files/` + rel.split('/').map(encodeURIComponent).join('/'), { cache: 'force-cache' });
            if (!r.ok) continue;
            const json = await r.json().catch(() => null);
            if (json && Array.isArray(json.points) && json.points.length) { ready = true; break; }
          } catch { /* noop */ }
        }
      }
      engineAssetsReady = ready;
      if (!ready) console.info(`[pack-viewer] 内置互动引擎缺少 ${fatedId} 的互动资源，改用普通 Spine 预览`);
    }
    if (engineAssetsReady) {
      const idPart = fatedId ? `&id=${encodeURIComponent(fatedId)}` : '';
      window.top.location.href = `../?game=engine-fated&pack=${encodeURIComponent(sourceId)}${idPart}`;
      return;
    }
  }

  // 先落盘上一个模型未保存完的滤镜调节，再进行重置/切换
  try { K.stageEffects?.flushModelSave?.(); } catch { /* noop */ }
  setStatus('模型加载中…');
  const previewSeq = ++loadPreviewSeq;
  try {
    ensureLoadingPreview()?.begin?.(previewSeq, {
      label: item.name || item.id,
      path: item.thumbUrl ? thumbSrc(item.thumbUrl) : '',
      fit: 0.92,
    });
  } catch (e) { /* noop */ }
  try {
    initStageControls();
    stagePan?.cancel();
    ui?.tools?.prepareLoad?.();
    openPanel(false);
    disposeStage();
    const fetched = await fetchModelBundle(item, (done, total) => {
      const pct = Math.round((done / Math.max(1, total)) * 100);
      reportLoadProgress(previewSeq, `读取资源 ${done}/${total}（${pct}%）…`);
    });
    const bundle = fetched.bundle;
    const discovered = fetched.discovered;
    let model = fetched.model;
    state.bundle = bundle;
    const nextCanvas = canvas.cloneNode(false);
    const ac = new AbortController();
    const type = String(model.type || item.type || '').toLowerCase();
    reportLoadProgress(previewSeq, (type === 'live2d' || type === 'live2d-model') ? '正在解码 Live2D 纹理与模型…' : '正在初始化渲染引擎…');
    let eng;
    if (type === 'live2d' || type === 'live2d-model') {
      eng = await loadLive2D(bundle, model, nextCanvas, ac.signal, (txt) => reportLoadProgress(previewSeq, txt));
    } else {
      const sceneHit = await probeCutsceneSceneConfig(sourceId, item, ac.signal);
      if (sceneHit) {
        // 多骨骼资源包必须挑 scene.json 指定的过场骨骼，不能盲用 models[0]（否则会把普通立绘当技能过场，出现无头/出画）
        model = pickCutsceneModel(discovered && discovered.models, sceneHit.sceneData) || model;
        eng = await loadCutsceneScene({
          bundle,
          model,
          models: discovered && discovered.models,
          sceneData: sceneHit.sceneData,
          sceneBaseUrl: sceneHit.sceneBaseUrl,
          canvas: nextCanvas,
          signal: ac.signal,
          onProgress: (txt) => reportLoadProgress(previewSeq, txt),
        });
      } else {
        eng = await loadSpine(bundle, model, nextCanvas, ac.signal, (txt) => reportLoadProgress(previewSeq, txt));
      }
    }
    canvas.replaceWith(nextCanvas);
    canvas = nextCanvas;
    state.eng = eng;
    state.current = item;
    interactionSuspended = false;
    state.voiceFilter = '';
    state.voiceCategory = 'all';
    for (const d of document.querySelectorAll('#interaction-more,#action-browser,.voice-settings')) d.open = false;
    if ($('voiceFilter')) $('voiceFilter').value = '';
    for (const id of ['animFilter','partFilter']) {
      const input = $(id);
      if (input?.value) {
        input.value = '';
        input.dispatchEvent(new Event('input', { bubbles: true }));
      }
    }
    refreshLive2dDots();
    // Live2D 刚挂载时顶点还没算好，采样会为空，稍后再补两轮
    if (eng.type === 'live2d') {
      for (const delay of [700, 1800]) {
        setTimeout(() => {
          if (state.eng !== eng) return;
          if (live2dDots.length) return;
          refreshLive2dDots();
          syncHitAreaVisibility();
        }, delay);
      }
    }
    // 场景矩形互动立绘：按 prefab 找到点位表，点击时按矩形命中取 audioId
    crossCoreHit = null;
    if (eng.type === 'spine' && typeof eng.hitAt === 'function' && item.packHasHitMap !== false) {
      void loadCrossCoreInteractionModel(sourceId, item)
        .then((result) => {
          if (state.eng !== eng || state.current !== item) return;
          crossCoreActiveRole = result?.areas[0]?.role || 1;
          crossCoreHit = result && { ...result, initialRole: crossCoreActiveRole };
          syncCrossCoreRoleSelector();
          syncHitAreaVisibility();
          renderVoiceClipList();
        })
        .catch(() => {});
    }
    document.querySelectorAll('.mod-model.active').forEach((n) => n.classList.remove('active'));
    const activeCard = document.querySelector(`.mod-model[data-id="${CSS.escape(item.id)}"]`);
    if (activeCard) activeCard.classList.add('active');
    K.setWorkspaceSelection?.(item.id);
    Object.assign(view, { zoom: 1, x: 0, y: 0, playing: true, speed: 1 });
    if (eng.setTools && ui?.tools) eng.setTools(ui.tools);
    ui?.tools?.sync?.();
    for (const id of ['zIn', 'zOut', 'zPct']) { const b = $(id); if (b) b.disabled = false; }
    if ($('skinSelect') && Array.isArray(eng.skins)) {
      $('skinSelect').replaceChildren(...eng.skins.map((n) => new Option(n, n)));
      if ($('skinRow')) $('skinRow').hidden = eng.skins.length < 2;
      $('skinSelect').onchange = () => eng.skin($('skinSelect').value);
    }
    zoom(1);
    syncDualFormButton();
    renderInteractPanel();
    syncHitAreaVisibility();
    K.navigation.changed?.();
    showGrid(false);
    K.stageEffects?.resetForModel?.();
    // 每个模型独立保存滤镜/特效模板（键：packId::模型 id）
    K.stageEffects?.setModelKey?.(`${sourceId}::${item.id}`);
    K.stageEffects?.setActiveEngine?.(eng);
    syncCutscenePlayControls(eng, { autoPlay: true });
    if (eng.isCutsceneScene && eng.sceneData) {
      K.stageEffects?.applyConfig?.(eng.sceneData, 'scene.json');
    }
    // 资源包自带视觉配置优先应用，随后恢复用户为该模型保存的滤镜模板（用户微调覆盖包默认）
    const effectsKey = `${sourceId}::${item.id}`;
    const visualConfigReady = K.stageEffects?.loadConfigForPath
      ? K.stageEffects.loadConfigForPath({ packId: sourceId, item, signal: ac.signal, preloadedSceneData: eng.sceneData,
          configUrls: state.visualConfigUrls?.get(sourceId) })
      : Promise.resolve(null);
    void Promise.resolve(visualConfigReady).then(() => {
      // 模型加载期间已切换到别的资源时不恢复旧模板
      if ((K.stageEffects?.getModelKey?.() || '') !== effectsKey) return;
      try { K.stageEffects?.restoreModelState?.(); } catch { /* noop */ }
    });
    K.stageEffects?.updateLayout?.();
    reportLoadProgress(previewSeq, '正在准备首帧画面…');
    eng.render(0, view);
    // 新引擎已画出第一帧，再撤掉加载预览，避免露底闪屏
    try { loadingPreview?.ready?.(previewSeq); } catch (e) { /* noop */ }
    ui?.refreshAnimations?.();
    ensureRenderLoop();
    tryPlayOpeningMotion(eng);
    void syncCurrentModelVoices();
    setStatus(`${modelLabel(item)} · ${(eng.animations || []).length} 个动作`);
    historyUI?.viewed(item);
  } catch (err) {
    const reason = (err && err.message) ? String(err.message).trim() : String(err || '').trim();
    setStatus(`加载失败：${reason || '未知错误'}`);
    try { loadingPreview?.cancel?.(); } catch (e) { /* noop */ }
    const brief = reason ? (reason.length > 88 ? reason.slice(0, 88) + '…' : reason) : '';
    K.toast?.(brief ? `打开失败：${brief}` : '打开失败，请检查模型文件是否完整', 'err');
    if (!silentNav) console.error(err);
  }
}

/* ---------- 上一项 / 下一项 ---------- */

async function stepModel(dir) {
  const list = state.filtered.length ? state.filtered : state.items;
  if (!list.length) return;
  let idx = state.current ? list.findIndex((x) => x.id === state.current.id) : -1;
  // After a search the current model can be outside the results.
  if (idx < 0) idx = dir >= 0 ? -1 : 0;
  const next = (idx + (dir >= 0 ? 1 : -1) + list.length) % list.length;
  await openModel(list[next], { silentNav: true });
}

/* ---------- 网格渲染 ---------- */

// 只替换扫描器生成的文件夹名，保留用户改名及引擎查找用的原始 ID。
function modelLabel(it) {
  const folder = String(it.dir || '').split('/').pop();
  const stem = String(it.entry || '').split('/').pop().replace(/(?:\.model3?)?\.(?:json|skel|moc3?)$/i, '');
  return it.packTitle && (it.name === folder || it.name === stem || !it.name) ? it.packTitle : it.name || it.id;
}

const catalogNames = new Intl.Collator('zh-CN', {numeric: true});
function computeFiltered() {
  const kw = state.keyword.trim().toLowerCase();
  const tf = String(state.typeFilter || 'all');
  const list = state.items.filter((it) => {
    if (tf === 'favorite' && !historyUI?.starred(it)) return false;
    if (tf === 'live2d' && String(it.type || '').toLowerCase() !== 'live2d') return false;
    if (tf === 'spine' && String(it.type || '').toLowerCase() === 'live2d') return false;
    if (tf === 'voice' && itemVoiceCount(it) === 0) return false;
    if (!kw) return true;
    const hay = `${modelLabel(it)} ${it.name || ''} ${it.id || ''} ${it.dir || ''} ${it.type || ''}`.toLowerCase();
    return hay.includes(kw);
  });
  // 排序（替代原来的「按文件类型分类」筛选）
  const sort = String(state.sort || 'default');
  if (sort === 'name-asc' || sort === 'name-desc') {
    const dir = sort === 'name-asc' ? 1 : -1;
    // Avoid splitting paths and invoking the collation constructor for every comparison.
    const labels = new Map(list.map(it => [it, modelLabel(it)]));
    list.sort((a, b) => dir * catalogNames.compare(labels.get(a), labels.get(b)));
  } else if (sort === 'dir') {
    list.sort((a, b) => catalogNames.compare(a.dir || '', b.dir || '') || catalogNames.compare(a.name || '', b.name || ''));
  }
  state.filtered = list;
}

function badge(type) {
  const isL2d = String(type || '').toLowerCase() === 'live2d';
  return isL2d
    ? '<svg viewBox="0 0 48 48" width="48" height="48" aria-hidden="true"><circle cx="24" cy="24" r="18" fill="none" stroke="#58a6ff" stroke-width="3"/><path d="M14 28c4-8 8-8 12 0s8 8 12 0" fill="none" stroke="#58a6ff" stroke-width="3" stroke-linecap="round"/></svg>'
    : '<svg viewBox="0 0 48 48" width="48" height="48" aria-hidden="true"><path d="M24 8v32M8 24h32M13 13l22 22M35 13L13 35" stroke="#7ee787" stroke-width="3" stroke-linecap="round" fill="none"/></svg>';
}

const RENAME_SVG = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 20h9"/><path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4L16.5 3.5Z"/></svg>';
const VOICE_SVG = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M11 5 6 9H3v6h3l5 4V5Z"/><path d="M15.5 8.5a5 5 0 0 1 0 7"/></svg>';

const ENGINE_LABELS = {
  'spine-multistage': '互动模式 1',
  'live2d-interactive': '互动模式 2',
  'scene-interactive': '互动模式 3',
};

function syncPackTypeFilterBar() {
  const wrap = document.querySelector('#gridView .pack-wrap');
  const head = wrap?.querySelector('.pack-head');
  if (!wrap || !head) return;
  let bar = $('packTypeFilter');
  if (!bar) {
    bar = document.createElement('div');
    bar.id = 'packTypeFilter';
    bar.className = 'pv-type-filter';
    bar.setAttribute('role', 'tablist');
    bar.setAttribute('aria-label', '按资源类型筛选');
    bar.addEventListener('click', (e) => {
      const btn = e.target.closest('button[data-type-filter]');
      if (!btn) return;
      state.typeFilter = btn.dataset.typeFilter || 'all';
      state.page = 0;
      renderGrid();
    });
    head.insertAdjacentElement('afterend', bar);
  }
  const allCount = state.items.length;
  let l2dCount = 0, voiceCount = 0, favoriteCount = 0;
  for (const item of state.items) {
    if (String(item.type || '').toLowerCase() === 'live2d') ++l2dCount;
    if (itemVoiceCount(item) !== 0) ++voiceCount;
    if (historyUI?.starred(item)) ++favoriteCount;
  }
  const spineCount = allCount - l2dCount;
  if (state.typeFilter === 'favorite' && !favoriteCount) state.typeFilter = 'all';
  bar.hidden = allCount < 2;
  if (bar.hidden || (state.typeFilter === 'voice' && !voiceCount) ||
      (state.typeFilter === 'live2d' && !l2dCount) || (state.typeFilter === 'spine' && !spineCount)) state.typeFilter = 'all';
  if (bar.hidden) return;
  const cur = String(state.typeFilter || 'all');
  const pills = [
    { id: 'all', label: '全部', count: allCount },
    ...(favoriteCount ? [{ id: 'favorite', label: '收藏', count: favoriteCount }] : []),
    ...(spineCount > 0 ? [{ id: 'spine', label: 'Spine', count: spineCount }] : []),
    ...(l2dCount > 0 ? [{ id: 'live2d', label: 'Live2D', count: l2dCount }] : []),
    ...(voiceCount > 0 ? [{ id: 'voice', label: '含语音', count: voiceCount }] : []),
  ];
  const key = [cur, allCount, favoriteCount, spineCount, l2dCount, voiceCount].join('/');
  if (bar.dataset.filterState === key) return;
  bar.dataset.filterState = key;
  bar.innerHTML = pills.map(p =>
    `<button type="button" role="tab" class="pv-filter-pill${cur === p.id ? ' is-active' : ''}" data-type-filter="${p.id}" aria-selected="${cur === p.id}">${p.label}<span>${p.count}</span></button>`
  ).join('');
}

function renderGrid() {
  syncPackTypeFilterBar();
  computeFiltered();
  // Keep cross-page selections, but never act on a model excluded by the
  // current search, type filter, or a catalog refresh.
  if (state.catalogEdit && state.editSelected.size) {
    const matching = new Set(state.filtered.map(it => it.id));
    for (const id of state.editSelected) if (!matching.has(id)) state.editSelected.delete(id);
  }
  const total = state.filtered.length;
  const pages = Math.max(1, Math.ceil(total / PAGE_SIZE));
  if (state.page >= pages) state.page = pages - 1;
  if (state.page < 0) state.page = 0;
  const slice = state.filtered.slice(state.page * PAGE_SIZE, (state.page + 1) * PAGE_SIZE);

  const draggable = state.catalogEdit && canArrangeCatalog();
  const grid = $('modList');
  if (grid) {
    grid.innerHTML = slice.map((it) => {
      const isL2d = String(it.type || '').toLowerCase() === 'live2d';
      const typeLabel = isL2d ? 'Live2D' : 'Spine';
      const typeBadge = `<span class="pack-card-type-badge ${isL2d ? 'is-live2d' : 'is-spine'}">${typeLabel}</span>`;
      const thumb = it.thumbUrl
        ? `<img src="${esc(thumbSrc(it.thumbUrl))}" alt="">`
        : badge(it.type);
      const activeCls = state.current && state.current.id === it.id ? ' active' : '';
      const editCls = (state.catalogEdit ? ' is-editing' : '') +
        (state.editSelected.has(it.id) ? ' is-selected' : '') +
        (it.__moved ? ' is-moved' : '');
      const vCount = itemVoiceCount(it);
      const voiceBadge = vCount > 0
        ? `<span class="pack-card-voice-badge" title="已连接 ${vCount} 条语音">♪ ${vCount}</span>`
        : (vCount < 0 ? `<span class="pack-card-voice-badge is-api" title="已绑定语音接口">♪ 接口</span>` : '');
      return `<div class="pack-card mod-model${activeCls}${editCls}" role="button" tabindex="0" draggable="${draggable}" style="--card-glow:${esc(state.packInfo?.accent || '#d89057')}" data-id="${esc(it.id)}" data-model="${esc(it.id)}" data-display-name="${esc(modelLabel(it))}" title="${esc(modelLabel(it))}" aria-label="${esc(modelLabel(it))}"${state.catalogEdit ? ' aria-pressed="' + state.editSelected.has(it.id) + '"' : ''}>
        <span class="pack-card-thumb ph">${thumb}${typeBadge}${voiceBadge}</span>
        <div class="pack-card-tools">
          <button class="pack-card-tool pack-card-voice${vCount !== 0 ? ' is-bound' : ''}" type="button" data-voice="${esc(it.id)}" title="语音导入与接口连接" aria-label="语音导入与接口连接">${VOICE_SVG}</button>
          <button class="pack-card-tool pack-card-rename" type="button" data-rename="${esc(it.id)}" title="重命名" aria-label="重命名">${RENAME_SVG}</button>
        </div>
        <span class="pack-card-name mod-name">${esc(modelLabel(it))}</span>
        <span class="resource-detail" hidden>${typeLabel}</span>
      </div>`;
    }).join('');
  }

  const empty = $('packEmpty');
  if (empty) {
    $('gridView').classList.toggle('ah-new-library', !state.items.length && !state.folderIds?.length);
    empty.hidden = total !== 0;
    empty.textContent = state.items.length ? '没有匹配的角色，试试其他关键词' :
      state.missingFolders?.length ? '资源文件夹不可用，请检查原路径' : state.folderIds?.length ? '未找到可显示的模型，请检查资源包或恢复已移除的项目' : '还没有模型';
    if (!total && state.items.length) {
      const clear = document.createElement('button');
      clear.type = 'button';
      clear.textContent = '清空搜索和筛选';
      clear.onclick = () => {
        $('modSearch').value = state.keyword = '';
        $('modSearch').closest('.pv-search-wrap')?.classList.remove('has-query');
        state.page = 0;
        state.typeFilter = 'all';
        renderGrid();
      };
      empty.append(clear);
    }
    if (!total && !state.items.length && !state.folderIds?.length) {
      const add = document.createElement('button');
      add.textContent = '导入资源'; add.onclick = () => $('btnImportMore')?.click();
      empty.append(add);
    }
  }
  if (state.missingFolders?.length) setStatus('文件夹不可用：' + state.missingFolders.join('、'));
  renderPager(pages);
  updateMeta();
  historyUI?.rendered(slice);
  if (state.catalogEdit) updateCatalogEditBar();
  K.registerLibraryPage?.(state.filtered, state.page + 1, PAGE_SIZE, (nextPage) => {
    state.page = Math.max(0, nextPage - 1);
    renderGrid();
  });
}

function renderPager(pages) {
  const pager = $('packPager');
  if (!pager) return;
  if (pages <= 1) { pager.innerHTML = ''; return; }
  const btn = (p, label, disabled, active) =>
    `<button type="button" data-page="${p}"${disabled ? ' disabled' : ''}${active ? ' class="active"' : ''}>${label}</button>`;
  const parts = [
    btn(state.page - 1, '‹', state.page <= 0, false),
    `<span class="pack-pager-info">${state.page + 1} / ${pages}</span>`,
    btn(state.page + 1, '›', state.page >= pages - 1, false),
  ];
  pager.innerHTML = parts.join('');
}

function updateMeta() {
  if ($('packMeta')) {
    const hasFilter = state.keyword || (state.typeFilter && state.typeFilter !== 'all');
    $('packMeta').textContent = hasFilter
      ? `显示 ${state.filtered.length} / ${state.items.length} 个模型`
      : `共 ${state.items.length} 个模型`;
  }
}

let renamingItem = null;
let cropState = null;

function disposeCropState() {
  if (cropState?.url) {
    try { URL.revokeObjectURL(cropState.url); } catch { /* noop */ }
  }
  cropState = null;
  const panel = $('renameCropPanel');
  if (panel) panel.hidden = true;
}

function getCropSourceSize(src) {
  return {
    w: Math.max(1, src.naturalWidth || src.width || 1),
    h: Math.max(1, src.naturalHeight || src.height || 1),
  };
}

function clampCropOffset(st) {
  if (!st) return;
  const cw = 512, ch = 320;
  const { w, h } = getCropSourceSize(st.img);
  const baseScale = Math.max(cw / w, ch / h);
  const scale = baseScale * st.zoom;
  const drawW = w * scale;
  const drawH = h * scale;
  const maxX = Math.max(0, (drawW - cw) / 2);
  const maxY = Math.max(0, (drawH - ch) / 2);
  st.ox = Math.min(maxX, Math.max(-maxX, st.ox));
  st.oy = Math.min(maxY, Math.max(-maxY, st.oy));
}

function drawCropCanvas() {
  const canvas = $('renameCropCanvas');
  if (!canvas || !cropState) return;
  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  const cw = canvas.width, ch = canvas.height;
  clampCropOffset(cropState);
  const { w, h } = getCropSourceSize(cropState.img);
  const baseScale = Math.max(cw / w, ch / h);
  const scale = baseScale * cropState.zoom;
  const drawW = w * scale;
  const drawH = h * scale;
  const dx = (cw - drawW) / 2 + cropState.ox;
  const dy = (ch - drawH) / 2 + cropState.oy;
  ctx.clearRect(0, 0, cw, ch);
  ctx.fillStyle = '#0b0d11';
  ctx.fillRect(0, 0, cw, ch);
  ctx.drawImage(cropState.img, dx, dy, drawW, drawH);
}

function setRenameThumbPreview(item) {
  const box = $('renameThumbPreview');
  if (!box) return;
  if (item?.hasThumb && item?.thumbUrl) {
    box.innerHTML = `<img src="${esc(thumbSrc(item.thumbUrl))}" alt="" style="width:100%;height:100%;object-fit:cover;">`;
  } else {
    box.textContent = '无图';
  }
}

function openRenameDialog(item) {
  const dlg = $('renameDialog');
  const inp = $('renameInput');
  if (!dlg || !inp || !item) return;
  disposeCropState();
  renamingItem = item;
  inp.value = item.name || item.id || '';
  setRenameThumbPreview(item);
  const hint = $('renameThumbHint');
  if (hint) hint.textContent = '支持 PNG / JPG / WebP，可拖动缩放裁切';
  const fileInp = $('renameThumbInput');
  if (fileInp) fileInp.value = '';
  openDialog(dlg);
  window.setTimeout(() => { inp.focus(); inp.select(); }, 30);
}

async function openCropperForModel(item) {
  if (!item) return;
  const { bundle, model } = await fetchModelBundle(item);
  const capSize = Math.max(OFFSCREEN_W, 720);
  const off = document.createElement('canvas');
  off.width = capSize;
  off.height = capSize;
  off.style.cssText = `position:fixed;left:0;top:0;width:${capSize}px;height:${capSize}px;opacity:0.001;pointer-events:none;z-index:-1;`;
  document.body.appendChild(off);
  let eng = null;
  try {
    const ac = new AbortController();
    const type = String(model.type || item.type || '').toLowerCase();
    eng = type === 'live2d' || type === 'live2d-model'
      ? await loadLive2D(bundle, model, off, ac.signal, () => {})
      : await loadSpine(bundle, model, off, ac.signal, () => {});
    const opt = { zoom: 0.96, x: 0, y: 0, playing: true, speed: 1 };
    eng.render(0.4, opt);
    eng.render(0.4, opt);
    eng.render(0.4, opt);
    const snap = document.createElement('canvas');
    snap.width = capSize;
    snap.height = capSize;
    const sctx = snap.getContext('2d');
    if (!sctx) throw new Error('浏览器不支持画布截取');
    sctx.fillStyle = '#0b0d11';
    sctx.fillRect(0, 0, capSize, capSize);
    sctx.drawImage(off, 0, 0, capSize, capSize);
    disposeCropState();
    cropState = { url: null, img: snap, zoom: 1, ox: 0, oy: 0 };
    const zoomInp = $('renameCropZoom');
    const zoomText = $('renameCropZoomText');
    if (zoomInp) zoomInp.value = '1';
    if (zoomText) zoomText.textContent = '1.0×';
    const panel = $('renameCropPanel');
    if (panel) panel.hidden = false;
    drawCropCanvas();
  } finally {
    if (eng) { try { eng.dispose(); } catch { /* noop */ } }
    try { bundle.dispose && bundle.dispose(); } catch { /* noop */ }
    off.remove();
  }
}

async function openCropperForFile(file) {
  const url = URL.createObjectURL(file);
  const img = await new Promise((resolve, reject) => {
    const el = new Image();
    el.onload = () => resolve(el);
    el.onerror = () => {
      try { URL.revokeObjectURL(url); } catch {}
      reject(new Error('无法读取该图片'));
    };
    el.src = url;
  });
  disposeCropState();
  cropState = { url, img, zoom: 1, ox: 0, oy: 0 };
  const zoomInp = $('renameCropZoom');
  const zoomText = $('renameCropZoomText');
  if (zoomInp) zoomInp.value = '1';
  if (zoomText) zoomText.textContent = '1.0×';
  const panel = $('renameCropPanel');
  if (panel) panel.hidden = false;
  drawCropCanvas();
}

async function uploadCroppedThumb(item) {
  const canvas = $('renameCropCanvas');
  if (!item || !canvas || !cropState) return;
  drawCropCanvas();
  const blob = await new Promise((resolve) => {
    try { canvas.toBlob((b) => resolve(b), 'image/webp', 0.88); } catch { resolve(null); }
  }) || await new Promise((resolve) => {
    try { canvas.toBlob((b) => resolve(b), 'image/png'); } catch { resolve(null); }
  });
  if (!blob) throw new Error('图片转换失败');
  const packId = item.__packId || state.packId;
  const modelId = item.__sourceModelId || item.id;
  const res = await fetch(
    `/__packs/${encodeURIComponent(packId)}/thumbs/${encodeURIComponent(modelId)}`,
    { method: 'POST', headers: { 'Content-Type': blob.type || 'image/webp' }, body: blob }
  );
  if (!res.ok) throw new Error(`上传失败 HTTP ${res.status}`);
  item.hasThumb = true;
  if (typeof item.thumbUrl === 'string' && item.thumbUrl.startsWith('blob:')) {
    try { URL.revokeObjectURL(item.thumbUrl); } catch { /* noop */ }
  }
  item.thumbUrl = (typeof URL !== 'undefined' && URL.createObjectURL)
    ? URL.createObjectURL(blob)
    : `/__packs/${encodeURIComponent(packId)}/thumbs/${encodeURIComponent(modelId)}.webp?t=${Date.now()}`;
  if (item.__moved) markMovedThumbDone(item);
  refreshCard(item);
  setRenameThumbPreview(item);
  disposeCropState();
  setStatus('裁切缩略图已更新');
}

/* ---------- 离屏缩略图生成 ---------- */

async function genThumbs(options = {}) {
  if (state.thumbJob) return;
  const scope = options.items?.length ? options.items : state.items;
  const pending = scope.filter((x) => !x.hasThumb && (options.forceAll || !x.thumbUrl));
  let targets = pending;
  if (!pending.length) {
    if (!options.forceAll) { setStatus('所有资源都已有缩略图'); return; }
    const ok = window.confirm(`这 ${scope.length} 项已有缩略图。重新生成会替换当前缩略图，是否继续？`);
    if (!ok) return;
    targets = scope.slice();
  }
  if (!targets.length) return;

  state.thumbJob = true;
  state.thumbAbort = false;
  updateCatalogEditBar();
  showEl('thumbProgressWrap', true);

  const off = document.createElement('canvas');
  off.width = OFFSCREEN_W;
  off.height = OFFSCREEN_H;
  off.style.cssText = 'position:fixed;left:-9999px;top:-9999px;width:360px;height:360px;pointer-events:none;';
  document.body.appendChild(off);

  let done = 0;
  let okCount = 0;
  for (const item of targets) {
    if (state.thumbAbort) break;
    try {
      await genOneThumb(off, item);
      item.hasThumb = true;
      okCount += 1;
      refreshCard(item);
    } catch (err) {
      console.warn('缩略图失败', item.id, err);
    }
    done += 1;
    updateProgress(done, targets.length);
  }

  off.remove();
  state.thumbJob = false;
  updateCatalogEditBar();
  if (!state.thumbAbort) {
    updateProgress(targets.length, targets.length);
  }
  if (!state.current && !state.loading) setStatus(state.thumbAbort ? `已取消（完成 ${okCount}）` : `缩略图生成完成（${okCount}）`);
  updateMeta();
  window.setTimeout(() => {
    if (!state.thumbJob) showEl('thumbProgressWrap', false);
  }, 1400);
  if (state.catalogEdit) updateCatalogEditBar();
}

async function genOneThumb(_unused, item) {
  const { bundle, model } = await fetchModelBundle(item);
  // 必须放在真实视口 (0,0) 内以保证 runtimes.mjs 中 getBoundingClientRect() 取景居中不偏心
  const off = document.createElement('canvas');
  off.width = OFFSCREEN_W;
  off.height = OFFSCREEN_H;
  off.style.cssText = `position:fixed;left:0;top:0;width:${OFFSCREEN_W}px;height:${OFFSCREEN_H}px;opacity:0.001;pointer-events:none;z-index:-1;`;
  document.body.appendChild(off);
  let eng = null;
  try {
    const ac = new AbortController();
    const type = String(model.type || item.type || '').toLowerCase();
    eng = type === 'live2d' || type === 'live2d-model'
      ? await loadLive2D(bundle, model, off, ac.signal, () => {})
      : await loadSpine(bundle, model, off, ac.signal, () => {});
    // 推进 3 帧（~1.2s），让带渐显入场的 Live2D（如 aersasi_3）完整显现
    const opt = { zoom: 0.96, x: 0, y: 0, playing: true, speed: 1 };
    eng.render(0.4, opt);
    eng.render(0.4, opt);
    eng.render(0.4, opt);

    // 将 WebGL 画面拷入 2D 画布，使用「去黑框 + 百分位去离散粒子」边界检测，精准锁定角色主体
    const probe = document.createElement('canvas');
    probe.width = OFFSCREEN_W;
    probe.height = OFFSCREEN_H;
    const pctx = probe.getContext('2d', { willReadFrequently: true });
    pctx.drawImage(off, 0, 0, OFFSCREEN_W, OFFSCREEN_H);

    const xs = [];
    const ys = [];
    const fallbackXs = [];
    const fallbackYs = [];
    try {
      const data = pctx.getImageData(0, 0, OFFSCREEN_W, OFFSCREEN_H).data;
      for (let y = 0; y < OFFSCREEN_H; y += 3) {
        const rowOff = y * OFFSCREEN_W * 4;
        for (let x = 0; x < OFFSCREEN_W; x += 3) {
          const i = rowOff + x * 4;
          const a = data[i + 3];
          if (a > 24) {
            fallbackXs.push(x);
            fallbackYs.push(y);
            // 排除外围纯黑遮罩框（如 BK/FR 黑框），只统计真正有色彩/亮度的画面像素
            if (data[i] > 16 || data[i + 1] > 16 || data[i + 2] > 16) {
              xs.push(x);
              ys.push(y);
            }
          }
        }
      }
    } catch {}

    const useXs = xs.length > 40 ? xs : fallbackXs;
    const useYs = ys.length > 40 ? ys : fallbackYs;
    let sx = 0, sy = 0, sw = OFFSCREEN_W, sh = OFFSCREEN_H;
    if (useXs.length > 20) {
      useXs.sort((a, b) => a - b);
      useYs.sort((a, b) => a - b);
      // 去掉 2% 边缘离散星光粒子，精准框住人物主体
      const pLo = Math.floor(useXs.length * 0.02);
      const pHi = Math.min(useXs.length - 1, Math.floor(useXs.length * 0.98));
      const minX = useXs[pLo];
      const maxX = useXs[pHi];
      const minY = useYs[pLo];
      const maxY = useYs[pHi];
      if (maxX > minX + 16 && maxY > minY + 16) {
        const padX = Math.round((maxX - minX) * 0.04);
        const padY = Math.round((maxY - minY) * 0.04);
        sx = Math.max(0, minX - padX);
        sy = Math.max(0, minY - padY);
        sw = Math.min(OFFSCREEN_W - sx, (maxX - minX) + padX * 2);
        sh = Math.min(OFFSCREEN_H - sy, (maxY - minY) + padY * 2);
      }
    }

    // 计算 16:10 构图：横图/CG 居中 cover 填满；竖版立绘（如 NIKKE/Live2D 角色）顶部贴齐保住头部与上半身，避免切头
    const targetRatio = THUMB_W / THUMB_H;
    const srcRatio = sw / sh;
    const out = document.createElement('canvas');
    out.width = THUMB_W;
    out.height = THUMB_H;
    const octx = out.getContext('2d');
    octx.fillStyle = '#181a1f';
    octx.fillRect(0, 0, THUMB_W, THUMB_H);

    if (srcRatio >= targetRatio) {
      // 宽图：居中 cover 填满
      const cw = sh * targetRatio;
      const cx = sx + (sw - cw) * 0.5;
      octx.drawImage(probe, cx, sy, cw, sh, 0, 0, THUMB_W, THUMB_H);
    } else if (srcRatio >= 0.72) {
      // 接近方形/半身立绘：顶部留 2% 呼吸感保住头顶，cover 填满
      const ch = sw / targetRatio;
      const cy = sy + Math.max(0, (sh - ch) * 0.02);
      octx.drawImage(probe, sx, cy, sw, ch, 0, 0, THUMB_W, THUMB_H);
    } else {
      // 超高瘦全身立绘：按高度 62% 截取上半身（保住头顶与完整上半身）并水平居中，防止过度放大裁碎
      const ch = sh * 0.62;
      const cw = ch * targetRatio;
      const cx = sx + (sw - cw) * 0.5;
      octx.drawImage(probe, cx, sy, cw, ch, 0, 0, THUMB_W, THUMB_H);
    }

    const blob = await new Promise((resolve) => {
      try { out.toBlob((b) => resolve(b), 'image/webp', 0.88); } catch { resolve(null); }
    });
    if (!blob) throw new Error('toBlob 失败');
    const res = await fetch(
      `/__packs/${encodeURIComponent(item.__packId || state.packId)}/thumbs/${encodeURIComponent(item.__sourceModelId || item.id)}`,
      { method: 'POST', headers: { 'Content-Type': blob.type || 'image/webp' }, body: blob }
    );
    if (!res.ok) throw new Error(`上传失败 HTTP ${res.status}`);
    item.thumbUrl = (typeof URL !== 'undefined' && URL.createObjectURL) ? URL.createObjectURL(blob) : `/__packs/${encodeURIComponent(item.__packId || state.packId)}/thumbs/${encodeURIComponent(item.__sourceModelId || item.id)}.webp`;
    // 被移动到当前资源库的资源：记住已经生成过缩略图，刷新后仍显示
    if (item.__moved) markMovedThumbDone(item);
  } finally {
    if (eng) { try { eng.dispose(); } catch { /* noop */ } }
    try { bundle.dispose && bundle.dispose(); } catch { /* noop */ }
    off.remove();
  }
}

function updateProgress(done, total) {
  const bar = $('thumbProgressBar');
  if (bar) { bar.max = total; bar.value = done; }
  if ($('thumbProgressText')) $('thumbProgressText').textContent = `${done} / ${total}`;
}

function refreshCard(item) {
  const card = document.querySelector(`.pack-card[data-id="${CSS.escape(item.id)}"]`);
  if (!card || !item.hasThumb || !item.thumbUrl) return;
  const holder = card.querySelector('.pack-card-thumb');
  if (!holder) return;
  const badges = holder.querySelectorAll('.pack-card-voice-badge,.pack-card-type-badge');
  holder.innerHTML = `<img src="${esc(thumbSrc(item.thumbUrl))}" loading="lazy" alt="">`;
  holder.append(...badges);
}

/* ---------- 网格 / 舞台切换 ---------- */

function showGrid(open) {
  const gv = $('gridView');
  if (!open && state.catalogEdit) setCatalogEdit(false);
  if ($('catalogCommands') && !$('catalogCommands').hidden) {
    $('catalogCommands').hidden = true;
    $('catalogMore')?.setAttribute('aria-expanded','false');
  }
  if (!open && gv?.classList.contains('open')) historyUI?.leave();
  if (gv) gv.classList.toggle('open', open);
  showEl('gridClose', open && !!state.current);
  syncZoomReadout(false);
  if (open) {
    voicePlayer?.stop();
    renderGrid();
    if (state.current) autoGenerateThumbsOnce();
  }
}

/* ---------- 语音交互事件绑定 ---------- */

function bindVoiceEvents() {
  const vp = ensureVoicePlayer();
  const settings = document.querySelector('details.voice-settings');
  const master = document.querySelector('[data-sound-header]');
  if (master && settings) {
    settings.querySelector('summary').after(master);
    const level = $('voiceLevelLabel');
    const updateLevel = () => {
      if (level) level.textContent = !vp.snapshot().enabled ? '角色已静音' : master.querySelector('.site-sound-pct')?.textContent || '';
    };
    updateLevel();
    const unsub = window.ArtHubAudio?.subscribe?.(updateLevel);
    if (unsub) window.addEventListener('pagehide', unsub, {once:true});
  }
  $('chkTapInteract')?.addEventListener('change', syncHitAreaVisibility);
  $('chkShowHitAreas')?.addEventListener('change', () => {
    if (hintModes) {
      const wantOn = !!$('chkShowHitAreas').checked;
      if (wantOn && hintModes.mode === 'off') hintModes.setMode('dots');
      else if (!wantOn && hintModes.mode !== 'off') hintModes.setMode('off');
    } else {
      syncHitAreaVisibility();
    }
  });
  $('chkVoiceEnabled')?.addEventListener('change', (e) => vp.setEnabled(e.target.checked));
  $('chkTapVoice')?.addEventListener('change', (e) => vp.setTapToSpeak(e.target.checked));
  $('voiceVolume')?.addEventListener('input', (e) => vp.setVolume(Number(e.target.value) / 100));
  $('btnVoiceStop')?.addEventListener('click', () => vp.stop());

  $('voiceFilter')?.addEventListener('input', (e) => {
    state.voiceFilter = e.target.value || '';
    renderVoiceClipList();
  });

  $('voiceCatChips')?.addEventListener('click', (e) => {
    const btn = e.target.closest('button[data-vcat]');
    if (!btn) return;
    state.voiceCategory = btn.dataset.vcat || 'all';
    renderVoiceCategoryChips();
    renderVoiceClipList();
  });

  $('voiceClipList')?.addEventListener('click', (e) => {
    const row = e.target.closest('button[data-clip-id]');
    if (!row) return;
    const id = row.dataset.clipId;
    if (vp.activeClipId === id) {
      vp.stop();
      return;
    }
    const clip = (state.currentVoices.clips || []).find((c) => c.id === id);
    if (clip) vp.playClip(clip);
  });

  // 浮动面板里的快捷导入与接口连接
  const panelFileInput = $('voicePanelFileInput');
  const panelFolderInput = $('voicePanelFolderInput');
  $('btnVoiceImportFiles')?.addEventListener('click', () => panelFileInput?.click());
  $('btnVoiceImportFolder')?.addEventListener('click', () => panelFolderInput?.click());
  $('btnVoiceConfig')?.addEventListener('click', () => {
    if (state.current) openVoiceDialog(state.current);
  });

  const handleSingleImport = async (files, targetItem, statusEl) => {
    if (!files || !files.length || !targetItem) return;
    try {
      if (statusEl) statusEl.textContent = '正在一键识别并绑定语音…';
      const res = await smartAutoBindVoices(state.packId, state.items, files, { fallbackModel: targetItem });
      await refreshVoiceMetadata();
      renderGrid();
      if (state.current) await syncCurrentModelVoices();
      const parts = [];
      if (res.audioImportedCount) {
        parts.push(res.audioMatchedModels > 1
          ? `自动识别并绑定 ${res.audioMatchedModels} 个角色（共 ${res.audioImportedCount} 条语音）`
          : `已绑定 ${res.audioImportedCount} 条语音`);
      }
      if (res.manifestUpdatedModels) parts.push(`索引命中 ${res.manifestUpdatedModels} 个角色`);
      const msg = parts.join(' · ') || '语音绑定完成';
      if (statusEl) statusEl.textContent = msg;
      if (voiceDialogTarget && voiceDialogTarget.id === targetItem.id && $('voiceDialog')?.open) {
        await openVoiceDialog(targetItem);
        if (statusEl) statusEl.textContent = msg;
      }
      flashTouchHint(msg);
      K.toast?.(msg, 'ok');
    } catch (err) {
      const msg = (err && err.message) || String(err);
      if (statusEl) statusEl.textContent = '识别失败：' + msg;
      K.toast?.('语音识别失败：' + msg, 'err');
    }
  };

  const bindDropzone = (zoneId, onFiles) => {
    const zone = $(zoneId);
    if (!zone) return;
    const stop = (e) => { e.preventDefault(); e.stopPropagation(); };
    zone.addEventListener('dragenter', (e) => { stop(e); zone.classList.add('is-dragover'); });
    zone.addEventListener('dragover', (e) => { stop(e); zone.classList.add('is-dragover'); });
    zone.addEventListener('dragleave', (e) => { stop(e); zone.classList.remove('is-dragover'); });
    zone.addEventListener('drop', async (e) => {
      stop(e);
      zone.classList.remove('is-dragover');
      const files = e.dataTransfer?.files;
      if (files && files.length) await onFiles(files);
    });
  };
  bindDropzone('voiceDlgDropzone', async (files) => {
    if (voiceDialogTarget) await handleSingleImport(files, voiceDialogTarget, $('voiceDlgStatus'));
  });

  panelFileInput?.addEventListener('change', async () => {
    const files = panelFileInput.files;
    panelFileInput.value = '';
    if (state.current) await handleSingleImport(files, state.current, $('voiceSourceSummary'));
  });
  panelFolderInput?.addEventListener('change', async () => {
    const files = panelFolderInput.files;
    panelFolderInput.value = '';
    if (state.current) await handleSingleImport(files, state.current, $('voiceSourceSummary'));
  });

  // 单资源语音弹窗事件
  const dlgFileInput = $('voiceDlgFileInput');
  const dlgFolderInput = $('voiceDlgFolderInput');
  $('btnDlgPickVoiceFiles')?.addEventListener('click', () => dlgFileInput?.click());
  $('btnDlgPickVoiceFolder')?.addEventListener('click', () => dlgFolderInput?.click());
  dlgFileInput?.addEventListener('change', async () => {
    const files = dlgFileInput.files;
    dlgFileInput.value = '';
    if (voiceDialogTarget) await handleSingleImport(files, voiceDialogTarget, $('voiceDlgStatus'));
  });
  dlgFolderInput?.addEventListener('change', async () => {
    const files = dlgFolderInput.files;
    dlgFolderInput.value = '';
    if (voiceDialogTarget) await handleSingleImport(files, voiceDialogTarget, $('voiceDlgStatus'));
  });

  $('btnCopyVoiceApi')?.addEventListener('click', async () => {
    const val = $('voiceDlgApiPath')?.value || '';
    if (!val) return;
    try {
      await navigator.clipboard.writeText(val);
      if ($('voiceDlgStatus')) $('voiceDlgStatus').textContent = '已复制该资源语音接口地址';
    } catch {
      $('voiceDlgApiPath')?.select();
    }
  });

  $('btnDownloadVoiceTemplate')?.addEventListener('click', () => {
    if (!voiceDialogTarget) return;
    const tpl = buildSampleVoiceManifest(voiceDialogTarget, state.packId);
    downloadJsonFile(`voice-${voiceDialogTarget.id}.json`, tpl);
    if ($('voiceDlgStatus')) $('voiceDlgStatus').textContent = '已导出标准语音接口模板 JSON';
  });

  $('btnClearModelVoice')?.addEventListener('click', async () => {
    if (!voiceDialogTarget) return;
    await deleteVoiceBinding(state.packId, voiceDialogTarget.id);
    await refreshVoiceMetadata();
    renderGrid();
    if (state.current && state.current.id === voiceDialogTarget.id) {
      await syncCurrentModelVoices();
    }
    if ($('voiceEndpointInput')) $('voiceEndpointInput').value = '';
    if ($('voiceSetIdInput')) $('voiceSetIdInput').value = '';
    if ($('voiceBaseUrlInput')) $('voiceBaseUrlInput').value = '';
    if ($('voiceDlgStatus')) $('voiceDlgStatus').textContent = '已清空该资源的自定义语音绑定';
  });

  $('voiceDialogCancel')?.addEventListener('click', () => closeDialog($('voiceDialog')));

  $('voiceDialogForm')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    if (!voiceDialogTarget) return;
    const endpointUrl = ($('voiceEndpointInput')?.value || '').trim();
    const voiceSetId = ($('voiceSetIdInput')?.value || '').trim();
    const baseUrl = ($('voiceBaseUrlInput')?.value || '').trim();
    const saveBtn = $('voiceDialogSave');
    if (saveBtn) saveBtn.disabled = true;
    try {
      await saveVoiceBinding(state.packId, voiceDialogTarget.id, {
        modelName: voiceDialogTarget.name || voiceDialogTarget.id,
        sourceMode: endpointUrl ? 'endpoint' : 'local',
        endpointUrl,
        voiceSetId,
        baseUrl,
      });
      await refreshVoiceMetadata();
      renderGrid();
      if (state.current && state.current.id === voiceDialogTarget.id) {
        await syncCurrentModelVoices();
      }
      closeDialog($('voiceDialog'));
      flashTouchHint('已保存该资源语音接口配置');
    } catch (err) {
      if ($('voiceDlgStatus')) $('voiceDlgStatus').textContent = '保存失败：' + ((err && err.message) || err);
    } finally {
      if (saveBtn) saveBtn.disabled = false;
    }
  });

  // 资源库批量语音适配弹窗事件
  $('btnBatchVoice')?.addEventListener('click', () => openBatchVoiceDialog());
  $('batchVoiceCancel')?.addEventListener('click', () => closeDialog($('batchVoiceDialog')));

  const batchFileInput = $('batchVoiceFileInput');
  const batchFolderInput = $('batchVoiceFolderInput');
  $('btnBatchPickFiles')?.addEventListener('click', () => batchFileInput?.click());
  // 选总文件夹：优先用目录选择器，选完记住这个目录，之后打开资源库自动匹配（含新加的音频）
  $('btnBatchPickFolder')?.addEventListener('click', async () => {
    const statusEl = $('batchVoiceStatus');
    const handle = await pickVoiceDirectory();
    if (!handle) {
      batchFolderInput?.click();
      return;
    }
    try {
      if (statusEl) statusEl.textContent = '正在读取所选文件夹…';
      const entries = await scanVoiceDirectory(handle);
      if (!entries.length) {
        if (statusEl) statusEl.textContent = '这个文件夹里没找到音频文件（支持 MP3 / OGG / WAV / M4A / FLAC）';
        return;
      }
      await rememberVoiceDirectory(state.packId, handle, handle.name);
      const files = await readDirectoryFiles(entries);
      await handleBatchImport(files, handle);
    } catch (err) {
      if (statusEl) statusEl.textContent = '读取文件夹失败：' + ((err && err.message) || err);
    }
  });

  const handleBatchImport = async (files, dirHandle = null) => {
    // 选了总文件夹：直接按路径绑定（不复制音频进 IndexedDB），并记住这个目录
    if (dirHandle) {
      const statusEl = $('batchVoiceStatus');
      try {
        if (statusEl) statusEl.textContent = '正在扫描并匹配整个文件夹…';
        const res = await autoMatchPackVoices(state.packId, state.items, { handle: dirHandle, force: true });
        await refreshVoiceMetadata();
        renderGrid();
        if (state.current) await syncCurrentModelVoices();
        const msg = res.matched
          ? `已自动匹配 ${res.matched} 个角色 / ${res.clips} 条语音（扫描到 ${res.audio} 个音频）`
          : `扫描到 ${res.audio} 个音频，但没有识别出对应角色（建议音频按角色名或编号分目录）`;
        if (statusEl) statusEl.textContent = msg + `；已记住文件夹「${dirHandle.name}」，以后打开资源库自动匹配`;
        K.toast?.(res.matched ? `${msg}，已记住该文件夹` : msg, res.matched ? 'ok' : 'error');
      } catch (err) {
        if (statusEl) statusEl.textContent = '匹配失败：' + ((err && err.message) || err);
      }
      return;
    }
    if (!files || !files.length) return;
    const statusEl = $('batchVoiceStatus');
    try {
      if (statusEl) statusEl.textContent = '正在一键识别并匹配所有角色语音…';
      const res = await smartAutoBindVoices(state.packId, state.items, files);
      await refreshVoiceMetadata();
      renderGrid();
      if (state.current) await syncCurrentModelVoices();
      const parts = [];
      if (res.audioImportedCount) parts.push(`已自动绑定 ${res.audioMatchedModels} 个角色（共 ${res.audioImportedCount} 条语音）`);
      if (res.manifestUpdatedModels) parts.push(`索引命中 ${res.manifestUpdatedModels} 个角色`);
      if (res.unmatchedCount) parts.push(`${res.unmatchedCount} 个未识别文件`);
      const msg = parts.join(' · ') || '已完成一键识别与绑定';
      if (statusEl) statusEl.textContent = msg;
      K.toast?.(msg, 'ok');
    } catch (err) {
      if (statusEl) statusEl.textContent = '识别失败：' + ((err && err.message) || err);
    }
  };
  bindDropzone('batchVoiceDropzone', handleBatchImport);

  batchFileInput?.addEventListener('change', async () => {
    const files = batchFileInput.files;
    batchFileInput.value = '';
    await handleBatchImport(files);
  });
  batchFolderInput?.addEventListener('change', async () => {
    const files = batchFolderInput.files;
    batchFolderInput.value = '';
    await handleBatchImport(files);
  });

  $('batchVoiceForm')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const endpointTemplate = ($('batchVoiceTemplateInput')?.value || '').trim();
    const indexBaseUrl = ($('batchVoiceIndexBaseInput')?.value || '').trim();
    await savePackVoiceConfig(state.packId, { endpointTemplate, indexBaseUrl });
    await refreshVoiceMetadata();
    renderGrid();
    if (state.current) await syncCurrentModelVoices();
    closeDialog($('batchVoiceDialog'));
    flashTouchHint('已保存资源库统一语音接口配置');
  });
}

/* ---------- 事件绑定 ---------- */

function bindEvents() {
  bindVoiceEvents();

  const grid = $('modList');
  if (grid) {
    grid.addEventListener('click', (e) => {
      if (state.catalogEdit) {
        const editCard = e.target.closest('.pack-card');
        if (editCard) {
          const editItem = state.items.find((x) => x.id === editCard.dataset.id);
          toggleEditSelect(editItem);
        }
        return;
      }
      const voiceBtn = e.target.closest('.pack-card-voice');
      if (voiceBtn) {
        e.stopPropagation();
        const item = state.items.find((x) => x.id === voiceBtn.dataset.voice);
        if (item) openVoiceDialog(item);
        return;
      }
      const renameBtn = e.target.closest('.pack-card-rename');
      if (renameBtn) {
        e.stopPropagation();
        const item = state.items.find((x) => x.id === renameBtn.dataset.rename);
        if (item) openRenameDialog(item);
        return;
      }
      const card = e.target.closest('.pack-card');
      if (!card) return;
      const item = state.items.find((x) => x.id === card.dataset.id);
      if (item) openModel(item);
    });
    grid.addEventListener('dragstart', (e) => {
      if (!state.catalogEdit) return;
      if (!canArrangeCatalog()) { e.preventDefault(); return; }
      const card = e.target.closest('.pack-card');
      if (!card) return;
      draggingCatalogId = card.dataset.id;
      card.classList.add('is-dragging');
      try { e.dataTransfer.effectAllowed = 'move'; e.dataTransfer.setData('text/plain', card.dataset.id); } catch {}
    });
    grid.addEventListener('dragend', () => {
      draggingCatalogId = '';
      grid.querySelectorAll('.pack-card.is-dragging, .pack-card.is-drag-over').forEach((node) => {
        node.classList.remove('is-dragging', 'is-drag-over');
      });
    });
    grid.addEventListener('dragover', (e) => {
      if (!state.catalogEdit || !draggingCatalogId) return;
      const card = e.target.closest('.pack-card');
      if (!card || card.dataset.id === draggingCatalogId) return;
      e.preventDefault();
      card.classList.add('is-drag-over');
    });
    grid.addEventListener('dragleave', (e) => {
      const card = e.target.closest('.pack-card');
      if (card) card.classList.remove('is-drag-over');
    });
    grid.addEventListener('drop', (e) => {
      if (!state.catalogEdit || !draggingCatalogId || !canArrangeCatalog()) return;
      const card = e.target.closest('.pack-card');
      if (!card) return;
      e.preventDefault();
      const from = draggingCatalogId || (e.dataTransfer && e.dataTransfer.getData('text/plain'));
      const to = card.dataset.id;
      draggingCatalogId = '';
      grid.querySelectorAll('.pack-card.is-dragging, .pack-card.is-drag-over').forEach((node) => {
        node.classList.remove('is-dragging', 'is-drag-over');
      });
      reorderCatalogByDrag(from, to);
    });
    grid.addEventListener('keydown', (e) => {
      if (e.key !== 'Enter' && e.key !== ' ') return;
      if (e.target.closest('.pack-card-tool')) return;
      const card = e.target.closest('.pack-card');
      if (!card) return;
      e.preventDefault();
      const item = state.items.find((x) => x.id === card.dataset.id);
      if (!item) return;
      if (state.catalogEdit) toggleEditSelect(item);
      else openModel(item);
    });
  }

  // 目录编辑模式按钮（排序 / 移除 / 移动到其它资源库 / 手动生成缩略图）
  const catalogMore = $('catalogMore');
  const commands = $('catalogCommands');
  function showCommands(open, returnFocus = false) {
    if (open) updateCatalogEditBar();
    commands.hidden = !open;
    catalogMore.setAttribute('aria-expanded', String(open));
    if (returnFocus) catalogMore.focus({ preventScroll: true });
  }
  catalogMore.addEventListener('click', () => showCommands(commands.hidden));
  commands.addEventListener('click', event => {
    if (event.target.closest('button:enabled')) showCommands(false, true);
  }, true);
  commands.addEventListener('change', () => showCommands(false, true));
  document.addEventListener('click', event => {
    if (!commands.hidden && !catalogMore.contains(event.target) && !commands.contains(event.target)) showCommands(false);
  }, true);
  document.addEventListener('focusin', event => {
    if (!commands.hidden && !catalogMore.contains(event.target) && !commands.contains(event.target)) showCommands(false);
  });
  $('btnCatalogEdit')?.addEventListener('click', () => setCatalogEdit(!state.catalogEdit));
  const done = document.createElement('button');
  done.id = 'catalogEditDone';
  done.className = 'csb-btn';
  done.type = 'button';
  done.textContent = '完成';
  done.onclick = () => setCatalogEdit(false);
  $('catalogEditBar').querySelector('.csb-actions').append(done);
  $('catalogEditCount').setAttribute('aria-live', 'polite');
  // Space, F, G and model navigation are owned by K.bindStageShortcuts.
  // Here we only resolve local search and the catalog's nested back actions.
  document.addEventListener('keydown', (e) => {
    if (e.defaultPrevented || e.isComposing || e.repeat || e.altKey || e.shiftKey || exporting) return;
    const find = (e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'f';
    if (!find && (e.ctrlKey || e.metaKey || !['Escape', 'g', 'G'].includes(e.key))) return;
    if (document.querySelector('dialog[open], .export-progress, #kPal.open, .part-confirmation, .ctx-menu, .theme-palette, [data-docked-tool]')) return;
    const gridOpen = $('gridView')?.classList.contains('open');
    const moving = $('catalogMoveSheet')?.hidden === false;
    if (!commands.hidden && (find || e.key === 'Escape')) {
      showCommands(false, !find);
      if (!find) { e.stopImmediatePropagation(); e.preventDefault(); return; }
    }
    if (find) {
      if (moving) return;
      e.preventDefault();
      let field;
      if (gridOpen) {
        field = $('modSearch');
        if (!field?.getClientRects().length) $('btnSearchToggle')?.click();
      } else {
        field = document.querySelector('#floatPanel.open .rp-page.on input[type="search"]');
        if (field?.id === 'interActionSearch') {
          field.hidden = false;
          $('action-browser').open = true;
        }
        if (field?.id === 'partFilter' && field.closest('.row')?.hidden) {
          document.querySelector('#floatPanel .parts-search-toggle')?.click();
        }
        if (!field) {
          if ($('playbar')?.classList.contains('collapsed')) $('sitePlayback')?.click();
          field = $('animFilter');
        }
      }
      // A newly opened drawer is displayed by the workspace observer.
      requestAnimationFrame(() => {
        if (!field?.getClientRects().length) return;
        field.focus();
        field.select();
      });
      return;
    }
    if (!gridOpen) {
      if (e.key === 'Escape' && !e.target.matches?.('input[type=search]')) {
        const expanded = document.querySelector('#floatPanel.open .rp-page.on :is(#interaction-more,#action-browser,.voice-settings)[open]');
        if (expanded) {
          e.preventDefault(); e.stopImmediatePropagation();
          expanded.open = false;
          expanded.querySelector('summary')?.focus({preventScroll:true});
          return;
        }
      }
      if (e.key !== 'Escape' || !e.target.matches?.('#animFilter,#partFilter,#voiceFilter,#boneFilter,#interActionSearch')) return;
      e.preventDefault();
      e.stopImmediatePropagation();
      if (e.target.value) {
        e.target.value = '';
        e.target.dispatchEvent(new Event('input', {bubbles: true}));
      } else if (e.target.id === 'interActionSearch') {
        $('action-browser').open = false;
        $('action-browser').querySelector('summary').focus();
      } else if (e.target.id === 'partFilter') {
        const toggle = document.querySelector('#floatPanel .parts-search-toggle');
        toggle?.click();
        toggle?.focus();
      } else if (e.target.closest('#playbar')) $('sitePlaybackClose')?.click();
      else $('panel-close')?.click();
      return;
    }
    if (e.key === 'Escape') {
      if (moving) closeCatalogMoveSheet();
      else if (state.catalogEdit && e.target !== search) setCatalogEdit(false);
      else if (packHeadRight?.classList.contains('search-open') || search?.value || e.target === search) {
        closeSearch();
        search?.blur();
      } else if (state.current) showGrid(false);
      else return;
    } else {
      if (moving || state.catalogEdit || !state.current || e.target.closest?.('input,select,textarea,[contenteditable="true"]')) return;
      showGrid(false);
    }
    e.preventDefault();
    e.stopImmediatePropagation();
  }, true);
  $('catalogEditAll')?.addEventListener('click', () => {
    const page = currentPageItems();
    const remove = page.every(it => state.editSelected.has(it.id));
    for (const it of page) {
      if (remove) state.editSelected.delete(it.id);
      else state.editSelected.add(it.id);
    }
    refreshCatalogSelection();
  });
  $('catalogEditLeft')?.addEventListener('click', () => catalogMoveSelectedStep(-1));
  $('catalogEditRight')?.addEventListener('click', () => catalogMoveSelectedStep(1));
  $('catalogEditDelete')?.addEventListener('click', () => catalogDeleteSelected());
  $('catalogEditMove')?.addEventListener('click', () => catalogMoveSelected());
  $('catalogEditRestore')?.addEventListener('click', () => catalogRestoreHidden());
  $('catalogEditThumbs')?.addEventListener('click', () => {
    if (state.thumbJob) {
      state.thumbAbort = true;
      updateCatalogEditBar();
      return;
    }
    genThumbs({ forceAll: true, items: selectedCatalogItems() }).catch((err) => setStatus('缩略图生成失败：' + ((err && err.message) || err)));
  });
  $('catalogMoveCancel')?.addEventListener('click', () => closeCatalogMoveSheet());
  $('catalogMoveSheet')?.addEventListener('click', (e) => {
    if (e.target === $('catalogMoveSheet')) closeCatalogMoveSheet();
  });
  $('catalogMoveList')?.addEventListener('click', (e) => {
    const target = e.target.closest('button[data-target]');
    if (target) catalogMoveSelected(target.dataset.target);
  });

  const renameDlg = $('renameDialog');
  const renameForm = $('renameForm');
  const renameCancel = $('renameCancel');
  if (renameCancel && renameDlg) {
    renameCancel.addEventListener('click', () => { disposeCropState(); closeDialog(renameDlg); });
  }
  const renameThumbCapture = $('renameThumbCapture');
  const renameThumbPick = $('renameThumbPick');
  const renameThumbInput = $('renameThumbInput');
  const renameCropCanvas = $('renameCropCanvas');
  const renameCropZoom = $('renameCropZoom');
  const renameCropZoomText = $('renameCropZoomText');
  const renameCropReset = $('renameCropReset');
  const renameCropCancel = $('renameCropCancel');
  const renameCropApply = $('renameCropApply');

  if (renameThumbCapture) {
    renameThumbCapture.addEventListener('click', async () => {
      if (!renamingItem) return;
      const hint = $('renameThumbHint');
      renameThumbCapture.disabled = true;
      if (hint) hint.textContent = '正在加载资源画面...';
      try {
        await openCropperForModel(renamingItem);
        if (hint) hint.textContent = '拖动调整取景位置，滑块或滚轮缩放';
      } catch (err) {
        if (hint) hint.textContent = '加载失败：' + ((err && err.message) || err);
        setStatus(`加载资源画面失败：${(err && err.message) || err}`);
      } finally {
        renameThumbCapture.disabled = false;
      }
    });
  }
  if (renameThumbPick && renameThumbInput) {
    renameThumbPick.addEventListener('click', () => renameThumbInput.click());
    renameThumbInput.addEventListener('change', async () => {
      const file = renameThumbInput.files && renameThumbInput.files[0];
      renameThumbInput.value = '';
      if (!file || !renamingItem) return;
      const hint = $('renameThumbHint');
      try {
        await openCropperForFile(file);
        if (hint) hint.textContent = '拖动图片调整位置，滑块或滚轮缩放';
      } catch (err) {
        if (hint) hint.textContent = '读取失败：' + ((err && err.message) || err);
        setStatus(`读取图片失败：${(err && err.message) || err}`);
      }
    });
  }
  if (renameCropZoom) {
    renameCropZoom.addEventListener('input', () => {
      if (!cropState) return;
      cropState.zoom = Math.min(6, Math.max(1, Number(renameCropZoom.value) || 1));
      if (renameCropZoomText) renameCropZoomText.textContent = cropState.zoom.toFixed(1) + '×';
      drawCropCanvas();
    });
  }
  if (renameCropCanvas) {
    let draggingCrop = null;
    renameCropCanvas.addEventListener('pointerdown', (e) => {
      if (!cropState) return;
      draggingCrop = { id: e.pointerId, x: e.clientX, y: e.clientY, ox: cropState.ox, oy: cropState.oy };
      renameCropCanvas.style.cursor = 'grabbing';
      try { renameCropCanvas.setPointerCapture(e.pointerId); } catch { /* noop */ }
    });
    renameCropCanvas.addEventListener('pointermove', (e) => {
      if (!draggingCrop || draggingCrop.id !== e.pointerId || !cropState) return;
      const rect = renameCropCanvas.getBoundingClientRect();
      const sx = renameCropCanvas.width / Math.max(1, rect.width);
      const sy = renameCropCanvas.height / Math.max(1, rect.height);
      cropState.ox = draggingCrop.ox + (e.clientX - draggingCrop.x) * sx;
      cropState.oy = draggingCrop.oy + (e.clientY - draggingCrop.y) * sy;
      drawCropCanvas();
    });
    const endDrag = (e) => {
      if (!draggingCrop || (e && draggingCrop.id !== e.pointerId)) return;
      draggingCrop = null;
      renameCropCanvas.style.cursor = 'grab';
    };
    renameCropCanvas.addEventListener('pointerup', endDrag);
    renameCropCanvas.addEventListener('pointercancel', endDrag);
    renameCropCanvas.addEventListener('wheel', (e) => {
      if (!cropState) return;
      e.preventDefault();
      const next = Math.min(6, Math.max(1, cropState.zoom + (e.deltaY < 0 ? 0.1 : -0.1)));
      cropState.zoom = next;
      if (renameCropZoom) renameCropZoom.value = String(next);
      if (renameCropZoomText) renameCropZoomText.textContent = next.toFixed(1) + '×';
      drawCropCanvas();
    }, { passive: false });
  }
  if (renameCropReset) {
    renameCropReset.addEventListener('click', () => {
      if (!cropState) return;
      cropState.zoom = 1; cropState.ox = 0; cropState.oy = 0;
      if (renameCropZoom) renameCropZoom.value = '1';
      if (renameCropZoomText) renameCropZoomText.textContent = '1.0×';
      drawCropCanvas();
    });
  }
  if (renameCropCancel) {
    renameCropCancel.addEventListener('click', () => {
      disposeCropState();
      const hint = $('renameThumbHint');
      if (hint) hint.textContent = '已取消裁切';
    });
  }
  if (renameCropApply) {
    renameCropApply.addEventListener('click', async () => {
      if (!renamingItem || !cropState) return;
      const hint = $('renameThumbHint');
      renameCropApply.disabled = true;
      if (hint) hint.textContent = '正在裁切并上传...';
      try {
        await uploadCroppedThumb(renamingItem);
        if (hint) hint.textContent = '裁切缩略图已更新';
      } catch (err) {
        if (hint) hint.textContent = '上传失败：' + ((err && err.message) || err);
        setStatus(`上传裁切缩略图失败：${(err && err.message) || err}`);
      } finally {
        renameCropApply.disabled = false;
      }
    });
  }
  if (renameForm && renameDlg) {
    renameForm.addEventListener('submit', async (e) => {
      e.preventDefault();
      if (!renamingItem) return;
      const inp = $('renameInput');
      const nextName = (inp?.value || '').trim();
      if (!nextName) return;
      const saveBtn = $('renameSave');
      if (saveBtn) saveBtn.disabled = true;
      try {
        const res = await fetch('/__packs/rename-model', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ packId: renamingItem.__packId || state.packId, modelId: renamingItem.__sourceModelId || renamingItem.id, name: nextName }),
        });
        const data = await res.json();
        if (!res.ok || !data.ok) throw new Error(data.error || ('HTTP ' + res.status));
        renamingItem.name = nextName;
        renderGrid();
        closeDialog(renameDlg);
      } catch (err) {
        setStatus(`重命名失败：${(err && err.message) || err}`);
      } finally {
        if (saveBtn) saveBtn.disabled = false;
      }
    });
  }

  const importMoreBtn = $('btnImportMore');
  if (importMoreBtn) {
    importMoreBtn.addEventListener('click', () => {
      const eng = state.packInfo?.engine || 'auto';
      if (window.top && typeof window.top.__arthubOpenAddLib === 'function') {
        window.top.__arthubOpenAddLib(eng, (newPack) => {
          if (newPack && newPack.id) {
            window.top.location.href = `../?game=pack-viewer&pack=${encodeURIComponent(newPack.id)}`;
          }
        }, state.packId);
      } else {
        window.top.location.href = '../';
      }
    });
  }
  const pager = $('packPager');
  if (pager) {
    pager.addEventListener('click', (e) => {
      const b = e.target.closest('button[data-page]');
      if (!b || b.disabled) return;
      const p = Number(b.dataset.page);
      if (Number.isFinite(p)) { state.page = p; renderGrid(); }
    });
  }
  const search = $('modSearch');
  if (search) {
    let timer = 0;
    const applySearch = () => {
      if (state.keyword === search.value) return;
      state.keyword = search.value || '';
      state.page = 0;
      renderGrid();
    };
    search.addEventListener('input', () => {
      clearTimeout(timer);
      if (state.catalogEdit) applySearch();
      else timer = setTimeout(applySearch, 160);
    });
  }
  const searchToggle = $('btnSearchToggle');
  const searchClose = $('btnSearchClose');
  if (search) search.addEventListener('input', () => {
    search.closest('.pv-search-wrap')?.classList.toggle('has-query', !!search.value);
  });
  const packHeadRight = document.querySelector('.pack-head-right');
  const closeSearch = () => {
    if (!packHeadRight) return;
    packHeadRight.classList.remove('search-open');
    search?.closest('.pv-search-wrap')?.classList.remove('has-query');
    if (searchToggle) searchToggle.setAttribute('aria-expanded', 'false');
    if (search && search.value) {
      search.value = '';
      state.keyword = '';
      state.page = 0;
      renderGrid();
    }
  };
  if (searchToggle && packHeadRight) {
    searchToggle.addEventListener('click', () => {
      packHeadRight.classList.add('search-open');
      searchToggle.setAttribute('aria-expanded', 'true');
      setTimeout(() => { try { search && search.focus(); } catch {} }, 40);
    });
  }
  if (searchClose) {
    searchClose.addEventListener('click', closeSearch);
  }
  if (search) {
    search.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') closeSearch();
    });
  }
  const sortSelect = $('packSort');
  if (sortSelect) {
    sortSelect.addEventListener('change', () => {
      state.sort = sortSelect.value || 'default';
      state.page = 0;
      renderGrid();
    });
  }
  // 允许在 pack-viewer 顶部栏空白处直接拖动/双击最大化桌面窗口
  const packHead = document.querySelector('.pack-head');
  if (packHead && window.top && window.top.chrome && window.top.chrome.webview) {
    const isCtrl = (t) => !!(t && t.closest && t.closest('button, input, select, a, label'));
    packHead.addEventListener('mousedown', (e) => {
      if (e.button !== 0 || isCtrl(e.target)) return;
      e.preventDefault();
      try { window.top.chrome.webview.postMessage('{"cmd":"drag"}'); } catch {}
    });
    packHead.addEventListener('dblclick', (e) => {
      if (isCtrl(e.target)) return;
      e.preventDefault();
      try { window.top.chrome.webview.postMessage('{"cmd":"maximize"}'); } catch {}
    });
  }

  const back = $('btnBackHome');
  if (back) back.addEventListener('click', () => {
    const home = window.top.document.getElementById('game-switch');
    if (home) home.click();
    else window.top.location.href = '../';
  });

  const rescan = $('btnRescan');
  if (rescan) {
    rescan.addEventListener('click', async () => {
      rescan.disabled = true;
      setStatus('重新扫描目录…');
      try {
        for (const id of state.folderIds) {
          const res = await fetch('/__packs/rescan', {method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({id})});
          if (!res.ok) throw new Error('有文件夹不可用，请检查原路径');
        }
        await loadCatalog();
        renderGrid();
      } catch (err) {
        setStatus(`扫描失败：${(err && err.message) || err}`);
      } finally {
        rescan.disabled = false;
      }
    });
  }

  const openGrid = $('btnOpenGrid');
  if (openGrid) openGrid.addEventListener('click', () => showGrid(true));
  const close = $('gridClose');
  if (close) close.addEventListener('click', () => showGrid(false));

  window.addEventListener('pagehide', () => {
    disposeStage();
    voicePlayer?.dispose();
    if (ui && ui.dispose) { try { ui.dispose(); } catch { /* noop */ } ui = null; }
  });

  // 可选：借助 K.navigation.step 切换
  window.__packViewer = {
    step: (d) => stepModel(d),
    open: (id) => {
      const it = state.items.find((x) => x.id === id);
      if (it) openModel(it);
    },
    openVoice: (id) => {
      const it = state.items.find((x) => x.id === id) || state.current;
      if (it) openVoiceDialog(it);
    },
    // 调试/自动化自检入口（只读快照，不参与业务逻辑）
    getState: () => ({
      packId: state.packId,      packInfo: state.packInfo,
      items: state.items.map((x) => ({ id: x.id, name: x.name, dir: x.dir, type: x.type })),
      current: state.current ? { id: state.current.id, name: state.current.name } : null,
      loading: !!state.loading,
      eng: state.eng || null,
      isCutscene: !!state.eng?.isCutsceneScene,
      sceneData: state.eng?.sceneData || null,
      cutscene: state.eng?.isCutsceneScene ? {
        mode: state.eng.getMode?.(),
        prefabKey: state.eng.getPrefabKey?.(),
        duration: state.eng.getDuration?.(),
        time: state.eng.getTime?.(),
        playback: state.eng.playback?.(),
        audioTimeline: state.eng.getAudioTimeline?.(),
        audio: state.eng.getAudioState?.(),
        layers: state.eng.getLayerDebug?.(),
        animationsDebug: state.eng.getAnimationsDebug?.(),
        warnings: state.eng.warnings || [],
      } : null,
      warnings: state.eng?.warnings || [],
      clips: (state.currentVoices.clips || []).map((c) => ({ id: c.id, name: c.name, title: c.title, kind: c.kind, category: c.category, url: c.url, exact: !!c.exact })),
      sources: state.currentVoices.sources,
      activeClipId: voicePlayer ? voicePlayer.activeClipId : '',
      voiceEnabled: voicePlayer ? voicePlayer.enabled : null,
      stageCanvas: canvas ? { width: canvas.width, height: canvas.height, clientWidth: canvas.clientWidth, clientHeight: canvas.clientHeight } : null,
      index: state.packVoiceCfg ? { name: state.packVoiceCfg.indexFileName || '', hasJson: !!state.packVoiceCfg.indexJson } : null,
    }),
    // 自动化验证用：以固定步长推进过场时间，避免无头浏览器 rAF 帧率过低导致时间轴测不准
    stepCutscene: (seconds = 1, dt = 0.05) => {
      const eng = state.eng;
      if (!eng || !eng.isCutsceneScene || typeof eng.render !== 'function') return null;
      const frames = Math.max(1, Math.ceil(Math.max(0.05, Number(seconds) || 1) / dt));
      for (let i = 0; i < frames; i += 1) {
        try { eng.render(dt, { playing: true, speed: 1, zoom: 1, x: 0, y: 0 }); } catch (e) { /* noop */ }
      }
      return { time: eng.getTime?.(), duration: eng.getDuration?.(), audio: eng.getAudioState?.() };
    },
  };
}

/* ---------- 初始加载 ---------- */

const libsApi = window.ArtHubLibraries;
function sourceItem(item) { return {...item, id: catalogItemModelId(item)}; }
async function loadCatalog() {
  catalogRevision = Date.now();
  // 空资源库：首页「创建本地资源库」只建立容器，不导入任何文件；
  // 目录页依然可以打开，并可通过右上角「导入资源」把资源包放进来。
  const LOCAL_LIBS_KEY = 'arthub.localLibs.v1';
  let localLibraries = [];
  try { localLibraries = JSON.parse(localStorage.getItem(LOCAL_LIBS_KEY) || '[]') || []; } catch { localLibraries = []; }
  const localLib = localLibraries.find((l) => l && l.localId === state.packId) || null;
  const pending = localLib && !localLib.memberPackId;
  if (localLib?.memberPackId) state.packId = localLib.memberPackId;
  const packList = await getJSON('/__packs');
  const list = Array.isArray(packList) ? packList : packList?.packs || packList?.items || [];
  state.allPacks = list;
  state.packList = libsApi.list(list);
  const info = state.packList.find(p => p.id === state.packId) || null;
  state.packInfo = info;
  const nativeItems = [];
  state.missingFolders = [];
  state.catalogs = new Map();
  state.visualConfigUrls = new Map();
  state.folderIds = pending ? [] : libsApi.ids(state.packId);
  const refs = getCatalogLayout(state.packId).moved.map(e => e.sourcePackId);
  for (const id of new Set([...state.folderIds, ...refs])) {
    try {
      const catalog = await getJSON('/__packs/' + encodeURIComponent(id) + '/catalog');
      if (Array.isArray(catalog?.visualConfigs)) {
        state.visualConfigUrls.set(id, new Set(catalog.visualConfigs.map(rel => packFileUrl(id, rel).toLowerCase())));
      }
      let catalogRows = Array.isArray(catalog) ? catalog : catalog?.models || catalog?.items || [];
      if (catalogRows.some(it => /illust_dating\d+_\d+\.skel$/i.test(it.entry || ''))) {
        const fated = await getJSON('../engines/fated/catalog.json').catch(()=>null);
        catalogRows = combineStageModels(catalogRows, fated?.models);
      }
      const models = dedupeCatalogModels(catalogRows);
      const preview = models.length === 1 ? await libsApi.readPreview(id) : null;
      const rows = models.map((it,i) => {
        const modelId = it.id || it.name || String(i);
        const source = preview?.dir === it.dir ? preview : null;
        return {...it, packRoot:source?.root || '', packTitle:source?.name,
          packVoiceCount:source?.voiceCount, packHasHitMap:source?.hasHitMap,
          id: libsApi.key(state.packId,id,modelId), __packId:id, __sourceModelId:modelId,
          type: String(it.type || it.engine || '').toLowerCase().includes('live2d') ? 'live2d' : 'spine',
          hasThumb: !!it.hasThumb, thumbUrl:(it.hasThumb && it.thumbUrl) || source?.cover || null};
      });
      state.catalogs.set(id, rows);
      if (state.folderIds.includes(id)) nativeItems.push(...rows);
    } catch (error) {
      state.missingFolders.push(list.find(p => p.id === id)?.name || id);
    }
  }
  state.items = buildCatalogItems(nativeItems);
  try {
    localStorage.setItem('arthub.recentLibrary',state.packId);
    if (!state.missingFolders.length) localStorage.setItem('arthub.modelCount.v1.' + state.packId, String(state.items.length));
  } catch {}
  await refreshVoiceMetadata();
  if ($('packTitle')) $('packTitle').textContent = (info && (info.name || info.title)) || state.packId || '资源库';
  updateMeta();
  updateCatalogEditBar();
}

/**
 * 同一个资源包里常常同时包含「原始模型目录」和「可运行 demo 副本」，
 * 直接扫描会出现同名模型重复卡片。这里按名称去重，并优先保留原始模型目录。
 */
function catalogDirRank(dir) {
  const d = String(dir || '').replace(/\\/g, '/').toLowerCase();
  if (/^01[_-]?model(\/|$)/.test(d)) return 0;
  if (/^02[_-]?/.test(d)) return 1;
  if (/^03[_-]?/.test(d)) return 2;
  if (/runnable[_-]?demo|\/assets\//.test(d)) return 9;
  return 5;
}

function dedupeCatalogModels(items) {
  const best = new Map();
  (items || []).forEach((it) => {
    const key = String(it.engine || it.type || 'spine').toLowerCase() + '|' + String(it.name || it.id || '').trim().toLowerCase();
    const rank = catalogDirRank(it.dir);
    const prev = best.get(key);
    if (!prev || rank < prev.rank) best.set(key, { rank, item: it });
  });
  const keep = new Set(Array.from(best.values()).map((entry) => entry.item));
  return (items || []).filter((it) => keep.has(it));
}

/* ---------- 目录编辑：排序 / 移除 / 移动到其它资源库 / 手动缩略图 ---------- */
const CATALOG_LAYOUT_KEY = 'arthub.catalogLayout.v1';

function readCatalogLayouts() {
  try {
    const raw = JSON.parse(localStorage.getItem(CATALOG_LAYOUT_KEY) || '{}');
    return raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {};
  } catch {
    return {};
  }
}

function getCatalogLayout(packId) {
  const all = readCatalogLayouts();
  const raw = all[String(packId)] && typeof all[String(packId)] === 'object' ? all[String(packId)] : {};
  return {
    order: Array.isArray(raw.order) ? raw.order.map(String) : [],
    hidden: Array.isArray(raw.hidden) ? raw.hidden.map(String) : [],
    moved: Array.isArray(raw.moved) ? raw.moved.slice() : [],
  };
}

function saveCatalogLayout(packId, layout) {
  try {
    const all = readCatalogLayouts();
    all[String(packId)] = {
      order: (layout.order || []).map(String),
      hidden: (layout.hidden || []).map(String),
      moved: (layout.moved || []).slice(),
    };
    localStorage.setItem(CATALOG_LAYOUT_KEY, JSON.stringify(all));
  } catch { /* noop */ }
}

function serializeCatalogModel(it) {
  return {
    id: it.__sourceModelId || it.id,
    name: it.name,
    dir: it.dir,
    entry: it.entry,
    files: Array.isArray(it.files) ? it.files.slice() : [],
    type: it.type,
    engine: it.engine,
    hasThumb: !!it.hasThumb,
  };
}

function catalogItemPackId(it) { return it.__packId || state.packId; }
function catalogItemModelId(it) { return it.__sourceModelId || it.id; }

function buildCatalogItems(nativeItems) {
  const layout = getCatalogLayout(state.packId);
  const hidden = new Set(layout.hidden);
  const refs = new Set();
  const moved = layout.moved.map((entry) => {
    if (!entry || !entry.model) return null;
    const sourcePackId = String(entry.sourcePackId || '');
    const sourceModelId = String(entry.sourceModelId || entry.model.id || '');
    const refId = String(entry.refId || ('ref-' + sourcePackId + '-' + sourceModelId));
    if (refs.has(refId)) return null;
    refs.add(refId);
    const original = state.catalogs?.get(sourcePackId)?.find(x => String(x.__sourceModelId) === sourceModelId);
    if (!original) return null;
    const hasThumb = original.hasThumb;
    return {
      ...entry.model, ...original,
      id: refId,
      name: original.name || sourceModelId,
      type: String(entry.model.type || entry.model.engine || '').toLowerCase().includes('live2d') ? 'live2d' : 'spine',
      __packId: sourcePackId,
      __sourceModelId: sourceModelId,
      __moved: true,
      hasThumb,
      thumbUrl: original.thumbUrl,
    };
  }).filter(Boolean);
  let items = nativeItems.filter((it) => !hidden.has(String(it.id))).concat(moved);
  if (layout.order.length) {
    const pos = new Map(layout.order.map((id, index) => [id, index]));
    items.sort((a, b) => {
      const ai = pos.has(String(a.id)) ? pos.get(String(a.id)) : 1e9;
      const bi = pos.has(String(b.id)) ? pos.get(String(b.id)) : 1e9;
      return ai - bi;
    });
  }
  state.catalogLayout = layout;
  return items;
}

function markMovedThumbDone(item) {
  try {
    const all = readCatalogLayouts();
    const key = String(state.packId);
    const layout = all[key] || {};
    const moved = Array.isArray(layout.moved) ? layout.moved : [];
    const entry = moved.find((x) => String(x.refId) === String(item.id));
    if (entry) {
      entry.hasThumb = true;
      layout.moved = moved;
      all[key] = layout;
      localStorage.setItem(CATALOG_LAYOUT_KEY, JSON.stringify(all));
    }
  } catch { /* noop */ }
}

function reorderCatalogByDrag(fromId, toId) {
  if (!fromId || !toId || String(fromId) === String(toId)) return;
  const fromIndex = state.items.findIndex((item) => String(item.id) === String(fromId));
  const toIndex = state.items.findIndex((item) => String(item.id) === String(toId));
  if (fromIndex < 0 || toIndex < 0) return;
  const [moved] = state.items.splice(fromIndex, 1);
  state.items.splice(toIndex, 0, moved);
  const layout = getCatalogLayout(state.packId);
  layout.order = state.items.map((item) => String(item.id));
  saveCatalogLayout(state.packId, layout);
  state.catalogLayout = layout;
  const totalPages = Math.max(1, Math.ceil(state.filtered.length / PAGE_SIZE));
  if (state.page >= totalPages) state.page = totalPages - 1;
  renderGrid();
  updateCatalogEditBar();
  setStatus('已调整资源顺序');
}

function currentPageItems() {
  return state.filtered.slice(state.page * PAGE_SIZE, (state.page + 1) * PAGE_SIZE);
}

function canArrangeCatalog() {
  return !state.keyword.trim() && (!state.typeFilter || state.typeFilter === 'all') && state.sort === 'default';
}

function updateCatalogEditBar() {
  const hiddenCount = getCatalogLayout(state.packId).hidden.length;
  if (state.catalogEdit && !state.items.length && !hiddenCount) {
    state.catalogEdit = false;
    state.editSelected.clear();
    $('gridView')?.classList.remove('is-selecting');
    closeCatalogMoveSheet();
  }
  const bar = $('catalogEditBar');
  if (bar) bar.hidden = !state.catalogEdit;
  const btn = $('btnCatalogEdit');
  if (btn) {
    btn.hidden = !state.items.length && !hiddenCount && !state.catalogEdit;
    if (btn.getAttribute('aria-pressed') !== String(state.catalogEdit)) {
      btn.setAttribute('aria-pressed', String(state.catalogEdit));
      btn.innerHTML = `${RENAME_SVG}<span>${state.catalogEdit ? '结束管理' : '管理角色'}</span>`;
      btn.classList.add('offline-edit-pill');
      btn.classList.toggle('is-active', state.catalogEdit);
    }
  }
  const selected = state.editSelected.size;
  const others = (state.packList || []).filter((p) => String(p.id) !== String(state.packId));
  const page = currentPageItems();
  const pageSelected = page.filter(it => state.editSelected.has(it.id)).length;
  const count = $('catalogEditCount');
  count.textContent = !state.catalogEdit ? '' : selected > pageSelected
    ? `已选 ${selected} · 本页 ${pageSelected}` : selected ? `已选 ${selected} 项` : '选择项目';
  const all = $('catalogEditAll');
  if (all) {
    all.disabled = !page.length;
    all.textContent = page.length && pageSelected === page.length ? '取消本页' : '全选本页';
  }
  const movable = selected === 1 && pageSelected && canArrangeCatalog();
  bar?.classList.toggle('can-reorder', Boolean(movable));
  const index = movable ? state.items.findIndex(it => state.editSelected.has(it.id)) : -1;
  $('catalogEditLeft').disabled = index < 1;
  $('catalogEditRight').disabled = index < 0 || index >= state.items.length - 1;
  const del = $('catalogEditDelete');
  if (del) del.disabled = !selected;
  const move = $('catalogEditMove');
  if (move) move.disabled = !selected || !others.length;
  const restore = $('catalogEditRestore');
  if (restore) {
    restore.disabled = !hiddenCount;
    restore.hidden = !hiddenCount;
  }
  const thumbs = $('catalogEditThumbs');
  if (thumbs) {
    thumbs.hidden = !state.items.length && !state.thumbJob;
    thumbs.disabled = state.thumbJob ? state.thumbAbort : state.items.length === 0;
    const text = state.thumbJob ? (state.thumbAbort ? '停止中' : '停止生成') : selected ? '为所选项生成缩略图' : '生成缩略图';
    const title = state.thumbJob ? '停止生成缩略图' : selected ? '为选中的资源生成缩略图' : '为当前库生成缩略图';
    const caption = thumbs.querySelector('span');
    if (caption) caption.textContent = text;
    thumbs.title = title;
    thumbs.setAttribute('aria-label', title);
  }
  if (!state.catalogEdit) closeCatalogMoveSheet();
}

function openCatalogMoveSheet() {
  const sheet = $('catalogMoveSheet');
  const list = $('catalogMoveList');
  if (!sheet || !list) return;
  const others = (state.packList || []).filter((p) => String(p.id) !== String(state.packId));
  list.innerHTML = others.length
    ? others.map((p) => `<button type="button" class="catalog-move-item" data-target="${esc(String(p.id))}"><span>${esc(p.name || p.id)}</span><small>${Number(p.modelCount || 0)} 个模型</small></button>`).join('')
    : '<p class="catalog-move-empty">没有其它资源库可移动</p>';
  sheet.querySelector('h3').textContent = `移动 ${state.editSelected.size} 项到资源库`;
  sheet.hidden = false;
  for (const el of sheet.parentElement.children) if (el !== sheet) el.inert = true;
  (list.querySelector('button') || $('catalogMoveCancel')).focus({preventScroll:true});
}

function closeCatalogMoveSheet() {
  const sheet = $('catalogMoveSheet');
  if (!sheet || sheet.hidden) return;
  sheet.hidden = true;
  for (const el of sheet.parentElement.children) if (el !== sheet) el.inert = false;
  if (state.catalogEdit) $('catalogEditMove')?.focus({preventScroll:true});
}

function setCatalogEdit(on) {
  state.catalogEdit = !!on;
  state.editSelected.clear();
  $('gridView')?.classList.toggle('is-selecting', state.catalogEdit);
  renderGrid();
  updateCatalogEditBar();
  setStatus(on ? '编辑模式：点选资源后可排序、移除或移动到其它资源库' : '');
}

function toggleEditSelect(item) {
  if (!item) return;
  if (state.editSelected.has(item.id)) state.editSelected.delete(item.id);
  else state.editSelected.add(item.id);
  refreshCatalogSelection();
}

// Selection changes must not reload thumbnails, move the viewport or lose keyboard focus.
function refreshCatalogSelection() {
  for (const card of $('modList').querySelectorAll('.pack-card')) {
    const selected = state.editSelected.has(card.dataset.id);
    card.classList.toggle('is-selected', selected);
    card.setAttribute('aria-pressed', String(selected));
  }
  updateCatalogEditBar();
}

function selectedCatalogItems() {
  return state.items.filter((it) => state.editSelected.has(it.id));
}

function detachFromCurrentLayout(item, layout) {
  if (item.__moved) {
    layout.moved = layout.moved.filter((entry) => String(entry.refId) !== String(item.id));
  } else {
    const sid = String(item.id);
    if (!layout.hidden.includes(sid)) layout.hidden.push(sid);
  }
  layout.order = layout.order.filter((id) => String(id) !== String(item.id));
}

function attachToTargetLayout(item, targetPackId, layout) {
  const source = catalogItemPackId(item), model = catalogItemModelId(item);
  if (libsApi.ids(targetPackId).includes(source)) {
    const id = libsApi.key(targetPackId, source, model);
    layout.hidden = layout.hidden.filter(key => key !== id);
    return;
  }
  if (layout.moved.some(ref => ref.sourcePackId === source && ref.sourceModelId === model)) return;
  const refId = 'ref-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 7);
  layout.moved.push({
    refId,
    sourcePackId: catalogItemPackId(item),
    sourceModelId: catalogItemModelId(item),
    hasThumb: !!item.hasThumb,
    model: serializeCatalogModel(item),
  });
  layout.order.push(refId);
}

async function reloadCatalogAfterEdit() {
  await loadCatalog();
  renderGrid();
  updateCatalogEditBar();
}

// Both libraries share one localStorage entry. Commit both sides together,
 // so a full cache cannot leave an item hidden without its new reference.
function applyCatalogEdit(items, target) {
  if (target === state.packId) return false;
  const all = readCatalogLayouts();
  const current = all[state.packId] = getCatalogLayout(state.packId);
  const dest = target && (all[target] = getCatalogLayout(target));
  for (const item of items) {
    if (dest) attachToTargetLayout(item, target, dest);
    detachFromCurrentLayout(item, current);
  }
  try {
    localStorage.setItem(CATALOG_LAYOUT_KEY, JSON.stringify(all));
    return true;
  } catch {
    setStatus('目录保存失败，请检查可用存储空间。所选模型仍在原库。');
    return false;
  }
}

async function catalogDeleteSelected() {
  const items = selectedCatalogItems();
  if (!items.length) { setStatus('先在目录里点选要移除的资源'); return; }
  if (!window.confirm(`从当前资源库移除选中的 ${items.length} 项？\n原文件保留，可在原资源库的编辑栏中恢复。`)) return;
  if (!applyCatalogEdit(items)) return;
  state.editSelected.clear();
  await reloadCatalogAfterEdit();
  setStatus(`已从当前资源库移除 ${items.length} 个资源（原文件未删除）`);
}

async function catalogMoveSelected(target) {
  const items = selectedCatalogItems();
  if (!items.length) { setStatus('先在目录里点选要移动的资源'); return; }
  if (!target) { openCatalogMoveSheet(); return; }
  if (!(state.packList || []).some((p) => String(p.id) === String(target))) { setStatus('目标资源库不存在'); return; }
  if (!applyCatalogEdit(items, target)) return;
  localStorage.removeItem('arthub.modelCount.v1.' + target);
  state.editSelected.clear();
  closeCatalogMoveSheet();
  await reloadCatalogAfterEdit();
  const targetName = (state.packList || []).find((p) => String(p.id) === String(target))?.name || target;
  setStatus(`已把 ${items.length} 个资源移动到「${targetName}」`);
}

function catalogMoveSelectedStep(delta) {
  if (!canArrangeCatalog() || state.editSelected.size !== 1) return;
  const items = selectedCatalogItems();
  if (!items.length) { setStatus('先点选一个资源再调整位置'); return; }
  const item = items[0];
  const index = state.items.findIndex((x) => x.id === item.id);
  const next = index + delta;
  if (index < 0 || next < 0 || next >= state.items.length) return;
  const arranged = state.items.slice();
  arranged.splice(index, 1);
  arranged.splice(next, 0, item);
  state.page = Math.floor(next / PAGE_SIZE);
  state.items = arranged;
  const layout = getCatalogLayout(state.packId);
  layout.order = state.items.map((x) => String(x.id));
  saveCatalogLayout(state.packId, layout);
  renderGrid();
  $('modList').querySelector('.is-selected')?.scrollIntoView({block:'nearest'});
}

async function catalogRestoreHidden() {
  const layout = getCatalogLayout(state.packId);
  if (!layout.hidden.length) { setStatus('本资源库没有被移除的资源'); return; }
  layout.hidden = [];
  saveCatalogLayout(state.packId, layout);
  await reloadCatalogAfterEdit();
  setStatus('已恢复本资源库中被移除的资源');
}

/** 新资源导入/第一次打开时自动生成缩略图：不再显示「生成预览图」按钮。 */
function autoGenerateThumbsOnce() {
  try {
    if (!state.items.length || state.thumbJob) return;
    if (!state.items.some((it) => !it.hasThumb && !it.thumbUrl)) return;
    const sig = 'arthub.autoThumbs.' + state.packId + '|' + (state.packInfo?.scannedAt || '') + '|' + state.items.map((it) => it.id).join(',');
    if (sessionStorage.getItem(sig)) return;
    window.setTimeout(() => {
      if (state.thumbJob || state.loading || !$('gridView')?.classList.contains('open') || sessionStorage.getItem(sig)) return;
      sessionStorage.setItem(sig, '1');
      genThumbs().catch(() => sessionStorage.removeItem(sig));
    }, 900);
  } catch { /* noop */ }
}

async function init() {
  state.packId = qsParam('pack');
  if (K && K.inWorkspace) {
    K.localImportSession = () => null;
    K.restoreLocalImport = () => {};
    try { window.frameElement?.dispatchEvent(new Event('arthub-local-ready')); } catch {}
  }
  initStageControls();
  if (!state.packId) {
    setStatus('缺少 pack 参数');
    return;
  }
  showEl('gridClose', true);
  setStatus('加载资源库…');
  try {
    await loadCatalog();
    bindEvents();
    historyUI = window.ArtHubHistory?.catalog(state, {
      modelLabel, renderGrid, syncPackTypeFilterBar, flashTouchHint, navigation: K.navigation
    });
    // The directory covers all filtered items, including those outside the current 36-card page.
    K.navigation.localDirectory = () => state.filtered.map(item => ({
      id: String(item.id), title: modelLabel(item),
      sub: String(item.type || '').toLowerCase() === 'live2d' ? 'Live2D' : 'Spine',
      image: thumbSrc(item.thumbUrl) || '', starred: !!historyUI?.starred(item), hasFavorite: !!historyUI
    }));
    if (!state.thumbJob) showGrid(true);
    else renderGrid();
    if (!state.missingFolders.length) setStatus('');
    const requested = qsParam('id');
    if (requested) {
      const item = state.items.find(it => String(it.id) === requested);
      if (item) void openModel(item);
      else flashTouchHint('该角色已不在库中，请重新选择');
    } else if (!state.missingFolders.length && state.filtered.length) {
      // Offline packs are opened by URL, bypassing the site's game cards.
      // Direct links and "continue" always take precedence over this choice.
      let autoPlay = false;
      try { autoPlay = JSON.parse(localStorage.getItem('arthub.sitePrefs'))?.libraryEntry === 'play'; } catch {}
      if (autoPlay) void openModel(state.filtered[0]);
    }
    // 新资源包第一次打开时自动生成缩略图（UI 上不再显示「生成预览图」按钮）
    autoGenerateThumbsOnce();
    // 语音自动接管放到后台跑：先把资源库画出来，语音匹配完再补上，
    // 避免挂载目录/扫描音频拖慢整个资源库的打开速度。
    void autoConfigurePackVoices({ notify: true }).catch(() => {});
  } catch (err) {
    setStatus(`加载资源库失败：${(err && err.message) || err}`);
    console.error(err);
  }
}

init();
