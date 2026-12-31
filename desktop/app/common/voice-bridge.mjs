/*
 * ArtHub 通用语音资源导入、适配与接口连接引擎（电脑端 + 手机端共用）
 *
 * 设计参考 arthub.skin 的语音与立绘解耦架构（portrait-audio.js v2）：
 * 1. 每个资源（packId + modelId）拥有独立的语音连接接口与绑定记录；
 * 2. 支持 4 种语音来源无缝接入：
 *    - 本地音频文件 / 文件夹 / ZIP（持久化到 IndexedDB，离线可用）
 *    - 同目录 / 资源包自带音频自动发现（pack-catalog 扫描或 Live2D Sound）
 *    - arthub.skin v2 语音索引 JSON（{ version: 2, clips, voiceSets, resources }）
 *    - 自定义资源级语音接口 URL（或资源库级模板 URL，支持 {id}/{name}/{dir}/{packId}）
 * 3. 支持整包语音 ZIP / 文件夹智能批量匹配分发到资源库内对应模型；
 * 4. Web Audio API + HTMLAudioElement 双引擎播放，自动联动 window.ArtHubAudio 全站音量与静音。
 */

const DB_NAME = 'arthub-voice-library';
const DB_VERSION = 1;
const STORE_BINDINGS = 'bindings';
const STORE_BLOBS = 'blobs';
const STORE_PACK_CFG = 'pack_configs';
const PREFS_KEY = 'arthub.voiceBridge.prefs.v1';

export const AUDIO_EXT_RE = /\.(?:mp3|ogg|oga|opus|wav|m4a|aac|flac|webm)$/i;
const IGNORE_RE = /(^|\/)__MACOSX\/|(^|\/)\.DS_Store$|(^|\/)\._|(^|\/)Thumbs\.db$/i;

export const VOICE_CATEGORIES = [
  { id: 'all', label: '全部' },
  { id: 'touch', label: '点击' },
  { id: 'greeting', label: '问候' },
  { id: 'love', label: '好感' },
  { id: 'battle', label: '技能' },
  { id: 'idle', label: '闲置' },
  { id: 'cutscene', label: '过场' },
  { id: 'sfx', label: '音效' },
  { id: 'other', label: '其它' },
];

/**
 * 语音「用途」分类（与 category 不同，用于杜绝普通立绘误播过场/音效）：
 *  - portrait：普通立绘语音（Touch / BattleReady / Special / Int 等，默认只挂这类）
 *  - cutscene：技能过场语音/音效（Cutscene / CutScene_01 等，只在过场舞台使用）
 *  - sfx：纯音效
 */
export const VOICE_KINDS = ['portrait', 'cutscene', 'sfx'];

export function isCutsceneAudioName(text) {
  const hay = String(text || '').toLowerCase();
  return /(?:^|[_\-\s/])cut_?scene(?:[_\-\s./\d]|$)/i.test(hay)
    || /(?:^|[_\-\s/])(?:skill_?cutscene|story_?cutscene|cutscene_?\d+)(?:[_\-\s./]|$)/i.test(hay);
}

export function normalizeVoiceKind(value, fallback = 'portrait') {
  const raw = String(value || '').toLowerCase();
  if (!raw) return fallback;
  if (/^(?:voice|portrait|illust|stand|character|char)$/.test(raw)) return 'portrait';
  if (/^(?:cutscene|cut_scene|skill-?cutscene|story-?voice|story)$/.test(raw)) return 'cutscene';
  if (/^(?:sfx|se|sound|sound_?effect|animation-sfx|effect)$/.test(raw)) return 'sfx';
  return fallback;
}

const CATEGORY_LABELS = Object.fromEntries(VOICE_CATEGORIES.map((c) => [c.id, c.label]));

export function categoryLabel(cat) {
  return CATEGORY_LABELS[cat] || '其它';
}

export function audioMimeOf(filename) {
  const ext = String(filename || '').split('.').pop().toLowerCase();
  return {
    mp3: 'audio/mpeg',
    ogg: 'audio/ogg',
    oga: 'audio/ogg',
    opus: 'audio/ogg; codecs=opus',
    wav: 'audio/wav',
    m4a: 'audio/mp4',
    aac: 'audio/aac',
    flac: 'audio/flac',
    webm: 'audio/webm',
  }[ext] || 'audio/mpeg';
}

export function normalizePath(value) {
  return String(value == null ? '' : value)
    .replace(/\\/g, '/')
    .replace(/^\/+/, '')
    .replace(/\/+/g, '/')
    .trim();
}

export function stripAudioExt(name) {
  return String(name || '').replace(AUDIO_EXT_RE, '');
}

export function baseName(path) {
  const clean = normalizePath(path);
  const idx = clean.lastIndexOf('/');
  return idx < 0 ? clean : clean.slice(idx + 1);
}

export function bindingKey(packId, modelId) {
  return `${String(packId || '')}::${String(modelId || '')}`;
}

// A list title can be a label, an asset id, or a real line from a legacy
// ArtHub raw export. Only the latter is suitable for the stage.
export function voiceSubtitle(clip, legacyTitle = false) {
  if (!clip || typeof clip !== 'object') return '';
  for (const field of ['text', 'subtitle', 'line', 'dialogue', ...(legacyTitle ? ['title'] : [])]) {
    const value = typeof clip[field] === 'string' ? clip[field].trim() : '';
    if (!value || AUDIO_EXT_RE.test(value) || /^[a-z]+:\/\//i.test(value)) continue;
    if (field === 'title' && (value === clip.name || value === clip.trigger ||
        !/[，。！？…「」“”~!?]|[^\s]+\s+[^\s]+\s+[^\s]+|[\u3400-\u9fff]{8}/u.test(value))) continue;
    return value;
  }
  return '';
}

function voiceFields(clip, legacyTitle = false) {
  const fields = {};
  if (!clip || typeof clip !== 'object') return fields;
  const text = voiceSubtitle(clip, legacyTitle);
  if (text) fields.text = text;
  // Keep the independent values through exact-map binding and IndexedDB,
  // even when the first choice for display is the Chinese text field.
  for (const key of ['subtitle', 'line']) {
    if (typeof clip[key] === 'string' && clip[key].trim()) fields[key] = clip[key].trim();
  }
  for (const key of ['cue', 'variant']) {
    if (typeof clip[key] === 'string' && clip[key].trim()) fields[key] = clip[key].trim();
  }
  if (clip.threshold != null && Number.isFinite(Number(clip.threshold))) fields.threshold = Number(clip.threshold);
  return fields;
}

const voiceStem = value => stripAudioExt(baseName(String(value || '').split(/[?#]/)[0])).toLowerCase();
function indexVoiceTakes(voice) {
  const index = new Map();
  for (const list of [voice?.clips, voice?.activeClips]) {
    if (!Array.isArray(list)) continue;
    for (const take of list) {
      const key = voiceStem(take?.file || take?.url || take?.name);
      if (key) index.set(key, { ...index.get(key), ...voiceFields(take) });
    }
  }
  return index;
}

// Older ZIP exports flattened the voice catalog into voices.json, losing
// skin/threshold and sometimes even the cue. Restore only exact file matches
// from this model's own local sidecar. Never request the original audio URLs.
async function enrichAzurTakes(packId, item, manifest, clips) {
  if (!/^azurlane(?:-interaction)?$/i.test(manifest?.game || '')) return;
  const dir = normalizePath(item.dir).replace(/\/+$/, '');
  const id = String(manifest.characterId || baseName(dir));
  if (!dir || dir.split('/').some(s => s === '..' || s === '.') || !/^[\w-]+$/.test(id)) return;
  const local = clips.filter(c => c.url?.startsWith(packFileUrl(packId, '')) && (!c.variant || !(c.cue || c.trigger)));
  if (!local.length) return;
  for (const prefix of ['model-audio_', 'catalog_']) {
    try {
      const response = await fetch(packFileUrl(packId, dir + '/interaction/' + prefix + id + '.json'), {cache:'no-store'});
      if (!response.ok) continue;
      const takes = indexVoiceTakes((await response.json())?.voice);
      if (!takes.size) continue;
      for (const clip of local) {
        const take = takes.get(voiceStem(clip.rel || clip.url));
        if (!take) continue;
        if (!clip.cue && take.cue) clip.trigger = take.cue;
        for (const [key, value] of Object.entries(take)) if (clip[key] == null || clip[key] === '') clip[key] = value;
      }
      break;
    } catch { /* The remaining manifest and audio still work without this optional file. */ }
  }
}

export function classifyVoiceClip(filename, relPath = '') {
  const rawName = stripAudioExt(baseName(filename || relPath));
  const hay = `${relPath} ${rawName}`.toLowerCase();

  let category = 'other';
  let trigger = '';
  let kind = 'portrait';
  if (isCutsceneAudioName(hay)) {
    // 技能过场语音：单独 kind，普通立绘绝不自动挂载/播放
    category = 'cutscene';
    trigger = 'cutscene';
    kind = 'cutscene';
  } else if (/(?:^|[_\-\s/])(sfx|se|effect|sound_?effect|foley|reload)(?:[_\-\s/\d]|$)/i.test(hay)) {
    category = 'sfx';
    trigger = 'sfx';
    kind = 'sfx';
  } else if (/(?:touch|tap|head|body|special|poke|click|feel|main_?\d+|talk|dialogue|line|(?:^|[_\-\s/])int(?:[_\-\s/\d]|$))/i.test(hay)) {
    category = 'touch';
    if (/head/i.test(hay)) trigger = 'touch_head';
    else if (/special/i.test(hay)) trigger = 'touch_special';
    else if (/body/i.test(hay)) trigger = 'touch_body';
    else trigger = 'touch';
  } else if (/(?:love|affection|affinity|oath|wedding|marry|propose|bond|date|dating|kiss)/i.test(hay)) {
    category = 'love';
    trigger = 'love';
  } else if (/(?:login|home|welcome|hello|greet|mail|mission|complete|morning|night|return|detail)/i.test(hay)) {
    category = 'greeting';
    if (/login/i.test(hay)) trigger = 'login';
    else if (/mail/i.test(hay)) trigger = 'mail';
    else if (/mission/i.test(hay)) trigger = 'mission';
    else trigger = 'home';
  } else if (/(?:battle|ready|skill|burst|attack|atk|ult|ultimate|win|victory|mvp|start|combat|dead|hurt|action)/i.test(hay)) {
    category = 'battle';
    trigger = 'battle';
  } else if (/(?:idle|stay|wait|stand|sleep|bored)/i.test(hay)) {
    category = 'idle';
    trigger = 'idle';
  }

  let title = rawName
    .replace(/^(?:vo|voice|cv|se|sfx)[_\-\s]+/i, '')
    .replace(/[_\-]+/g, ' ')
    .trim();
  if (!title) title = rawName || '未命名语音';

  // 好感度台词单独分组：和 arthub.skin 一样，normal 与 love 不能混着随机
  const affinity = /(?:love|affection|oath|wedding|marry|propose|bond|kiss)/i.test(hay) ? 'love' : 'normal';
  if (affinity === 'love' && category === 'touch') trigger = 'touch_love';
  if (affinity === 'love' && category === 'idle') trigger = 'stay_love';

  return { category, trigger, title, affinity, kind };
}

export function resolveEndpointTemplate(template, item, packId = '') {
  const tpl = String(template || '').trim();
  if (!tpl || !item) return '';
  const dirClean = String(item.dir || '').replace(/\/+$/, '');
  const map = {
    '{id}': encodeURIComponent(String(item.id || '')),
    '{rawId}': String(item.id || ''),
    '{name}': encodeURIComponent(String(item.name || '')),
    '{rawName}': String(item.name || ''),
    '{dir}': dirClean.split('/').filter(Boolean).map(encodeURIComponent).join('/'),
    '{packId}': encodeURIComponent(String(packId || '')),
  };
  let out = tpl;
  for (const [token, val] of Object.entries(map)) {
    out = out.split(token).join(val);
  }
  return out;
}

function resolveUrlMaybe(url, baseUrl) {
  const raw = String(url || '').trim();
  if (!raw) return '';
  if (/^(?:https?:|blob:|data:|\/)/i.test(raw)) return raw;
  if (baseUrl) {
    try {
      return new URL(raw, baseUrl.endsWith('/') ? baseUrl : baseUrl + '/').href;
    } catch {
      return (baseUrl.replace(/\/+$/, '') + '/' + raw.replace(/^\/+/, ''));
    }
  }
  return raw;
}

const MODEL_VARIANT_SUFFIX_RE = /(?:[_\-\s]+(?:skillcut|skill|burst|aim|cover|lobby|standing|stand|battle|combat|ult|ultimate|cutin|cut|sd|hd|hx|l2d|live2d|spine|bg|cg|chibi|mini|skin|costume|alt|ver\d*|preview|demo|idle))+$/i;

function normalizeToken(s) {
  return String(s || '')
    .toLowerCase()
    .replace(/\.(?:skel|atlas|json|model3|bytes|gz|txt|png|webp)$/gi, '')
    .replace(MODEL_VARIANT_SUFFIX_RE, '')
    .replace(/[^a-z0-9\u4e00-\u9fff]+/g, '');
}

const SIX_DIGIT_RE = /(?:^|[_\-\s/])(?:([a-z][a-z_]{1,12})[_\-\s]?)?(\d{6})(?=[_\-\s./]|$)/gi;
const SIX_DIGIT_FULL_RE = /(?:^|[_\-\s/])(?:(cut_?scene|illust|skill|story|battle|spine|scene|char|model)[_\-\s]?)?((?:char|illust|cut_?scene)[_\-\s]?\d{6})/gi;
const NIKKE_CODE_RE = /(?:^|[_\-\s/])(c\d{3,4})(?:[_-](\d{2}))?(?=[_\-\s./]|$)/gi;

/**
 * 从任意文本（文件名 / 目录 / 模型名）中提取角色编号。
 * 支持：
 *  - NIKKE：c018 / c018_00
 *  - BD2 / 通用 6 位编号：char000206 / illust_char000206 / cutscene_char000206 / 000206
 * @returns {{ sixDigits:Set<string>, fullCodes:Set<string>, nikkeCodes:Set<string>, kindHint:string }}
 */
export function extractRoleCodes(text) {
  const raw = String(text || '');
  const sixDigits = new Set();
  const fullCodes = new Set();
  const nikkeCodes = new Set();

  let m;
  SIX_DIGIT_RE.lastIndex = 0;
  while ((m = SIX_DIGIT_RE.exec(raw)) !== null) {
    const prefix = (m[1] || '').toLowerCase();
    const digits = m[2];
    // 避免把 8 位 hash / 时间戳尾部 6 位误当角色编号：前缀只允许常见资源前缀或裸编号
    if (prefix && !/^(?:char|illust|cutscene|cut_scene|scene|skill|story|battle|spine|model|voice|vo|texture|tex|audio|sound|bgm|se|sfx|effect|icon|portrait|stand|sprite|asset|assets|data|files?)$/.test(prefix)) continue;
    sixDigits.add(digits);
    fullCodes.add(prefix ? `${prefix}${digits}` : digits);
    fullCodes.add(prefix ? `${prefix}_${digits}` : digits);
  }
  SIX_DIGIT_FULL_RE.lastIndex = 0;
  while ((m = SIX_DIGIT_FULL_RE.exec(raw)) !== null) {
    const full = String(m[2] || '').toLowerCase().replace(/[_\-\s]?(\d{6})$/, '$1');
    fullCodes.add(full);
    const digits = (full.match(/(\d{6})/) || [])[1];
    if (digits) sixDigits.add(digits);
  }
  NIKKE_CODE_RE.lastIndex = 0;
  while ((m = NIKKE_CODE_RE.exec(raw)) !== null) {
    nikkeCodes.add(m[1].toLowerCase());
    if (m[2]) nikkeCodes.add(`${m[1].toLowerCase()}_${m[2]}`);
  }

  const kindHay = raw.toLowerCase();
  const kindHint = isCutsceneAudioName(kindHay) ? 'cutscene'
    : /(?:^|[_\-\s/])(?:illust|char|portrait|stand)(?:[_\-\s/]|$)/i.test(kindHay) ? 'portrait'
    : '';
  return { sixDigits, fullCodes, nikkeCodes, kindHint };
}

/**
 * 从模型名 / 目录名 / ID 提取所有可用于自动识别语音的别名
 * 例：c018_00_skillcut -> ['c018_00_skillcut', 'c018_00', 'c018']
 */
export function extractModelAliases(modelId = '', modelName = '', modelDir = '') {
  const rawList = [];
  const push = (v) => {
    const s = String(v || '').trim();
    if (s && !rawList.includes(s)) rawList.push(s);
  };
  push(modelName);
  const dirParts = normalizePath(modelDir || '').split('/').filter(Boolean);
  if (dirParts.length) push(dirParts[dirParts.length - 1]);
  push(modelId);

  const expanded = [];
  const addExp = (v) => {
    const s = String(v || '').trim();
    if (s && !expanded.includes(s)) expanded.push(s);
  };

  for (const item of rawList) {
    const clean = item.replace(/\.(?:skel|atlas|json|model3|bytes|gz|txt|png|webp)$/gi, '').trim();
    addExp(clean);
    // 剥离立绘姿态/变体后缀（如 _skillcut / _aim / _cover / _lobby / _hx）
    const stripped = clean.replace(MODEL_VARIANT_SUFFIX_RE, '').trim();
    if (stripped && stripped !== clean) addExp(stripped);
    // 识别 NIKKE / 编号型角色代码：c018_00_skillcut -> c018_00, c018
    const cm = /^(c\d{3,4})(?:[_-](\d{2}))?(?:[_\-\s]|$)/i.exec(clean);
    if (cm) {
      if (cm[2]) addExp(`${cm[1].toLowerCase()}_${cm[2]}`);
      addExp(cm[1].toLowerCase());
    }
    // 识别 BD2 等 6 位完整编号：char000206 / illust_char000206 / cutscene_char000206
    const role = extractRoleCodes(clean);
    for (const digits of role.sixDigits) {
      addExp(digits);
      addExp('char' + digits);
    }
    for (const full of role.fullCodes) addExp(full);
  }
  return expanded;
}

/**
 * 复刻 arthub.skin portrait-audio.js 的 voiceSetFor 逻辑并扩展带后缀模型名匹配
 */
export function matchArthubVoiceSet(index, modelId, modelName = '', modelDir = '') {
  if (!index || !index.voiceSets) return null;
  const candidates = extractModelAliases(modelId, modelName, modelDir);

  for (const key of candidates) {
    if (index.voiceSets[key]) return { id: key, set: index.voiceSets[key], inherited: false };
    const low = key.toLowerCase();
    if (index.voiceSets[low]) return { id: low, set: index.voiceSets[low], inherited: false };
    const mapped = index.resourceVoiceSets && (index.resourceVoiceSets[key] || index.resourceVoiceSets[low]);
    if (mapped && index.voiceSets[mapped]) return { id: String(mapped), set: index.voiceSets[mapped], inherited: true };
  }

  // 归一化模糊匹配（忽略大小写、符号与立绘姿态后缀）
  const normCandidates = [...new Set(candidates.map(normalizeToken).filter((t) => t.length >= 2))];
  if (normCandidates.length) {
    for (const [setKey, setVal] of Object.entries(index.voiceSets)) {
      const nk = normalizeToken(setKey);
      if (nk && normCandidates.includes(nk)) {
        return { id: setKey, set: setVal, inherited: false };
      }
    }
  }
  return null;
}

/**
 * 识别资源包里的「精确音频清单」：
 *  - { models: { "<modelId>": ["audio/a.mp3", ...] } }
 *  - { "<modelId>": ["audio/a.mp3", ...] } / { "<modelId>": { files:[...] } }
 *  - { map: { "audio/a.mp3": "<modelId>" } } / { files: { ... } }
 *  - 数组：[{ modelId, file, kind, category, title }]
 * 返回 null 表示这不是精确清单（继续走旧格式解析）。
 */
function buildExactAudioMap(data) {
  if (!data || typeof data !== 'object') return null;
  // scene.json 不是精确清单，交给下面的「技能过场音频映射」分支解析
  if (!Array.isArray(data) && (data.prefabs || data.canvasSize || Array.isArray(data.audioFiles) || Array.isArray(data.sfxFiles))) return null;
  if (Array.isArray(data)) {
    const entries = data.filter((x) => x && typeof x === 'object' && !Array.isArray(x)
      && (x.modelId || x.model || x.model_id || x.resourceId || x.characterId)
      && (x.file || x.path || x.url || x.rel || x.src));
    return entries.length ? { entries } : null;
  }
  const modelMap = data.models || data.modelMap;
  if (modelMap && typeof modelMap === 'object' && !Array.isArray(modelMap)) return { models: modelMap };
  for (const key of ['audioMap', 'audio_map']) {
    const mm = data[key];
    if (!mm || typeof mm !== 'object' || Array.isArray(mm)) continue;
    const values = Object.values(mm);
    if (values.some((v) => Array.isArray(v) || (v && typeof v === 'object'))) return { models: mm };
    if (values.length && values.every((v) => typeof v === 'string')) return { fileMap: mm };
  }
  if (data.map && typeof data.map === 'object' && !Array.isArray(data.map)) {
    return { fileMap: data.map };
  }
  const keys = Object.keys(data).filter((k) => !/^(?:version|schema|baseUrl|name|id|type|generator|tool|createdAt|description|\$schema)$/i.test(k));
  if (!keys.length) return null;
  if (keys.every((k) => /^(?:touch|greeting|love|battle|idle|sfx|other|stay|login|home|voiceSets|clips|resources|resourceVoiceSets)$/i.test(k))) return null;
  // 纯「文件 -> 模型」映射：{ "audio/a.mp3": "char000206" }
  if (keys.every((k) => typeof data[k] === 'string')) {
    const audioKeys = keys.filter((k) => AUDIO_EXT_RE.test(k));
    if (audioKeys.length && audioKeys.length >= Math.ceil(keys.length * 0.6)) {
      const fileMap = {};
      for (const k of audioKeys) fileMap[k] = data[k];
      return { fileMap };
    }
  }
  const direct = {};
  let ok = 0;
  for (const k of keys) {
    const v = data[k];
    if (Array.isArray(v) && v.every((x) => typeof x === 'string')) { direct[k] = v; ok += 1; }
    else if (v && typeof v === 'object' && !Array.isArray(v)) {
      const arr = v.files || v.audio || v.clips || v.entries;
      if (Array.isArray(arr)) { direct[k] = arr; ok += 1; }
    }
  }
  return ok ? { models: direct } : null;
}

function exactEntryMatchesModel(entry, modelIds, modelSix) {
  const raw = `${entry.modelId || entry.model || entry.model_id || entry.resourceId || entry.characterId || ''}`.toLowerCase();
  if (!raw) return false;
  for (const id of modelIds) {
    const low = String(id || '').toLowerCase();
    if (!low) continue;
    if (raw === low || normalizeToken(raw) === normalizeToken(low)) return true;
  }
  const entrySix = extractRoleCodes(raw).sixDigits;
  for (const d of entrySix) if (modelSix.has(d)) return true;
  return false;
}

function pickExactMapEntries(map, modelId, modelName, modelDir) {
  if (!map) return [];
  const modelIds = extractModelAliases(modelId, modelName, modelDir);
  const modelSix = extractRoleCodes(`${modelId} ${modelName} ${modelDir}`).sixDigits;
  const out = [];
  const pushEntry = (v, fallbackModel = '') => {
    if (typeof v === 'string') { out.push({ modelId: fallbackModel, file: v }); return; }
    if (!v || typeof v !== 'object') return;
    out.push({ ...v, modelId: v.modelId || v.model || fallbackModel });
  };
  if (Array.isArray(map.entries)) {
    for (const entry of map.entries) {
      if (exactEntryMatchesModel(entry, modelIds, modelSix)) out.push(entry);
    }
    return out;
  }
  if (map.models) {
    for (const [key, value] of Object.entries(map.models)) {
      const matched = exactEntryMatchesModel({ modelId: key }, modelIds, modelSix);
      if (!matched) continue;
      const list = Array.isArray(value) ? value : (value && (value.files || value.audio || value.clips || value.entries)) || [];
      for (const v of list) pushEntry(v, key);
    }
    return out;
  }
  if (map.fileMap) {
    for (const [file, model] of Object.entries(map.fileMap)) {
      if (exactEntryMatchesModel({ modelId: model }, modelIds, modelSix)) out.push({ modelId: model, file });
    }
  }
  return out;
}

function sceneMatchesModel(data, modelId, modelName, modelDir) {
  const sceneId = String(data.id || '');
  const sceneName = String(data.name || '');
  if (!sceneId && !sceneName) return true;
  const modelRole = extractRoleCodes(`${modelId} ${modelName} ${modelDir}`);
  const sceneRole = extractRoleCodes(`${sceneId} ${sceneName}`);
  for (const d of sceneRole.sixDigits) if (modelRole.sixDigits.has(d)) return true;
  if (sceneName && modelName && (sceneName.includes(modelName) || modelName.includes(sceneName))) return true;
  if (!sceneRole.sixDigits.size && !modelRole.sixDigits.size && !sceneName && !modelName) return true;
  return false;
}

/**
 * 解析远程/本地语音接口返回数据（兼容 arthub.skin v2 索引与多种通用清单格式）
 * @returns {{ clips: Array, voiceSetId: string, format: string, baseUrl: string }}
 */
export function parseVoiceManifest(data, options = {}) {
  const { modelId = '', modelName = '', modelDir = '', baseUrl = '', voiceSetId = '' } = options;
  if (!data) return { clips: [], voiceSetId: '', format: 'empty', baseUrl };

  const effectiveBase = (data && typeof data === 'object' && !Array.isArray(data) && data.baseUrl)
    ? resolveUrlMaybe(data.baseUrl, baseUrl)
    : baseUrl;

  const clips = [];
  const seen = new Set();
  let legacyTitles = false;
  const addClip = (entry, fallbackCategory = '') => {
    if (!entry) return;
    const pushOne = (rawUrl, meta = {}) => {
      const url = resolveUrlMaybe(rawUrl, meta.base || effectiveBase);
      if (!url || seen.has(url)) return;
      seen.add(url);
      const name = String(meta.name || entry.name || baseName(rawUrl) || `voice_${clips.length + 1}`);
      const info = classifyVoiceClip(name, String(meta.rel || rawUrl || ''));
      const explicitKind = normalizeVoiceKind(meta.kind || entry.kind, '');
      const kind = explicitKind || info.kind;
      const catCandidate = meta.category || entry.category;
      const cat = catCandidate && CATEGORY_LABELS[catCandidate] ? catCandidate
        : (fallbackCategory || (kind === 'cutscene' ? 'cutscene' : kind === 'sfx' ? 'sfx' : info.category));
      clips.push({
        id: String(meta.id || entry.id || ('c_' + clips.length + '_' + name)),
        name,
        title: String(meta.title || entry.title || entry.label || info.title),
        category: cat,
        kind,
        trigger: String(meta.trigger || entry.cue || entry.trigger || entry.animation || info.trigger || ''),
        ...voiceFields(entry, legacyTitles),
        affinity: meta.affinity || entry.affinity || info.affinity || 'normal',
        url,
        ...(meta.rel || entry.rel ? { rel: String(meta.rel || entry.rel) } : {}),
        ...(meta.fileKey || entry.fileKey ? { fileKey: String(meta.fileKey || entry.fileKey) } : {}),
        exact: meta.exact !== false,
        source: 'endpoint',
      });
    };
    if (typeof entry === 'string') {
      pushOne(entry);
      return;
    }
    const rawUrl = entry.url || entry.src || entry.file || entry.path || entry.rel || '';
    if (rawUrl) pushOne(rawUrl, { rel: entry.rel || entry.file });
  };

  // 格式 0：资源包精确音频清单（voices.json / audio-map.json 等）
  const exactMap = buildExactAudioMap(data);
  if (exactMap) {
    const picked = pickExactMapEntries(exactMap, modelId, modelName, modelDir);
    // The previous export used title for speech as well as for labels.
    // Never turn a display name from the new schema into a subtitle.
    legacyTitles = data.generator === 'ArtHub Web Raw Export' &&
      !picked.some(c => c.text || c.subtitle || c.line || c.variant);
    for (const item of picked) addClip(item);
    return { clips, voiceSetId: '', format: picked.length ? 'exact-map' : 'exact-map-miss', baseUrl: effectiveBase };
  }

  // 格式 0.5：技能过场 scene.json 的音频映射（audioFiles / sfxFiles / audioTimeline）
  if (data && typeof data === 'object' && !Array.isArray(data) && data.prefabs && !data.clips && !data.voiceSets) {
    if (!sceneMatchesModel(data, modelId, modelName, modelDir)) {
      return { clips: [], voiceSetId: '', format: 'scene-miss', baseUrl: effectiveBase };
    }
    const addSceneFile = (rel, extra = {}) => {
      if (!rel) return;
      const name = baseName(rel);
      const info = classifyVoiceClip(name, rel);
      const kind = normalizeVoiceKind(extra.kind || extra.type, '') || info.kind;
      addClip({
        id: 'scene_' + rel,
        name,
        title: extra.title || info.title,
        kind,
        category: extra.category || (kind === 'cutscene' ? 'cutscene' : kind === 'sfx' ? 'sfx' : info.category),
        trigger: extra.trigger || (kind === 'cutscene' ? 'cutscene' : info.trigger),
        file: rel,
        exact: true,
      });
    };
    for (const rel of (Array.isArray(data.audioFiles) ? data.audioFiles : [])) addSceneFile(rel);
    for (const rel of (Array.isArray(data.sfxFiles) ? data.sfxFiles : [])) addSceneFile(rel, { kind: 'sfx' });
    for (const ev of (Array.isArray(data.audioTimeline) ? data.audioTimeline : [])) {
      if (!ev || !ev.file) continue;
      addSceneFile(ev.file, { kind: ev.type === 'sfx' ? 'sfx' : 'cutscene', title: ev.phase || '' });
    }
    return { clips, voiceSetId: '', format: 'scene-audio', baseUrl: effectiveBase };
  }

  // 格式 1：arthub.skin portrait-audio.js v2 索引格式
  if (data && typeof data === 'object' && !Array.isArray(data) && data.clips && data.voiceSets) {
    const matched = voiceSetId && data.voiceSets[voiceSetId]
      ? { id: voiceSetId, set: data.voiceSets[voiceSetId] }
      : matchArthubVoiceSet(data, modelId, modelName, modelDir);
    if (matched && matched.set) {
      const setObj = matched.set;
      for (const [groupKey, groupVal] of Object.entries(setObj)) {
        const defaultCat = groupKey === 'stay' ? 'idle'
          : groupKey === 'battle' ? 'battle'
          : groupKey === 'touch' ? 'touch'
          : 'other';
        if (Array.isArray(groupVal)) {
          for (const clipName of groupVal) {
            const c = data.clips[clipName];
            if (c && c.url) addClip({ ...c, name: clipName, title: c.title || clipName }, defaultCat);
          }
        } else if (groupVal && typeof groupVal === 'object') {
          for (const [subKey, list] of Object.entries(groupVal)) {
            const subCat = subKey === 'love' ? 'love' : defaultCat;
            for (const clipName of (Array.isArray(list) ? list : [])) {
              const c = data.clips[clipName];
              if (c && c.url) addClip({ ...c, name: clipName, title: c.title || clipName }, subCat);
            }
          }
        }
      }
    }
    // 动画音效
    const resNode = data.resources && (data.resources[modelId] || data.resources[modelName] || (matched && data.resources[matched.id]));
    if (resNode && resNode.animations) {
      for (const [animName, events] of Object.entries(resNode.animations)) {
        for (const ev of (Array.isArray(events) ? events : [])) {
          const c = ev && data.clips[ev.name];
          if (c && c.url) addClip({ name: ev.name, title: c.title || ev.name, url: c.url, kind: c.kind || 'animation-sfx', trigger: animName }, 'sfx');
        }
      }
    }
    return { clips, voiceSetId: matched ? matched.id : '', format: 'arthub-v2', baseUrl: effectiveBase };
  }

  // 格式 2：数组格式
  if (Array.isArray(data)) {
    for (const item of data) addClip(item);
    return { clips, voiceSetId: '', format: 'array', baseUrl: effectiveBase };
  }

  // 格式 3：标准清单 { clips / voices / lines / items }
  if (data && typeof data === 'object') {
    const arr = data.clips || data.voices || data.lines || data.items;
    if (Array.isArray(arr)) {
      for (const item of arr) addClip(item);
      return { clips, voiceSetId: String(data.resourceId || data.id || ''), format: 'manifest-v1', baseUrl: effectiveBase };
    }
    // 格式 4：按分类分组 { touch: [...], greeting: [...], love: [...], battle: [...], idle: [...] }
    let matchedGroup = false;
    for (const cat of ['touch', 'greeting', 'love', 'battle', 'idle', 'sfx', 'other']) {
      if (Array.isArray(data[cat])) {
        matchedGroup = true;
        for (const item of data[cat]) addClip(item, cat);
      }
    }
    if (matchedGroup) {
      return { clips, voiceSetId: String(data.resourceId || ''), format: 'grouped', baseUrl: effectiveBase };
    }
  }

  return { clips, voiceSetId: '', format: 'unknown', baseUrl: effectiveBase };
}

/**
 * 将批量音频文件智能匹配到资源库中的各个模型
 * @param {Array<{path:string, name:string, blob?:Blob, size?:number}>} audioEntries
 * @param {Array<{id:string, name:string, dir?:string}>} models
 * @returns {{ matched: Map<string, Array>, unmatched: Array }}
 */
export function matchAudioFilesToModels(audioEntries, models) {
  const matched = new Map();
  const unmatched = [];
  if (!Array.isArray(models) || !models.length) {
    return { matched, unmatched: [...(audioEntries || [])] };
  }

  // 预先为每个模型建立多维匹配键（兼容 c018_00_skillcut -> c018_00 / c018 等同角色多形态）
  const modelKeys = models.map((m) => {
    const keys = new Set();
    const rawSet = new Set();
    const identityText = `${m.id || ''} ${m.name || ''} ${m.dir || ''}`;
    const roleCodes = extractRoleCodes(identityText);
    const isCutsceneModel = /(?:^|[_\-\s/])cut_?scene/i.test(identityText);
    const aliases = extractModelAliases(m.id, m.name, m.dir);
    for (const s of aliases) {
      const low = s.toLowerCase();
      if (low.length >= 2) rawSet.add(low);
      const n = normalizeToken(s);
      if (n.length >= 2) keys.add(n);
    }
    return {
      model: m,
      roleCodes,
      isCutsceneModel,
      rawList: [...rawSet].sort((a, b) => b.length - a.length),
      rawSet,
      keys: [...keys].sort((a, b) => b.length - a.length),
    };
  });

  // 同角色判定：只有共享完整角色编号 / NIKKE 基础编号时才允许一个音频同时绑定多个形态
  const sharesIdentity = (a, b) => {
    for (const d of a.roleCodes.sixDigits) if (b.roleCodes.sixDigits.has(d)) return true;
    const base = (code) => String(code).split('_')[0];
    for (const c of a.roleCodes.nikkeCodes) {
      if (b.roleCodes.nikkeCodes.has(c) || [...b.roleCodes.nikkeCodes].some((k) => base(k) === base(c))) return true;
    }
    for (const c of b.roleCodes.nikkeCodes) {
      if (a.roleCodes.nikkeCodes.has(c) || [...a.roleCodes.nikkeCodes].some((k) => base(k) === base(c))) return true;
    }
    return false;
  };

  const GENERIC_DIR_RE = /^(?:voice|voices|audio|sounds?|se|sfx|cv|vo|bgm|jp|cn|en|kr|ja|zh|voice_?jp|voice_?cn|voice_?en|voice_?kr|assets?|data|files?)$/i;

  for (const entry of audioEntries || []) {
    const cleanPath = normalizePath(entry.path || entry.name || '');
    const segments = cleanPath.split('/').filter(Boolean);
    const fileStem = stripAudioExt(segments[segments.length - 1] || '');
    const dirSegments = segments.slice(0, -1).filter((seg) => !GENERIC_DIR_RE.test(seg));
    const probeText = [...dirSegments, fileStem].join(' ');
    const audioRole = extractRoleCodes(probeText);
    const clipInfo = classifyVoiceClip(baseName(cleanPath), cleanPath);

    let bestScore = 0;
    let bestModels = [];

    for (const mk of modelKeys) {
      // 编号硬隔离：双方都有角色编号但完全对不上时，直接禁止任何模糊匹配，杜绝「不同编号串音」
      if (audioRole.sixDigits.size && mk.roleCodes.sixDigits.size) {
        let overlap = false;
        for (const d of audioRole.sixDigits) if (mk.roleCodes.sixDigits.has(d)) { overlap = true; break; }
        if (!overlap) continue;
      }
      if (audioRole.nikkeCodes.size && mk.roleCodes.nikkeCodes.size) {
        const base = (code) => String(code).split('_')[0];
        let overlap = false;
        for (const c of audioRole.nikkeCodes) {
          if ([...mk.roleCodes.nikkeCodes].some((k) => base(k) === base(c))) { overlap = true; break; }
        }
        if (!overlap) continue;
      }

      let score = 0;
      // 1. 6 位完整角色编号精确命中（最高优先级；char/illust/cutscene 前缀视为同一角色）
      let sixHit = false;
      for (const d of audioRole.sixDigits) {
        if (mk.roleCodes.sixDigits.has(d)) { sixHit = true; break; }
      }
      if (sixHit) {
        score = 120;
        if (clipInfo.kind === 'cutscene') score += mk.isCutsceneModel ? 6 : 2;
        else score += mk.isCutsceneModel ? -8 : 4;
      }
      // 2. 目录段精确匹配
      for (const seg of dirSegments) {
        const segLow = seg.toLowerCase();
        const segNorm = normalizeToken(seg);
        if (mk.rawSet.has(segLow)) score = Math.max(score, 100 + Math.min(12, segLow.length));
        else if (segNorm && mk.keys.includes(segNorm)) score = Math.max(score, 92 + Math.min(10, segNorm.length));
      }
      // 3. NIKKE 编号精确命中（例：vo_c018_touch.ogg 命中 c018_00_skillcut / c018_00_aim）
      for (const code of audioRole.nikkeCodes) {
        if (mk.rawSet.has(code)) score = Math.max(score, code.includes('_') ? 98 : 92);
      }
      // 4. 文件名精确或前缀/分段匹配
      const stemLow = fileStem.toLowerCase();
      const stemNorm = normalizeToken(fileStem);
      for (const raw of mk.rawList) {
        if (raw.length < 2) continue;
        if (
          stemLow === raw ||
          stemLow.startsWith(raw + '_') ||
          stemLow.startsWith(raw + '-') ||
          stemLow.startsWith(raw + ' ') ||
          stemLow.includes('_' + raw + '_') ||
          stemLow.includes('-' + raw + '-') ||
          stemLow.endsWith('_' + raw)
        ) {
          score = Math.max(score, 85 + Math.min(10, raw.length));
          break;
        }
      }
      // 5. 归一化前缀匹配：必须从开头命中，绝不使用「子串包含」，避免 c100 抢走 c1000 的语音
      for (const key of mk.keys) {
        if (key.length >= 3 && (stemNorm === key || stemNorm.startsWith(key))) {
          score = Math.max(score, 70 + Math.min(10, key.length));
          break;
        }
      }

      if (score > bestScore) {
        bestScore = score;
        bestModels = [mk];
      } else if (score > 0 && score === bestScore) {
        // 同角色的多个形态（如 c018_00_aim / c018_00_cover）共享语音；不同角色编号绝不并列
        if (bestModels.length && sharesIdentity(bestModels[0], mk)) bestModels.push(mk);
      }
    }

    if (bestModels.length && bestScore >= 70) {
      for (const bm of bestModels) {
        if (!matched.has(bm.model.id)) matched.set(bm.model.id, []);
        matched.get(bm.model.id).push(entry);
      }
    } else {
      unmatched.push(entry);
    }
  }

  return { matched, unmatched };
}

/**
 * 为指定资源生成标准语音接口 JSON 示例模板（兼容 arthub.skin 与本地/远程接口）
 */
export function buildSampleVoiceManifest(item, packId = '') {
  const id = item?.id || 'model_id';
  const name = item?.name || '示例角色';
  return {
    version: 1,
    resourceId: id,
    resourceName: name,
    packId: packId || '',
    baseUrl: './voices/',
    clips: [
      { name: 'touch_01.ogg', title: '点击台词 1', category: 'touch', trigger: 'touch_head', url: 'touch_01.ogg' },
      { name: 'touch_02.ogg', title: '点击台词 2', category: 'touch', trigger: 'touch_body', url: 'touch_02.ogg' },
      { name: 'login_01.ogg', title: '登录问候', category: 'greeting', trigger: 'login', url: 'login_01.ogg' },
      { name: 'love_01.ogg', title: '好感台词', category: 'love', trigger: 'wedding', url: 'love_01.ogg' },
      { name: 'skill_01.ogg', title: '技能语音', category: 'battle', trigger: 'skill', url: 'skill_01.ogg' },
    ],
  };
}

/* ==================== IndexedDB 持久化层 ==================== */

let dbPromise = null;

function openVoiceDB() {
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') {
      reject(new Error('当前环境不支持 IndexedDB'));
      return;
    }
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_BINDINGS)) db.createObjectStore(STORE_BINDINGS, { keyPath: 'key' });
      if (!db.objectStoreNames.contains(STORE_BLOBS)) db.createObjectStore(STORE_BLOBS, { keyPath: 'fileKey' });
      if (!db.objectStoreNames.contains(STORE_PACK_CFG)) db.createObjectStore(STORE_PACK_CFG, { keyPath: 'packId' });
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error || new Error('无法打开语音存储库'));
  });
  return dbPromise;
}

function reqPromise(req) {
  return new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

function txPromise(tx) {
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error || new Error('存储事务中止'));
  });
}

export async function getPackVoiceConfig(packId) {
  if (!packId) return null;
  try {
    const db = await openVoiceDB();
    return (await reqPromise(db.transaction([STORE_PACK_CFG], 'readonly').objectStore(STORE_PACK_CFG).get(String(packId)))) || null;
  } catch {
    return null;
  }
}

export async function savePackVoiceConfig(packId, patch = {}) {
  const db = await openVoiceDB();
  const prev = (await getPackVoiceConfig(packId)) || { packId: String(packId) };
  const next = {
    ...prev,
    ...patch,
    packId: String(packId),
    updatedAt: Date.now(),
  };
  const tx = db.transaction([STORE_PACK_CFG], 'readwrite');
  tx.objectStore(STORE_PACK_CFG).put(next);
  await txPromise(tx);
  return next;
}

export async function getVoiceBinding(packId, modelId) {
  if (!packId || !modelId) return null;
  try {
    const db = await openVoiceDB();
    return (await reqPromise(db.transaction([STORE_BINDINGS], 'readonly').objectStore(STORE_BINDINGS).get(bindingKey(packId, modelId)))) || null;
  } catch {
    return null;
  }
}

export async function listPackVoiceBindings(packId) {
  if (!packId) return new Map();
  try {
    const db = await openVoiceDB();
    const all = await reqPromise(db.transaction([STORE_BINDINGS], 'readonly').objectStore(STORE_BINDINGS).getAll());
    const map = new Map();
    for (const rec of all || []) {
      if (rec && rec.packId === String(packId)) map.set(rec.modelId, rec);
    }
    return map;
  } catch {
    return new Map();
  }
}

export async function saveVoiceBinding(packId, modelId, patch = {}) {
  const db = await openVoiceDB();
  const key = bindingKey(packId, modelId);
  const prev = (await getVoiceBinding(packId, modelId)) || {
    key,
    packId: String(packId),
    modelId: String(modelId),
    clips: [],
  };
  const next = {
    ...prev,
    ...patch,
    key,
    packId: String(packId),
    modelId: String(modelId),
    updatedAt: Date.now(),
  };
  const tx = db.transaction([STORE_BINDINGS], 'readwrite');
  tx.objectStore(STORE_BINDINGS).put(next);
  await txPromise(tx);
  return next;
}

export async function deleteVoiceBinding(packId, modelId) {
  const db = await openVoiceDB();
  const key = bindingKey(packId, modelId);
  const prev = await getVoiceBinding(packId, modelId);
  const tx = db.transaction([STORE_BINDINGS, STORE_BLOBS], 'readwrite');
  tx.objectStore(STORE_BINDINGS).delete(key);
  if (prev && Array.isArray(prev.clips)) {
    const blobStore = tx.objectStore(STORE_BLOBS);
    for (const c of prev.clips) {
      if (c && c.fileKey) blobStore.delete(c.fileKey);
    }
  }
  await txPromise(tx);
}

export async function putVoiceBlobs(entries) {
  if (!entries.length) return;
  const db = await openVoiceDB();
  const chunk = 30;
  for (let i = 0; i < entries.length; i += chunk) {
    const slice = entries.slice(i, i + chunk);
    const tx = db.transaction([STORE_BLOBS], 'readwrite');
    const store = tx.objectStore(STORE_BLOBS);
    for (const e of slice) {
      store.put({ fileKey: e.fileKey, blob: e.blob, size: e.blob.size, mime: e.blob.type || audioMimeOf(e.name) });
    }
    await txPromise(tx);
  }
}

export async function getVoiceBlob(fileKey) {
  if (!fileKey) return null;
  try {
    const db = await openVoiceDB();
    const rec = await reqPromise(db.transaction([STORE_BLOBS], 'readonly').objectStore(STORE_BLOBS).get(fileKey));
    return rec ? rec.blob : null;
  } catch {
    return null;
  }
}

/* ==================== 音频文件/ZIP 读取 ==================== */

async function extractZipAudio(file) {
  const { unzip } = await import('./vendor/fflate-0.8.3.mjs');
  const buf = new Uint8Array(await file.arrayBuffer());
  const entries = await new Promise((resolve, reject) => {
    unzip(buf, {
      filter: (entry) => {
        if (entry.name.endsWith('/')) return false;
        const p = normalizePath(entry.name);
        return !!p && !IGNORE_RE.test(p) && (AUDIO_EXT_RE.test(p) || /\.json$/i.test(p));
      },
    }, (err, res) => (err ? reject(new Error('无法解压语音 ZIP：' + err.message)) : resolve(res)));
  });
  const audios = [];
  const manifests = [];
  for (const [entryPath, bytes] of Object.entries(entries)) {
    const rel = normalizePath(entryPath);
    if (!rel || IGNORE_RE.test(rel) || !bytes || !bytes.byteLength) continue;
    if (AUDIO_EXT_RE.test(rel)) {
      const name = baseName(rel);
      audios.push({ path: rel, name, blob: new Blob([bytes], { type: audioMimeOf(name) }), size: bytes.byteLength });
    } else if (/(?:voice|audio|sound|index|manifest).*\.json$/i.test(rel)) {
      try {
        const text = new TextDecoder().decode(bytes);
        manifests.push({ path: rel, data: JSON.parse(text) });
      } catch {}
    }
  }
  return { audios, manifests };
}

export async function collectVoiceFiles(fileList) {
  const audios = [];
  const manifests = [];
  let skipped = 0;
  for (const file of Array.from(fileList || [])) {
    const rawPath = normalizePath(file.webkitRelativePath || file.relativePath || file.name || '');
    if (!rawPath || IGNORE_RE.test(rawPath)) continue;
    if (/\.zip$/i.test(rawPath) || file.type === 'application/zip') {
      const z = await extractZipAudio(file);
      audios.push(...z.audios);
      manifests.push(...z.manifests);
    } else if (AUDIO_EXT_RE.test(rawPath)) {
      const name = baseName(rawPath);
      const blob = file.type ? file : new Blob([file], { type: audioMimeOf(name) });
      audios.push({ path: rawPath, name, blob, size: file.size });
    } else if (/\.json$/i.test(rawPath)) {
      try {
        const text = await file.text();
        manifests.push({ path: rawPath, data: JSON.parse(text) });
      } catch {
        skipped += 1;
      }
    } else {
      skipped += 1;
    }
  }
  return { audios, manifests, skipped };
}

/**
 * 为单个资源导入本地音频文件/文件夹/ZIP（追加或替换）
 */
export async function importVoicesForModel(packId, item, fileList, { replace = false } = {}) {
  const { audios, manifests, skipped } = await collectVoiceFiles(fileList);
  const key = bindingKey(packId, item.id);
  const prev = replace ? null : await getVoiceBinding(packId, item.id);
  const existingClips = (prev && Array.isArray(prev.clips)) ? [...prev.clips] : [];
  const blobWrites = [];

  for (const a of audios) {
    const fileKey = `${key}::${a.path.toLowerCase()}`;
    const info = classifyVoiceClip(a.name, a.path);
    blobWrites.push({ fileKey, name: a.name, blob: a.blob });
    const idx = existingClips.findIndex((c) => c.fileKey === fileKey);
    const clip = {
      id: 'loc_' + a.path.toLowerCase(),
      name: a.name,
      title: info.title,
      category: info.category,
      kind: info.kind,
      trigger: info.trigger,
      affinity: info.affinity || 'normal',
      fileKey,
      mime: a.blob.type || audioMimeOf(a.name),
      size: a.size || a.blob.size,
      source: 'local',
    };
    if (idx >= 0) existingClips[idx] = clip;
    else existingClips.push(clip);
  }

  let manifestClipsCount = 0;
  for (const m of manifests) {
    const parsed = parseVoiceManifest(m.data, { modelId: item.id, modelName: item.name, modelDir: item.dir });
    for (const c of parsed.clips) {
      if (!existingClips.some((x) => x.url && x.url === c.url)) {
        existingClips.push(c);
        manifestClipsCount += 1;
      }
    }
  }

  if (!blobWrites.length && !manifestClipsCount) {
    throw new Error('未找到支持的音频文件（支持 MP3 / OGG / OPUS / WAV / M4A / AAC / FLAC）或有效语音清单 JSON');
  }

  await putVoiceBlobs(blobWrites);
  const binding = await saveVoiceBinding(packId, item.id, {
    modelName: item.name || item.id,
    sourceMode: blobWrites.length ? 'local' : (prev?.sourceMode || 'index'),
    clips: existingClips,
  });

  return {
    binding,
    importedAudio: blobWrites.length,
    importedManifest: manifestClipsCount,
    skipped,
  };
}

/**
 * 批量导入整包语音 ZIP / 文件夹并自动匹配到资源库中的所有模型
 */
export async function batchImportVoicesForPack(packId, models, fileList) {
  const { audios, manifests, skipped } = await collectVoiceFiles(fileList);

  let manifestUpdatedModels = 0;
  let audioMatchedModels = 0;
  let audioImportedCount = 0;
  let unmatchedCount = 0;

  // 若包含 arthub.skin v2 全局语音索引，存入资源库级配置
  for (const m of manifests) {
    if (m.data && m.data.clips && m.data.voiceSets) {
      await savePackVoiceConfig(packId, {
        indexJson: m.data,
        indexFileName: baseName(m.path),
        indexSource: 'user',
      });
      for (const model of models || []) {
        const hit = matchArthubVoiceSet(m.data, model.id, model.name, model.dir);
        if (hit) manifestUpdatedModels += 1;
      }
    }
  }

  if (audios.length) {
    const { matched, unmatched } = matchAudioFilesToModels(audios, models);
    unmatchedCount = unmatched.length;

    for (const [modelId, list] of matched.entries()) {
      const model = models.find((m) => m.id === modelId);
      if (!model) continue;
      const key = bindingKey(packId, modelId);
      const prev = await getVoiceBinding(packId, modelId);
      const existingClips = (prev && Array.isArray(prev.clips)) ? [...prev.clips] : [];
      const blobWrites = [];
      for (const a of list) {
        const fileKey = `${key}::${a.path.toLowerCase()}`;
        const info = classifyVoiceClip(a.name, a.path);
        blobWrites.push({ fileKey, name: a.name, blob: a.blob });
        const idx = existingClips.findIndex((c) => c.fileKey === fileKey);
        const clip = {
          id: 'loc_' + a.path.toLowerCase(),
          name: a.name,
          title: info.title,
          category: info.category,
          kind: info.kind,
          trigger: info.trigger,
          affinity: info.affinity || 'normal',
          fileKey,
          mime: a.blob.type || audioMimeOf(a.name),
          size: a.size || a.blob.size,
          source: 'local',
        };
        if (idx >= 0) existingClips[idx] = clip;
        else existingClips.push(clip);
      }
      await putVoiceBlobs(blobWrites);
      await saveVoiceBinding(packId, modelId, {
        modelName: model.name || modelId,
        sourceMode: 'local',
        clips: existingClips,
      });
      audioMatchedModels += 1;
      audioImportedCount += blobWrites.length;
    }
  }

  if (!audioImportedCount && !manifestUpdatedModels) {
    throw new Error(audios.length
      ? `检测到 ${audios.length} 个音频文件，但未能与当前资源库的模型名或目录匹配（建议将音频按角色名分目录，或在单个角色的「声音」面板直接导入）`
      : '未找到支持的音频文件或语音索引 JSON');
  }

  return {
    audioMatchedModels,
    audioImportedCount,
    manifestUpdatedModels,
    unmatchedCount,
    skipped,
  };
}

/**
 * 解析某个资源的完整语音列表（合并：本地绑定 + 外部/模板接口 + arthub.skin 索引 + 资源包同目录音频）
 */
/**
 * 一键智能识别并绑定语音：
 * - 自动按角色名 / 目录 / 编号（如 c018_00_skillcut -> c018_00 / c018）匹配到资源库中的所有对应角色；
 * - 若指定了当前查看的角色（fallbackModel）且部分音频未带角色前缀，则自动兜底绑定到当前角色，做到真正“一键搞定”。
 */
export async function smartAutoBindVoices(packId, models, fileList, { fallbackModel = null } = {}) {
  const { audios, manifests, skipped } = await collectVoiceFiles(fileList);

  let manifestUpdatedModels = 0;
  let audioMatchedModels = 0;
  let audioImportedCount = 0;
  let fallbackCount = 0;
  let unmatchedCount = 0;

  // 1. 识别 arthub.skin v2 全局索引或单角色清单
  for (const m of manifests) {
    if (m.data && m.data.clips && m.data.voiceSets) {
      await savePackVoiceConfig(packId, {
        indexJson: m.data,
        indexFileName: baseName(m.path),
        indexSource: 'user',
      });
      for (const model of models || []) {
        const hit = matchArthubVoiceSet(m.data, model.id, model.name, model.dir);
        if (hit) manifestUpdatedModels += 1;
      }
    } else if (fallbackModel && m.data) {
      const parsed = parseVoiceManifest(m.data, {
        modelId: fallbackModel.id,
        modelName: fallbackModel.name,
        modelDir: fallbackModel.dir,
      });
      if (parsed.clips.length) {
        const prev = await getVoiceBinding(packId, fallbackModel.id);
        const existingClips = (prev && Array.isArray(prev.clips)) ? [...prev.clips] : [];
        let added = 0;
        for (const c of parsed.clips) {
          if (!existingClips.some((x) => x.url && x.url === c.url)) {
            existingClips.push(c);
            added += 1;
          }
        }
        if (added) {
          await saveVoiceBinding(packId, fallbackModel.id, {
            modelName: fallbackModel.name || fallbackModel.id,
            sourceMode: prev?.sourceMode || 'index',
            clips: existingClips,
          });
          manifestUpdatedModels += 1;
        }
      }
    }
  }

  // 2. 自动识别并绑定音频
  if (audios.length) {
    const { matched, unmatched } = matchAudioFilesToModels(audios, models || []);
    // 若在单角色界面导入了一批无前缀的普通音频，才允许兜底绑定到当前角色；
    // 多角色资源库里绝不兜底，否则会把别人的语音全部塞给当前角色（串音根因之一）。
    if (unmatched.length && fallbackModel && (models || []).length <= 1) {
      if (!matched.has(fallbackModel.id)) matched.set(fallbackModel.id, []);
      matched.get(fallbackModel.id).push(...unmatched);
      fallbackCount = unmatched.length;
      unmatchedCount = 0;
    } else {
      unmatchedCount = unmatched.length;
    }

    for (const [modelId, list] of matched.entries()) {
      const model = (models || []).find((m) => m.id === modelId) || (fallbackModel && fallbackModel.id === modelId ? fallbackModel : null);
      if (!model || !list.length) continue;
      const key = bindingKey(packId, modelId);
      const prev = await getVoiceBinding(packId, modelId);
      const existingClips = (prev && Array.isArray(prev.clips)) ? [...prev.clips] : [];
      const blobWrites = [];
      for (const a of list) {
        const fileKey = `${key}::${a.path.toLowerCase()}`;
        const info = classifyVoiceClip(a.name, a.path);
        blobWrites.push({ fileKey, name: a.name, blob: a.blob });
        const idx = existingClips.findIndex((c) => c.fileKey === fileKey);
        const clip = {
          id: 'loc_' + a.path.toLowerCase(),
          name: a.name,
          title: info.title,
          category: info.category,
          kind: info.kind,
          trigger: info.trigger,
          affinity: info.affinity || 'normal',
          fileKey,
          mime: a.blob.type || audioMimeOf(a.name),
          size: a.size || a.blob.size,
          source: 'local',
        };
        if (idx >= 0) existingClips[idx] = clip;
        else existingClips.push(clip);
      }
      await putVoiceBlobs(blobWrites);
      await saveVoiceBinding(packId, modelId, {
        modelName: model.name || modelId,
        sourceMode: 'local',
        clips: existingClips,
      });
      audioMatchedModels += 1;
      audioImportedCount += blobWrites.length;
    }
  }

  if (!audioImportedCount && !manifestUpdatedModels) {
    throw new Error(audios.length
      ? `检测到 ${audios.length} 个音频，但未能识别对应角色（请确认文件名或目录包含角色名/编号，或在角色界面导入）`
      : '未找到支持的音频文件（支持 MP3 / OGG / WAV / M4A / FLAC / ZIP）');
  }

  return {
    audioMatchedModels,
    audioImportedCount,
    manifestUpdatedModels,
    fallbackCount,
    unmatchedCount,
    skipped,
  };
}

export async function resolveVoicesForModel(packId, item, options = {}) {
  if (!packId || !item) return { clips: [], sources: [], endpointUrl: '', binding: null, error: '' };
  const [binding, packCfg] = await Promise.all([
    getVoiceBinding(packId, item.id),
    getPackVoiceConfig(packId),
  ]);

  const includeCutscene = options.includeCutscene === true;
  const includeSfx = options.includeSfx === true;
  const all = [];
  const sources = [];
  const seenKey = new Map();
  let error = '';

  // 去重键统一用「真实文件地址」优先，避免同一文件因 fileKey/id 不同在列表里出现两份。
  const pushClip = (clip, { fuzzy = false } = {}) => {
    if (!clip) return false;
    const dedup = String(clip.url || clip.fileKey || clip.id || '');
    if (!dedup) return false;
    const previous = seenKey.get(dedup);
    if (previous) {
      // A cached binding may predate subtitles. Keep its local URL and id,
      // and let the exact index supply the missing metadata on first load.
      if (!fuzzy && previous.source !== 'local') {
        Object.assign(previous, voiceFields(clip));
        if (clip.cue || previous._fuzzy) previous.trigger = clip.cue || clip.trigger || previous.trigger;
        previous._fuzzy = false;
      }
      return false;
    }
    const entry = { ...clip, _fuzzy: !!fuzzy };
    seenKey.set(dedup, entry);
    all.push(entry);
    return true;
  };

  // 1. 本地已导入的语音（IndexedDB）或资源包内直连的音频
  if (binding && Array.isArray(binding.clips) && binding.clips.length) {
    let localCount = 0;
    let packCount = 0;
    for (const c of binding.clips) {
      if (!c) continue;
      // 精确清单/手动导入算精确来源；旧版模糊匹配留下的包内绑定算模糊来源
      const exact = c.exact === true || c.source === 'local' || c.source === 'endpoint';
      if (pushClip({ ...c, source: c.source || 'local' }, { fuzzy: c.source === 'pack' && !exact })) {
        if (c.source === 'pack') packCount += 1;
        else localCount += 1;
      }
    }
    if (localCount) sources.push('本机导入');
    if (packCount) sources.push('资源包');
  }

  // 2. 资源包自带音频（pack-catalog 扫描的同目录 / Live2D Sound）——模糊来源
  if (Array.isArray(item.voices) && item.voices.length) {
    const base = `/__packs/${encodeURIComponent(packId)}/files/`;
    for (const v of item.voices) {
      const rel = typeof v === 'string' ? v : (v.rel || v.path || '');
      if (!rel) continue;
      const name = (typeof v === 'object' && v.name) || baseName(rel);
      const info = classifyVoiceClip(name, rel);
      const url = base + rel.split('/').map(encodeURIComponent).join('/');
      pushClip({
        id: 'pack_' + rel,
        name,
        title: (typeof v === 'object' && v.title) || info.title,
        category: (typeof v === 'object' && v.category) || info.category,
        kind: (typeof v === 'object' && v.kind) || info.kind,
        trigger: (typeof v === 'object' && (v.cue || v.trigger)) || info.trigger,
        ...voiceFields(v),
        url,
        fileKey: 'pack::' + rel,
        source: 'pack',
      }, { fuzzy: true });
    }
    sources.push('资源包内置');
  }

  // 3. 资源库级语音索引（精确清单优先：arthub-voices.json / voices.json / audio-map.json / scene.json）
  if (packCfg && packCfg.indexJson) {
    const parsed = parseVoiceManifest(packCfg.indexJson, {
      modelId: item.id,
      modelName: item.name,
      modelDir: item.dir,
      baseUrl: packCfg.indexBaseUrl || '',
      voiceSetId: binding?.voiceSetId || '',
    });
    if (parsed.clips.length) {
      for (const c of parsed.clips) pushClip({ ...c, exact: true });
      // 精确清单命中即标注来源（即使与已绑定音频去重也不要隐藏来源）
      sources.push(packCfg.indexFileName ? `语音索引 ${packCfg.indexFileName}` : '语音索引');
    }
  }

  // 4. 资源级接口 URL 或 资源库级接口模板（如 https://.../voices/{id}.json）
  const endpointUrl = (binding && binding.endpointUrl)
    || (packCfg && packCfg.endpointTemplate ? resolveEndpointTemplate(packCfg.endpointTemplate, item, packId) : '');

  if (endpointUrl && !options.skipRemote) {
    try {
      const res = await fetch(endpointUrl, { cache: 'no-store' });
      if (!res.ok) throw new Error(`接口 HTTP ${res.status}`);
      const ctype = (res.headers.get('content-type') || '').toLowerCase();
      if (ctype.startsWith('audio/') || AUDIO_EXT_RE.test(endpointUrl.split('?')[0])) {
        const name = baseName(endpointUrl.split('?')[0]) || '远程语音';
        const info = classifyVoiceClip(name, endpointUrl);
        pushClip({ id: 'ep_' + endpointUrl, name, title: info.title, category: info.category, kind: info.kind, trigger: info.trigger, affinity: info.affinity || 'normal', url: endpointUrl, source: 'endpoint', exact: true });
      } else {
        const json = await res.json();
        const baseForJson = binding?.baseUrl || endpointUrl;
        const parsed = parseVoiceManifest(json, {
          modelId: item.id,
          modelName: item.name,
          modelDir: item.dir,
          baseUrl: baseForJson,
          voiceSetId: binding?.voiceSetId || '',
        });
        for (const c of parsed.clips) pushClip({ ...c, exact: true });
      }
      sources.push('语音接口');
    } catch (err) {
      error = `语音接口连接失败：${(err && err.message) || err}`;
    }
  }

  // 5. 服务端/垫片标准每资源语音接口（/__packs/{packId}/voices/{modelId}，404 静默跳过以兼容旧版 ArtHub.exe）
  // The bundled Windows and Android pack providers have no /voices route.
  // A configured endpoint is still handled separately above.
  if (!options.skipServerProbe && !endpointUrl && !globalThis.ArtHubLibraries) {
    try {
      const apiUrl = `/__packs/${encodeURIComponent(packId)}/voices/${encodeURIComponent(item.id)}`;
      const res = await fetch(apiUrl, { cache: 'no-store' });
      if (res.ok) {
        const json = await res.json();
        const parsed = parseVoiceManifest(json, {
          modelId: item.id,
          modelName: item.name,
          modelDir: item.dir,
          baseUrl: json.baseUrl || `/__packs/${encodeURIComponent(packId)}/files/`,
        });
        if (parsed.clips.length) {
          let added = 0;
          for (const c of parsed.clips) if (pushClip({ ...c, exact: true })) added += 1;
          if (added && !sources.includes('资源接口')) sources.push('资源接口');
        }
      }
    } catch {
      /* 桌面旧版 ArtHub.exe 无此路由时静默忽略 */
    }
  }

  // 精确清单优先：命中精确来源时，丢弃目录扫描 / 旧版模糊绑定带来的包内音频
  const hasExact = all.some((c) => !c._fuzzy && (c.source === 'pack' || c.source === 'endpoint'));
  let clips = hasExact ? all.filter((c) => !c._fuzzy) : all;

  // 普通立绘默认只挂载立绘语音；技能过场语音/音效只在过场舞台按需挂载
  clips = clips.filter((c) => {
    const kind = normalizeVoiceKind(c.kind, c.category === 'sfx' ? 'sfx' : 'portrait');
    c.kind = kind;
    if (kind === 'cutscene' && !includeCutscene) return false;
    if (kind === 'sfx' && !includeSfx) return false;
    return true;
  });
  for (const c of clips) delete c._fuzzy;
  await enrichAzurTakes(packId, item, packCfg?.indexJson, clips);

  return {
    clips,
    sources,
    endpointUrl,
    binding,
    packCfg,
    error,
    exact: hasExact,
    includeCutscene,
  };
}

/* ---------- 场景矩形互动：点位命中 → audioId ---------- */

const ccInteractionCache = new Map();

export async function loadCrossCoreInteractionModel(packId, model) {
  if (!packId || !model) return null;
  const rawDir = String(model.dir || '').replace(/\\/g, '/').replace(/^\/+|\/+$/g, '');
  const dir = rawDir.split('/').filter(Boolean).pop() || '';
  if (!dir) return null;

  let target = null;
  // 1) 优先直接读取该模型目录下的 interaction/model.json（与网站导出原文件 ZIP 结构一致）
  const modelJsonCandidates = rawDir ? [`${rawDir}/interaction/model.json`, `${dir}/interaction/model.json`] : [`${dir}/interaction/model.json`];
  for (const rel of new Set(modelJsonCandidates)) {
    try {
      const res = await fetch(packFileUrl(packId, rel), { cache: 'no-store' });
      if (!res.ok) continue;
      const json = await res.json();
      if (json && Array.isArray(json.actions)) { target = json; break; }
    } catch { /* 试下一个位置 */ }
  }

  // 2) 回退到整包 interaction/catalog/catalog.json(.gz)
  if (!target) {
    let index = ccInteractionCache.get(packId);
    if (index === undefined) {
      index = null;
      for (const rel of ['interaction/catalog/catalog.json.gz', 'interactive/catalog.json', 'interaction/catalog/catalog.json']) {
        try {
          const res = await fetch(packFileUrl(packId, rel), { cache: 'no-store' });
          if (!res.ok) continue;
          const buf = await res.arrayBuffer();
          const json = /\.gz$/i.test(rel) && typeof DecompressionStream === 'function'
            ? JSON.parse(await new Response(new Response(buf).body.pipeThrough(new DecompressionStream('gzip'))).text())
            : JSON.parse(new TextDecoder().decode(buf));
          if (json && Array.isArray(json.models)) { index = json; break; }
        } catch { /* 试下一个位置 */ }
      }
      ccInteractionCache.set(packId, index);
    }
    if (index) {
      target = index.models.find((m) => m && (m.prefab === dir || (m.prefab && dir.includes(m.prefab)) || String(m.id) === String(model.id))) || null;
    }
  }
  if (!target || !Array.isArray(target.actions)) return null;

  const allAreas = [];
  for (const action of target.actions) {
    if (!action || action.sName === 'in') continue;
    const ids = Array.isArray(action.audioId) ? action.audioId.filter((n) => Number.isFinite(Number(n)) && Number(n) > 0).map(String) : [];
    // Links to the game's shop and other external destinations have no offline action.
    if (!String(action.sName || '').trim() && !ids.length) continue;
    const role = Number.isFinite(Number(action.role)) && Number(action.role) > 0 ? Number(action.role) : 1;
    const hidden = action.content?.isHide !== undefined;
    const gesture = Number(action.gesture || 0);
    const label = String(action.sName || (action.content?.changerole ? '切换状态' : '') || (action.index != null ? `点位 ${action.index}` : ''));
    // 站点语义：areas[0] = [中心x, 中心y, 宽, 高, 旋转角度(度)]，Spine 世界坐标
    const rect = Array.isArray(action.areas) ? action.areas[0] : null;
    if (!Array.isArray(rect) || rect.length < 4) continue;
    const [x, y, w, h, angle] = rect.map(Number);
    if (![x, y, w, h].every(Number.isFinite)) continue;
    if (!(w > 0) || !(h > 0)) continue;
    allAreas.push({
      index: action.index,
      cx: x, cy: y, halfW: w / 2, halfH: h / 2,
      angle: Number.isFinite(angle) ? angle : 0,
      role, hidden, gesture, ids, name: String(action.sName || ''), label,
    });
  }
  if (!allAreas.length) return null;
  // 按网站 InteractionController 初始规则过滤：只展示默认阶段（role=1）且非隐藏（content.isHide === undefined）的点位
  let activeAreas = allAreas.filter((a) => a.role === 1 && !a.hidden);
  if (!activeAreas.length) {
    const roles = [...new Set(allAreas.filter((a) => !a.hidden).map((a) => a.role))].sort((a, b) => a - b);
    activeAreas = roles.length ? allAreas.filter((a) => a.role === roles[0] && !a.hidden) : [];
  }
  return activeAreas.length ? { model: target, areas: activeAreas, allAreas } : null;
}

// 取命中里面积最小的一块（越具体优先），没命中返回 null
export function pickCrossCoreArea(areas, point) {
  if (!Array.isArray(areas) || !point) return null;
  let best = null;
  for (const area of areas) {
    const dx = point.x - area.cx, dy = point.y - area.cy;
    const rad = (-area.angle || 0) * Math.PI / 180;
    const lx = dx * Math.cos(rad) - dy * Math.sin(rad);
    const ly = dx * Math.sin(rad) + dy * Math.cos(rad);
    if (Math.abs(lx) > area.halfW || Math.abs(ly) > area.halfH) continue;
    const size = area.halfW * area.halfH;
    if (!best || size < best.size) best = { ...area, size };
  }
  return best;
}
/* ==================== 自动识别与自动匹配 ==================== */

// 资源包里约定俗成的语音索引文件名：命中就零点击自动接管整库语音
// 按包内音频逻辑索引匹配（nikke-audio-logic.json / crosscore-audio-logic.json）
// 精确清单（voices.json / audio-map.json / scene.json 的音频映射）排在最前，优先于目录模糊匹配。
const PACK_AUTO_INDEX_NAMES = [
  'voices.json',
  'audio-map.json',
  'arthub-voices.json',
  'voice-index.json',
  'audio-index.json',
  'voice-sets.json',
  'audio-logic.json',
  'index/audio-logic.json',
  'index/nikke-audio-logic.json',
  'index/nikki-audio-logic.json',
  'index/crosscore-audio-logic.json',
  'index/voice-index.json',
  'scene.json',
];

function isUsableAutoVoiceIndex(json, fileName = '') {
  if (!json) return false;
  if (Array.isArray(json)) return json.length > 0;
  if (typeof json !== 'object') return false;
  if (json.clips || json.voiceSets || json.voices || json.lines || json.items || json.resources) return true;
  if (json.models || json.modelMap || json.audioMap || json.map) return true;
  if (/scene\.json$/i.test(fileName) || (json.prefabs && typeof json.prefabs === 'object')) {
    return (Array.isArray(json.audioFiles) && json.audioFiles.length > 0)
      || (Array.isArray(json.sfxFiles) && json.sfxFiles.length > 0)
      || (Array.isArray(json.audioTimeline) && json.audioTimeline.length > 0);
  }
  const keys = Object.keys(json).filter((k) => !/^(?:version|schema|baseUrl|name|id|type|generator|tool|createdAt|description)$/i.test(k));
  return keys.some((k) => Array.isArray(json[k]));
}

export const AZUR_HIT_CUES = {
  TouchHead: 'touch_head', TouchBody: 'touch_1', TouchSpecial: 'touch_2',
  touch_head: 'touch_head', touch_body: 'touch_1', touch_special: 'touch_2',
};

export function packFileUrl(packId, rel) {
  return `/__packs/${encodeURIComponent(packId)}/files/` + normalizePath(rel).split('/').map(encodeURIComponent).join('/');
}

/**
 * 资源包自带语音索引的自动加载：把 arthub-voices.json 之类的文件按约定放进资源库根目录，
 * 打开资源库时无需任何点击即可接管全部角色语音。
 */
export async function loadPackAutoVoiceIndex(packId, { probe = true, scannedAt = '', root } = {}) {
  if (!packId) return null;
  const cfg = await getPackVoiceConfig(packId);
  // Only the verified single-model manifest can move the automatic index.
  // Never reinterpret a user's manually assigned index or custom base URL.
  const oldRoot = cfg?.indexRoot || '';
  root = root ?? oldRoot;
  if (root && (!root.endsWith('/') || /[\\:\x00-\x1f]/.test(root) ||
      root.slice(0,-1).split('/').some(s => !s || s === '.' || s === '..'))) return null;
  const saved = cfg?.indexJson
    ? { skipped: true, name: cfg.indexFileName || '', json: cfg.indexJson, reason: 'already' } : null;
  // A re-export into the same folder can add text and variant without
  // changing any audio filenames. Refresh only the automatic ZIP index.
  const refresh = probe && saved && cfg.indexSource === 'pack-auto' && (oldRoot !== root ||
    (saved.name === 'voices.json' && cfg.indexJson.generator === 'ArtHub Web Raw Export' &&
      scannedAt && cfg.indexScannedAt !== scannedAt));
  if (saved && !refresh) return saved;
  if (!probe) return null;
  for (const name of refresh && oldRoot === root ? [saved.name] : PACK_AUTO_INDEX_NAMES) {
    let json = null;
    try {
      const res = await fetch(packFileUrl(packId, root + name), { cache: 'no-store' });
      if (!res.ok) continue;
      json = await res.json();
    } catch { continue; }
    if (!json || !isUsableAutoVoiceIndex(json, name)) continue;
    await savePackVoiceConfig(packId, {
      indexJson: json,
      indexFileName: name,
      indexRoot: root,
      indexBaseUrl: cfg?.indexBaseUrl && cfg.indexBaseUrl !== packFileUrl(packId, oldRoot)
        ? cfg.indexBaseUrl : packFileUrl(packId, root),
      indexSource: 'pack-auto',
      indexScannedAt: scannedAt,
    });
    return { name, json };
  }
  return saved;
}

function isDirectoryHandle(handle) {
  return Boolean(handle && handle.kind === 'directory' && typeof handle.values === 'function');
}

export async function dirPermission(handle, mode = 'read') {
  if (!isDirectoryHandle(handle)) return false;
  try {
    if (typeof handle.queryPermission === 'function' && (await handle.queryPermission({ mode })) === 'granted') return true;
    if (typeof handle.requestPermission !== 'function') return false;
    return (await handle.requestPermission({ mode })) === 'granted';
  } catch { return false; }
}

/**
 * 递归扫描一个目录句柄，收集所有音频文件（含子目录），路径使用相对资源库根的写法，
 * 这样可以直接拼成 /__packs/{packId}/files/<rel> 播放，不复制、不占额外空间。
 */
export async function scanVoiceDirectory(handle, { limit = 40000 } = {}) {
  const found = [];
  if (!isDirectoryHandle(handle)) return found;
  const walk = async (dir, prefix) => {
    const entries = [];
    try { for await (const entry of dir.values()) entries.push(entry); } catch { return; }
    for (const entry of entries) {
      if (found.length >= limit) return;
      const name = entry.name || '';
      if (!name || name === '__MACOSX' || name.startsWith('._') || name === '.DS_Store' || name === 'Thumbs.db') continue;
      const rel = prefix ? prefix + '/' + name : name;
      if (entry.kind === 'directory') await walk(entry, rel);
      else if (AUDIO_EXT_RE.test(name)) found.push({ path: rel, name, handle: entry });
    }
  };
  await walk(handle, '');
  return found;
}

export async function rememberVoiceDirectory(packId, handle, label = '') {
  if (!packId || !isDirectoryHandle(handle)) return null;
  return savePackVoiceConfig(packId, {
    voiceDirHandle: handle,
    voiceDirLabel: label || handle.name || '',
    voiceDirAt: Date.now(),
  });
}

export async function getRememberedVoiceDirectory(packId) {
  if (!packId) return null;
  const cfg = await getPackVoiceConfig(packId);
  return isDirectoryHandle(cfg && cfg.voiceDirHandle) ? cfg.voiceDirHandle : null;
}

export async function pickVoiceDirectory() {
  if (typeof window === 'undefined' || typeof window.showDirectoryPicker !== 'function') return null;
  try {
    return await window.showDirectoryPicker({ id: 'arthub-voice-folder', mode: 'read' });
  } catch { return null; }
}

export async function readDirectoryFiles(entries) {
  const files = [];
  for (const entry of entries || []) {
    try {
      const file = await entry.handle.getFile();
      Object.defineProperty(file, 'relativePath', { value: entry.path, configurable: true });
      files.push(file);
    } catch { /* 单个文件读失败忽略 */ }
  }
  return files;
}

/**
 * 把一批音频条目（{path,name}）按匹配规则绑定到模型上。
 * 绑定直接引用 /__packs/{packId}/files/<rel>，不复制音频、不占额外空间。
 */
export async function bindPackVoicesFromEntries(packId, models, entries) {
  const result = { matched: 0, clips: 0, audio: 0, reason: '', folder: '' };
  if (!packId || !Array.isArray(models) || !models.length) { result.reason = 'no-models'; return result; }
  let audios = (entries || []).filter((e) => e && AUDIO_EXT_RE.test(e.name || e.path || ''));
  result.audio = audios.length;
  if (!audios.length) { result.reason = 'no-audio'; return result; }

  // 递归挂载目录时同一文件可能出现多次，先按路径去重，避免语音绑定数量翻倍。
  const seenAudio = new Set();
  const uniqueAudios = [];
  for (const audio of audios) {
    const key = String(audio.path || audio.name || '').replace(/\\/g, '/').toLowerCase();
    if (!key || seenAudio.has(key)) continue;
    seenAudio.add(key);
    uniqueAudios.push(audio);
  }
  audios = uniqueAudios;
  const { matched } = matchAudioFilesToModels(audios, models);
  // 单模型资源库：音频文件名通常没有角色名/编号（例如 voice_01.ogg），
  // 桌面/手机规则会匹配不到。这里把整包音频全部归到唯一模型，
  // 保证「一次导入整包」后包内的语音能直接使用；多模型资源库仍按角色名/编号匹配。
  if ((models || []).length === 1) {
    const onlyId = models[0].id;
    const list = matched.get(onlyId) || [];
    const seen = new Set(list);
    for (const audio of audios) {
      if (!seen.has(audio)) {
        list.push(audio);
        seen.add(audio);
      }
    }
    if (list.length) matched.set(onlyId, list);
  }
  // 同一角色的多个形态（例如 illust_dating23_1 / illust_dating23_2）也视为一个角色：
  // 所有模型的「基础名」相同就把整包音频挂到每个形态上，避免多形态资源包语音完全识别不到。
  if ((models || []).length > 1) {
    const baseKey = (model) => String(model.name || model.id || '')
      .replace(/[_\-\s]*(?:\d+|[a-z])$/i, '')
      .toLowerCase();
    const keys = new Set(models.map(baseKey).filter(Boolean));
    if (keys.size === 1) {
      for (const model of models) {
        const list = matched.get(model.id) || [];
        const seen = new Set(list);
        for (const audio of audios) {
          if (!seen.has(audio)) {
            list.push(audio);
            seen.add(audio);
          }
        }
        if (list.length) matched.set(model.id, list);
      }
    }
  }
  for (const [modelId, list] of matched) {
    if (!list || !list.length) continue;
    const model = models.find((m) => m.id === modelId);
    if (!model) continue;
    const prev = await getVoiceBinding(packId, modelId);
    const prevClips = (prev && Array.isArray(prev.clips)) ? prev.clips : [];
    const kept = prevClips.filter((c) => c && c.source !== 'pack');
    const packClips = list.map((audio) => {
      const info = classifyVoiceClip(audio.name, audio.path);
      return {
        id: 'pack_' + audio.path,
        name: audio.name,
        title: info.title,
        category: info.category,
        kind: info.kind,
        trigger: info.trigger,
        affinity: info.affinity || 'normal',
        url: packFileUrl(packId, audio.path),
        fileKey: 'pack::' + audio.path,
        source: 'pack',
      };
    });
    // 签名带上分类与用途：以后调整分类规则时，旧绑定会自动重建一次
    const signature = packClips.map((c) => `${c.fileKey}|${c.category}|${c.kind || ''}|${c.trigger}|${c.affinity}`).sort().join('|');
    const unchanged = prev && prev.packSignature === signature && kept.length === prevClips.filter((c) => c && c.source !== 'pack').length;
    if (!unchanged) {
      await saveVoiceBinding(packId, modelId, {
        modelName: model.name || modelId,
        sourceMode: prev && prev.endpointUrl ? prev.sourceMode : 'pack',
        clips: [...kept, ...packClips],
        packSignature: signature,
      });
    }
    result.matched += 1;
    result.clips += packClips.length;
  }
  if (!result.matched) result.reason = 'unmatched';
  return result;
}

/**
 * 把资源包的「精确音频清单」落成每个模型的语音绑定：
 * 精确清单覆盖到的模型使用清单音频；清单存在但未覆盖的模型清掉旧的模糊包内绑定，避免继续串音。
 * 用户手动导入（source=local）的音频永远保留。
 */
export async function applyPackExactVoiceIndex(packId, models = []) {
  const result = { matched: 0, clips: 0, purged: 0, fileName: '', applied: false };
  if (!packId || !Array.isArray(models) || !models.length) return result;
  const cfg = await getPackVoiceConfig(packId);
  if (!cfg || !cfg.indexJson) return result;
  result.fileName = cfg.indexFileName || '';
  const baseUrl = cfg.indexBaseUrl || packFileUrl(packId, '');
  for (const model of models) {
    if (!model || !model.id) continue;
    const parsed = parseVoiceManifest(cfg.indexJson, {
      modelId: model.id,
      modelName: model.name,
      modelDir: model.dir,
      baseUrl,
    });
    const exact = (parsed.clips || []).filter((c) => c && c.exact && c.url);
    const prev = await getVoiceBinding(packId, model.id);
    const prevClips = (prev && Array.isArray(prev.clips)) ? prev.clips : [];
    const kept = prevClips.filter((c) => c && c.source !== 'pack');
    if (!exact.length) {
      if (prevClips.some((c) => c && c.source === 'pack')) {
        await saveVoiceBinding(packId, model.id, {
          modelName: model.name || model.id,
          sourceMode: prev && prev.endpointUrl ? prev.sourceMode : 'index',
          clips: kept,
          packSignature: 'exact:none',
        });
        result.purged += 1;
      }
      continue;
    }
    const packClips = exact.map((c) => {
      const rel = packRelFromUrl(packId, c.url) || c.rel;
      return {
        id: c.id,
        name: c.name,
        title: c.title,
        category: c.category,
        kind: c.kind,
        trigger: c.trigger,
        ...voiceFields(c),
        affinity: c.affinity || 'normal',
        url: c.url,
        fileKey: rel ? 'pack::' + rel : (c.fileKey || ''),
        ...(rel ? { rel } : {}),
        source: 'pack',
        exact: true,
      };
    });
    const signature = 'exact:2:' + (cfg.indexScannedAt || '') + ':' +
      packClips.map((c) => `${c.fileKey}|${c.kind || ''}|${c.category}|${c.trigger}`).sort().join('|');
    if (!prev || prev.packSignature !== signature) {
      await saveVoiceBinding(packId, model.id, {
        modelName: model.name || model.id,
        sourceMode: 'index',
        clips: [...kept, ...packClips],
        packSignature: signature,
      });
    }
    result.matched += 1;
    result.clips += packClips.length;
    result.applied = true;
  }
  return result;
}

function packRelFromUrl(packId, url) {
  let pathname = String(url || '');
  try {
    if (/^[a-z][a-z\d+.-]*:/i.test(pathname)) pathname = new URL(pathname).pathname;
    else if (pathname.startsWith('//')) pathname = new URL('http:' + pathname).pathname;
  } catch { /* 非标准 URL（blob/data）保持原样 */ }
  const base = `/__packs/${encodeURIComponent(packId)}/files/`;
  if (!pathname.startsWith(base)) return '';
  let rel = pathname.slice(base.length);
  try { rel = decodeURIComponent(rel); } catch { /* 保留原始编码 */ }
  return rel;
}

/**
 * 按各游戏自己的索引格式补语音（资源包里没有 arthub 通用索引时使用）：
 *  - Live2D 互动包：catalog/<模型名>.json.gz 里的 voiceBank → audio/cv-XXXX/ 台词
 *  - 场景互动包：index/crosscore-audio-logic.json 的 resourceVoiceSets 前缀匹配
 *  - 角色语音索引包：audio/index/roles/<roleId>.json 的 clips
 */
export async function autoBindPackLocalGuides(packId, models, { files = [] } = {}) {
  const result = { matched: 0, clips: 0, strategies: [] };
  if (!packId || !Array.isArray(models) || !models.length) return result;

  const readJsonMaybeGz = async (rel) => {
    try {
      const res = await fetch(packFileUrl(packId, rel), { cache: 'no-store' });
      if (!res.ok) return null;
      const buf = await res.arrayBuffer();
      if (/\.gz$/i.test(rel) && typeof DecompressionStream === 'function') {
        const text = await new Response(new Response(buf).body.pipeThrough(new DecompressionStream('gzip'))).text();
        return JSON.parse(text);
      }
      return JSON.parse(new TextDecoder().decode(buf));
    } catch { return null; }
  };

  const apply = async (model, clips, strategy) => {
    if (!clips.length) return false;
    const prev = await getVoiceBinding(packId, model.id);
    const kept = (prev && Array.isArray(prev.clips) ? prev.clips : []).filter((c) => c && c.source !== 'pack');
    const signature = 'guide:2:' + clips.map((c) => `${c.fileKey}|${c.category}|${c.trigger}|${c.affinity}`).sort().join('|');
    if (!(prev && prev.packSignature === signature)) {
      await saveVoiceBinding(packId, model.id, {
        modelName: model.name || model.id,
        sourceMode: prev && prev.endpointUrl ? prev.sourceMode : 'pack',
        clips: [...kept, ...clips],
        packSignature: signature,
      });
    }
    result.matched += 1;
    result.clips += clips.length;
    if (!result.strategies.includes(strategy)) result.strategies.push(strategy);
    return true;
  };

  // 1) Live2D 互动包：catalog/<name>.json.gz 里只有 voiceBank 和交互用的 wav 名，
  //    本地实际是 audio/<voiceBank>/*.ogg，所以用挂载到的文件清单按目录对上。
  const azurClips = async (model) => {
    const stem = String(model.name || '').replace(/\.model3\.json.*$/i, '') || String(model.dir || '').split('/').pop();
    if (!stem) return null;
    const cat = await readJsonMaybeGz(`catalog/${stem}.json.gz`) || await readJsonMaybeGz(`catalog/${stem}.json`);
    if (!cat || !cat.voiceBank) return null;
    const prefix = `audio/${cat.voiceBank}/`;
    const picked = (files || []).filter((rel) => rel.startsWith(prefix) && AUDIO_EXT_RE.test(rel));
    if (picked.length) {
      // catalog 的 activeClips 用 file → cue（touch_1 / touch_head / propose …）建索引，
      // 这样每个本地文件都知道自己对应哪一句，点击部位才能精确取到对应台词。
      const takes = indexVoiceTakes(cat.voice);
      return picked.map((rel) => {
        const name = rel.split('/').pop();
        const info = classifyVoiceClip(name, rel);
        const take = takes.get(voiceStem(name));
        const cue = take?.cue || '';
        const category = /^touch/i.test(cue) ? 'touch'
          : /^(propose|wedding)/i.test(cue) ? 'love'
          : /^(task|expedition|home|login|mail|mission|detail|profile|get|upgrade|feeling|main)/i.test(cue) ? 'greeting'
          : info.category;
        return {
          id: 'pack_' + rel, name, title: cue ? `${cue} · ${info.title}` : info.title,
          category, trigger: cue || info.trigger, affinity: info.affinity || 'normal',
          ...take,
          url: packFileUrl(packId, rel), fileKey: 'pack::' + rel, source: 'pack',
        };
      });
    }
    // 兜底：按 catalog 的 activeClips 拼 wav 路径（资源包里若真的是 wav 也能用）
    if (!cat.voice || !Array.isArray(cat.voice.activeClips)) return null;
    const clips = [];
    for (const c of cat.voice.activeClips) {
      const file = c.file || (c.url ? c.url.split('/').pop() : '');
      if (!file) continue;
      const rel = `audio/${cat.voiceBank}/${file}`;
      const info = classifyVoiceClip(file, `${c.cue || ''}/${file}`);
      clips.push({
        id: 'pack_' + rel, name: file, title: c.cue ? `${c.cue} · ${file}` : info.title,
        category: /love|wedding|feeling/i.test(`${c.cue} ${file}`) ? 'love' : info.category,
        trigger: c.cue || info.trigger,
        ...voiceFields(c),
        affinity: /love|wedding|feeling/i.test(`${c.cue} ${file}`) ? 'love' : 'normal',
        url: packFileUrl(packId, rel), fileKey: 'pack::' + rel, source: 'pack',
      });
    }
    return clips;
  };

  // 2) 场景互动包：resourceVoiceSets 前缀匹配（role_角色动态_<骨骼目录>_<资源名>）
  let ccIndex = null;
  let ccTried = false;
  const crossCoreClips = async (model) => {
    if (!ccTried) { ccTried = true; ccIndex = await readJsonMaybeGz('index/crosscore-audio-logic.json'); }
    if (!ccIndex || !ccIndex.resourceVoiceSets) return null;
    const dir = String(model.dir || '').split('/').filter(Boolean).pop() || '';
    if (!dir) return null;
    const key = Object.keys(ccIndex.resourceVoiceSets).find((k) => k.includes(dir) && ccIndex.voiceSets[ccIndex.resourceVoiceSets[k]]);
    if (!key) return null;
    const setId = String(ccIndex.resourceVoiceSets[key]);
    const set = ccIndex.voiceSets[setId] || {};
    const names = new Set();
    for (const group of Object.values(set)) for (const list of Object.values(group || {})) for (const n of list || []) names.add(n);
    const clips = [];
    for (const name of names) {
      const clip = ccIndex.clips[name];
      if (!clip || !clip.url) continue;
      let rel = clip.url.replace(/^\/+/, '');
      // 索引里写 .wav，本地可能只导出了 .ogg（反之亦然），按挂载清单换扩展名
      if (files.length && !files.includes(rel)) {
        const alt = /\.wav$/i.test(rel) ? rel.replace(/\.wav$/i, '.ogg') : /\.ogg$/i.test(rel) ? rel.replace(/\.ogg$/i, '.wav') : '';
        if (alt && files.includes(alt)) rel = alt;
      }
      const info = classifyVoiceClip(name, rel);
      clips.push({
        id: 'pack_' + rel, name, title: info.title, category: info.category, trigger: info.trigger,
        ...voiceFields(clip),
        affinity: info.affinity || 'normal', url: packFileUrl(packId, rel), fileKey: 'pack::' + rel, source: 'pack',
      });
    }
    return clips;
  };

  // 3) 角色语音索引包：audio/index/roles/<roleId>.json
  const richiClips = async (model) => {
    const base = String(model.dir || '').split('/').filter(Boolean).pop() || '';
    const digits = (base.match(/(\d{4,})/) || [])[1];
    if (!digits) return null;
    const candidates = [digits, digits.slice(0, 5), digits.slice(0, 6)].filter((v, i, a) => v && a.indexOf(v) === i);
    for (const roleId of candidates) {
      const role = await readJsonMaybeGz(`audio/index/roles/${roleId}.json`);
      if (!role || !Array.isArray(role.groups)) continue;
      const clips = [];
      for (const g of role.groups) {
        for (const c of g.clips || []) {
          if (!c.url) continue;
          const rel = c.url.replace(/^\/riichicity\/assets\//, '').replace(/^\/+/, '');
          const info = classifyVoiceClip(c.id || rel, `${roleId}/${c.id || ''}`);
          clips.push({
            id: 'pack_' + rel, name: c.id || rel, title: c.label || info.title,
            ...voiceFields(c),
            category: info.category, trigger: info.trigger, affinity: info.affinity || 'normal',
            url: packFileUrl(packId, rel), fileKey: 'pack::' + rel, source: 'pack',
          });
        }
      }
      if (clips.length) return clips;
    }
    return null;
  };

  // 4) 编号式语音包：语音文件按角色编号命名（Char003101_Damage_1.mp3 / Char000296_Int_Smile1_KR.mp3），
  //    模型名里带 char000101，按编号把该角色的过场语音与多阶段互动语音都绑上。
  const bd2Clips = async (model) => {
    const hay = `${model.name || ''} ${model.dir || ''}`;
    const code = /char[_-]?(\d{6})/i.exec(hay) || /(\d{6})/.exec(hay);
    if (!code) return null;
    const id = code[1];
    const re = new RegExp('char' + id + '[_\\-]', 'i');
    const picked = (files || []).filter((rel) => AUDIO_EXT_RE.test(rel) && re.test(rel.split('/').pop() || ''));
    if (!picked.length) return null;
    return picked.map((rel) => {
      const name = rel.split('/').pop();
      const info = classifyVoiceClip(name, rel);
      let category = info.category;
      if (info.kind === 'cutscene') category = 'cutscene';
      else if (/_int_/i.test(name)) category = 'touch';
      else if (/(damage|battle|attack|victory|dead|ready)/i.test(name)) category = 'battle';
      else if (/(smile|shy|fun|neutral|eat|special|happy)/i.test(name)) category = 'touch';
      return {
        id: 'pack_' + rel,
        name,
        title: name.replace(/\.\w+$/, ''),
        category,
        kind: info.kind,
        trigger: category,
        affinity: 'normal',
        url: packFileUrl(packId, rel),
        fileKey: 'pack::' + rel,
        source: 'pack',
      };
    });
  };

  const clipsFromRels = (picked) => picked.map((rel) => {
    const name = rel.split('/').pop();
    const info = classifyVoiceClip(name, rel);
    return {
      id: 'pack_' + rel, name, title: info.title, category: info.category, kind: info.kind,
      trigger: info.trigger, affinity: info.affinity || 'normal',
      url: packFileUrl(packId, rel), fileKey: 'pack::' + rel, source: 'pack',
    };
  });

  // 兜底 1（单模型语音目录）：没有 catalog 时，库里只有一个模型 + 一个 audio/cv-* 目录就直接结对
  const azurDirClips = async () => {
    if ((models || []).length !== 1) return null;
    const dirs = new Set();
    for (const rel of files) {
      const m = /^audio\/(cv-[^/]+)\//.exec(rel);
      if (m) dirs.add(m[1]);
    }
    if (dirs.size !== 1) return null;
    const bank = [...dirs][0];
    const picked = files.filter((rel) => rel.startsWith(`audio/${bank}/`) && AUDIO_EXT_RE.test(rel));
    return picked.length ? clipsFromRels(picked) : null;
  };

  // 兜底 2（交错）：模型目录名里含 audio/cv/<名字>（如 10010_skin_alps03_spine 含 alps）
  const crossNameClips = async (model) => {
    const dir = String(model.dir || '').split('/').filter(Boolean).pop() || '';
    if (!dir) return null;
    const names = new Set();
    for (const rel of files) {
      const m = /^audio\/cv\/([^/]+)\//.exec(rel);
      if (m) names.add(m[1]);
    }
    const lowDir = dir.toLowerCase();
    const hit = [...names].find((n) => n.length >= 3 && lowDir.includes(n.toLowerCase()));
    if (!hit) return null;
    const picked = files.filter((rel) => rel.startsWith(`audio/cv/${hit}/`) && AUDIO_EXT_RE.test(rel));
    return picked.length ? clipsFromRels(picked) : null;
  };

  // 兜底 3（麻雀）：模型 spine_10001 ↔ audio/files/audios_10001（按数字对上）
  const richiDigitsClips = async (model) => {
    const base = String(model.dir || '').split('/').filter(Boolean).pop() || '';
    const digits = (base.match(/(\d{4,})/) || [])[1];
    if (!digits) return null;
    const folders = new Set();
    for (const rel of files) {
      const m = /^audio\/files\/(audios_[^/]+)\//.exec(rel);
      if (m) folders.add(m[1]);
    }
    const hit = [...folders].find((f) => f === `audios_${digits}` && AUDIO_EXT_RE.test(f + '.wav'))
      || [...folders].find((f) => f === `audios_${digits}`)
      || [...folders].find((f) => f.startsWith(`audios_${digits}`));
    if (!hit) return null;
    const picked = files.filter((rel) => rel.startsWith(`audio/files/${hit}/`) && AUDIO_EXT_RE.test(rel));
    return picked.length ? clipsFromRels(picked) : null;
  };
  for (const model of models.slice(0, 400)) {
    for (const [strategy, fn] of [['catalog', azurClips], ['crosscore', crossCoreClips], ['riichicity', richiClips], ['bd2', bd2Clips], ['azur-dir', azurDirClips], ['cross-name', crossNameClips], ['richi-digits', richiDigitsClips]]) {
      try {
        const clips = await fn(model);
        if (clips && clips.length && await apply(model, clips, strategy)) break;
      } catch { /* 单个模型失败忽略 */ }
    }
  }
  return result;
}
export async function autoMatchPackVoices(packId, models, { handle = null, force = false } = {}) {
  const result = { matched: 0, clips: 0, audio: 0, reason: '', folder: '' };
  if (!packId || !Array.isArray(models) || !models.length) { result.reason = 'no-models'; return result; }
  const dir = handle || await getRememberedVoiceDirectory(packId);
  if (!dir) { result.reason = 'no-folder'; return result; }
  result.folder = dir.name || '';
  if (!force && !(await dirPermission(dir))) { result.reason = 'no-permission'; return result; }
  const entries = await scanVoiceDirectory(dir);
  if (!entries.length) { result.reason = 'no-audio'; return result; }
  return { ...(await bindPackVoicesFromEntries(packId, models, entries)), folder: result.folder };
}

/* ---------- 桌面端原生目录挂载（零点击自动发现） ---------- */

export function hasNativeFolderBridge() {
  return typeof window !== 'undefined'
    && Boolean(window.chrome && window.chrome.webview)
    && typeof window.chrome.webview.postMessage === 'function';
}

/**
 * 调 EXE 的 mountuserfolder 原生命令，拿到整个文件夹的相对文件清单。
 * 返回 { ok, host, files:[相对路径], error }。浏览器/手机端没有这个桥，返回 ok:false。
 */
export async function mountUserFolder(folderPath, { timeoutMs = 15000 } = {}) {
  if (!folderPath) return { ok: false, error: '缺少路径', files: [] };

  // 资源库跑在 iframe 里：WebView2 的宿主回包只回到顶层文档，
  // 所以转发给顶层页面（/__offline/ui.js 里注册了代理）代为调用原生命令。
  const inFrame = typeof window !== 'undefined' && window.top && window.top !== window;
  if (inFrame && typeof window.top.postMessage === 'function') {
    return await new Promise((resolve) => {
      const reqId = 'pv_' + Math.random().toString(36).slice(2) + '_' + Date.now();
      let settled = false;
      const finish = (value) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        try { window.removeEventListener('message', handler); } catch { /* noop */ }
        resolve(value);
      };
      const handler = (event) => {
        const data = event.data;
        if (!data || data.type !== 'arthub:mountUserFolder:reply' || data.reqId !== reqId) return;
        finish({
          ok: !!data.ok,
          host: data.host || '',
          files: Array.isArray(data.files) ? data.files : [],
          error: data.error || '',
        });
      };
      const timer = setTimeout(() => finish({ ok: false, host: '', files: [], error: '目录挂载超时' }), timeoutMs);
      try {
        window.addEventListener('message', handler);
        window.top.postMessage({ type: 'arthub:mountUserFolder', reqId, path: folderPath }, '*');
      } catch (error) {
        finish({ ok: false, host: '', files: [], error: String((error && error.message) || error) });
      }
    });
  }

  if (!hasNativeFolderBridge()) return { ok: false, error: '当前环境不支持原生目录挂载', files: [] };
  const reqId = 'pv_' + Math.random().toString(36).slice(2) + '_' + Date.now();
  return new Promise((resolve) => {
    let settled = false;
    const finish = (value) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      try { window.chrome.webview.removeEventListener('message', handler); } catch { /* noop */ }
      resolve(value);
    };
    const handler = (event) => {
      let msg = null;
      try { msg = JSON.parse(event.data); } catch { return; }
      if (!msg || msg.event !== 'userFolderMounted' || msg.reqId !== reqId) return;
      if (msg.ok) finish({ ok: true, host: msg.host || '', files: Array.isArray(msg.files) ? msg.files : [], error: '' });
      else finish({ ok: false, host: '', files: [], error: msg.error || '目录挂载失败' });
    };
    const timer = setTimeout(() => finish({ ok: false, host: '', files: [], error: '目录挂载超时' }), timeoutMs);
    try {
      window.chrome.webview.addEventListener('message', handler);
      window.chrome.webview.postMessage(JSON.stringify({
        cmd: 'mountuserfolder',
        type: 'mountuserfolder',
        reqId,
        path: folderPath,
      }));
    } catch (error) {
      finish({ ok: false, host: '', files: [], error: String((error && error.message) || error) });
    }
  });
}

/**
 * 零点击自动发现：直接从资源库自己的 folderPath 挂载目录，列出全部文件，
 * 再把音频按规则绑到模型上。用户只要把资源库加进来，语音就自动接上。
 */
/**
 * 原生命令 mountuserfolder 单次最多返回约 2500 条，大目录会被截断。
 * 这里改成「先挂根目录，再逐个挂子目录」的广度遍历，把整棵树拼回来。
 * 单个目录本身超过 2500 条时仍会截断，这种情况只能靠索引。
 */
export async function mountUserFolderTree(folderPath, { maxDepth = 5, maxMounts = 240 } = {}) {
  const seen = new Set();
  const files = [];
  let mounts = 0;
  let truncated = false;
  const queue = [{ abs: String(folderPath).replace(/[\\/]+$/, ''), prefix: '', depth: 0 }];
  while (queue.length && mounts < maxMounts) {
    const node = queue.shift();
    if (seen.has(node.abs)) continue;
    seen.add(node.abs);
    const res = await mountUserFolder(node.abs);
    mounts += 1;
    if (!res.ok) continue;
    const dirs = new Set();
    for (const rel of res.files) {
      const clean = normalizePath(rel);
      const full = node.prefix ? `${node.prefix}/${clean}` : clean;
      files.push(full);
      const slash = clean.indexOf('/');
      if (slash > 0 && node.depth < maxDepth) dirs.add(clean.slice(0, slash));
    }
    // 只有「该目录直接列满 2500 且没有子目录可以继续展开」才是真的拿不全
    if (res.files.length >= 2500 && dirs.size === 0) truncated = true;
    for (const dir of dirs) {
      queue.push({
        abs: node.abs + '\\' + dir.split('/').join('\\'),
        prefix: node.prefix ? `${node.prefix}/${dir}` : dir,
        depth: node.depth + 1,
      });
    }
  }
  return { ok: files.length > 0, files, mounts, truncated: truncated || mounts >= maxMounts };
}
export async function autoDiscoverPackVoices(packId, models, packInfo) {
  const folderPath = packInfo && (packInfo.folderPath || packInfo.path);
  if (!folderPath) return { matched: 0, clips: 0, audio: 0, reason: 'no-path', folder: '' };
  const mount = await mountUserFolderTree(folderPath);
  if (!mount.ok || !mount.files.length) {
    return { matched: 0, clips: 0, audio: 0, reason: 'mount-failed', folder: folderPath };
  }
  // 递归挂载后总量不再受 2500 限制；只有「单个目录超过 2500 条」才会残留截断
  const truncated = mount.truncated;
  const entries = mount.files
    .filter((rel) => AUDIO_EXT_RE.test(rel))
    .map((rel) => ({ path: normalizePath(rel), name: baseName(rel) }));
  if (!entries.length) return { matched: 0, clips: 0, audio: 0, reason: 'no-audio', folder: folderPath, total: mount.files.length, truncated };
  const result = await bindPackVoicesFromEntries(packId, models, entries);
  return { ...result, folder: folderPath, total: mount.files.length, truncated, files: mount.files };
}

/* ==================== 音频播放控制器 ==================== */

function loadVoicePrefs() {
  try {
    const raw = JSON.parse(localStorage.getItem(PREFS_KEY) || '{}');
    return {
      enabled: raw.enabled !== false,
      tapToSpeak: raw.tapToSpeak !== false,
      volume: Number.isFinite(Number(raw.volume)) ? Math.max(0, Math.min(1, Number(raw.volume))) : 0.9,
      // 和 arthub.skin 一致：默认只播普通台词，好感台词需要手动切到 love
      affinity: raw.affinity === 'love' ? 'love' : 'normal',
    };
  } catch {
    return { enabled: true, tapToSpeak: true, volume: 0.9 };
  }
}

function saveVoicePrefs(prefs) {
  try {
    localStorage.setItem(PREFS_KEY, JSON.stringify(prefs));
  } catch {}
}

// Rank takes within a single cue. A skin's greeting must never displace a
// different touch line. Manually selected rows bypass this automatic ranking.
function preferredTakes(clips, affinity) {
  const maxFavor = affinity === 'love' ? Infinity : 0;
  const eligible = clips.filter(c => !(Number(c.threshold) > maxFavor));
  const best = new Map();
  const cueKey = c => String(c.cue || c.trigger || '').toLowerCase();
  const skin = c => String(c.variant || '').toLowerCase() === 'skin';
  const threshold = c => Number(c.threshold) || 0;
  for (const c of eligible) {
    const cue = cueKey(c);
    if (!cue) continue;
    const prev = best.get(cue);
    if (!prev || (skin(c) !== skin(prev) ? skin(c) : threshold(c) > threshold(prev))) best.set(cue, c);
  }
  return eligible.filter(c => {
    const top = best.get(cueKey(c));
    return !top || (skin(c) === skin(top) && threshold(c) === threshold(top));
  });
}

export class VoicePlayer {
  constructor(callbacks = {}) {
    this.callbacks = callbacks;
    this.prefs = loadVoicePrefs();
    this.clips = [];
    this.activeClipId = '';
    this.playingSubtitle = '';
    this.lastPlayedByBucket = new Map();
    this.blobUrls = new Map();
    this.audioEl = null;
    this.ctx = null;
    this.gainNode = null;
    this.currentSource = null;
    this.playSeq = 0;

    if (typeof window !== 'undefined' && window.ArtHubAudio && typeof window.ArtHubAudio.subscribe === 'function') {
      this.unsubMaster = window.ArtHubAudio.subscribe(() => this.syncVolume());
    }
  }

  get enabled() { return !!this.prefs.enabled; }
  get tapToSpeak() { return !!this.prefs.tapToSpeak; }
  get volume() { return this.prefs.volume; }

  get effectiveVolume() {
    if (!this.prefs.enabled) return 0;
    const master = (typeof window !== 'undefined' && window.ArtHubAudio && typeof window.ArtHubAudio.master === 'function')
      ? window.ArtHubAudio.master()
      : 1;
    return Math.max(0, Math.min(1, this.prefs.volume * master));
  }

  setEnabled(value) {
    this.prefs.enabled = !!value;
    saveVoicePrefs(this.prefs);
    if (!this.prefs.enabled) this.stop();
    this.syncVolume();
    this.callbacks.onStateChange?.(this.snapshot());
  }

  setTapToSpeak(value) {
    this.prefs.tapToSpeak = !!value;
    saveVoicePrefs(this.prefs);
    this.callbacks.onStateChange?.(this.snapshot());
  }

  setVolume(value) {
    const v = Number(value);
    this.prefs.volume = Number.isFinite(v) ? Math.max(0, Math.min(1, v)) : 0.9;
    saveVoicePrefs(this.prefs);
    this.syncVolume();
    this.callbacks.onStateChange?.(this.snapshot());
  }

  setClips(clips) {
    this.stop();
    this.revokeBlobUrls();
    this.clips = Array.isArray(clips) ? clips : [];
    this.lastPlayedByBucket.clear();
    this.callbacks.onStateChange?.(this.snapshot());
  }

  syncVolume() {
    const vol = Math.min(0.98, this.effectiveVolume);
    if (this.gainNode && this.ctx) {
      const now = this.ctx.currentTime;
      try {
        this.gainNode.gain.cancelScheduledValues(now);
        this.gainNode.gain.setTargetAtTime(vol, now, 0.008);
      } catch {
        this.gainNode.gain.value = vol;
      }
    }
    if (this.audioEl) this.audioEl.volume = vol;
    if (this.playingSubtitle) this.callbacks.onSubtitle?.(vol > 0 ? this.playingSubtitle : '');
  }

  revokeBlobUrls() {
    for (const url of this.blobUrls.values()) {
      try { URL.revokeObjectURL(url); } catch {}
    }
    this.blobUrls.clear();
  }

  stop() {
    this.playSeq += 1;
    if (this.currentSource) {
      const oldSrc = this.currentSource;
      this.currentSource = null;
      oldSrc.onended = null;
      if (this.gainNode && this.ctx && this.ctx.state === 'running') {
        const now = this.ctx.currentTime;
        try {
          this.gainNode.gain.cancelScheduledValues(now);
          this.gainNode.gain.setValueAtTime(this.gainNode.gain.value, now);
          this.gainNode.gain.linearRampToValueAtTime(0, now + 0.008);
          oldSrc.stop(now + 0.01);
        } catch {
          try { oldSrc.stop(); } catch {}
          try { oldSrc.disconnect(); } catch {}
        }
        setTimeout(() => { try { oldSrc.disconnect(); } catch {} }, 25);
      } else {
        try { oldSrc.stop(); } catch {}
        try { oldSrc.disconnect(); } catch {}
      }
    }
    if (this.audioEl) {
      const el = this.audioEl;
      this.audioEl = null;
      el.onended = el.onerror = null;
      try { el.pause(); el.removeAttribute('src'); el.load(); } catch {}
    }
    this.playingSubtitle = '';
    this.callbacks.onSubtitle?.('');
    if (this.activeClipId) {
      this.activeClipId = '';
      this.callbacks.onStateChange?.(this.snapshot());
    }
  }

  async resolveClipSource(clip) {
    const hasUrl = typeof clip.url === 'string' && clip.url.length > 0;
    // 资源包内直连的音频只有 url，没有本地 blob，直接按 url 播
    if (clip.source === 'pack' && hasUrl) return { url: clip.url, blob: null };
    if (clip.fileKey) {
      if (this.blobUrls.has(clip.fileKey)) return { url: this.blobUrls.get(clip.fileKey), blob: null };
      const blob = await getVoiceBlob(clip.fileKey);
      if (blob) {
        const url = URL.createObjectURL(blob);
        this.blobUrls.set(clip.fileKey, url);
        return { url, blob };
      }
      // 缓存没了但有可用地址（包内/接口），退回按 url 播，不要直接判失败
      if (hasUrl) return { url: clip.url, blob: null };
      throw new Error('本地音频缓存已失效，请重新导入');
    }
    return { url: clip.url, blob: null };
  }

  async playUrl(url, title = '') {
    if (!url) return false;
    const name = title || String(url).split('/').pop() || '音频';
    return this.playClip({ id: 'url_' + url, name, title: name, category: 'touch', trigger: '', affinity: 'normal', url, source: 'pack' });
  }
  async playClip(clip) {
    if (!clip) return false;
    if (!this.prefs.enabled) {
      this.callbacks.onHint?.('语音已静音，可在「声音」面板开启');
      return false;
    }
    this.stop();
    const seq = this.playSeq;
    this.activeClipId = clip.id;
    this.callbacks.onStateChange?.(this.snapshot());

    try {
      const { url, blob } = await this.resolveClipSource(clip);
      if (seq !== this.playSeq) return false;

      // 优先使用原生 HTMLAudioElement 流式播放，避免 WebView/WebAudio 对非常规 OGG/WAV 重采样产生底噪或电流声；
      // 仅在元素播放失败时回落到带淡入淡出和限幅保护的 Web Audio API。
      let played = false;
      try {
        await this.playViaElement(url, seq);
        played = true;
      } catch {
        if (seq !== this.playSeq) return false;
        played = await this.tryWebAudio(url, blob, seq);
      }
      if (seq !== this.playSeq) return false;
      if (!played) throw new Error('浏览器无法解码此音频文件');
      // Neither a highlighted row nor a pending decode is a playback start.
      // Keep dialogue out of the generic hint, even if captions are disabled.
      this.playingSubtitle = voiceSubtitle(clip);
      this.callbacks.onSubtitle?.(this.effectiveVolume > 0 ? this.playingSubtitle : '');
      return true;
    } catch (err) {
      if (seq === this.playSeq) {
        this.stop();
        this.callbacks.onError?.(`语音播放失败：${(err && err.message) || err}`);
      }
      return false;
    }
  }

  async tryWebAudio(url, blob, seq) {
    const AudioCtx = typeof window !== 'undefined' && (window.AudioContext || window.webkitAudioContext);
    if (!AudioCtx) return false;
    try {
      if (!this.ctx) {
        this.ctx = new AudioCtx();
        this.gainNode = this.ctx.createGain();
        this.gainNode.gain.value = 0;
        if (typeof this.ctx.createDynamicsCompressor === 'function') {
          const comp = this.ctx.createDynamicsCompressor();
          comp.threshold.value = -1;
          comp.knee.value = 6;
          comp.ratio.value = 12;
          comp.attack.value = 0.002;
          comp.release.value = 0.05;
          this.gainNode.connect(comp);
          comp.connect(this.ctx.destination);
        } else {
          this.gainNode.connect(this.ctx.destination);
        }
      }
      if (this.ctx.state === 'suspended') await this.ctx.resume();
      let arrayBuf;
      if (blob) {
        arrayBuf = await blob.arrayBuffer();
      } else {
        const res = await fetch(url);
        if (!res.ok) return false;
        arrayBuf = await res.arrayBuffer();
      }
      if (seq !== this.playSeq) return false;
      const decoded = await this.ctx.decodeAudioData(arrayBuf.slice(0));
      if (seq !== this.playSeq) return false;
      const src = this.ctx.createBufferSource();
      src.buffer = decoded;
      src.connect(this.gainNode);
      src.onended = () => {
        if (seq === this.playSeq && this.currentSource === src) this.stop();
      };
      const now = this.ctx.currentTime;
      const targetVol = Math.min(0.98, this.effectiveVolume);
      try {
        this.gainNode.gain.cancelScheduledValues(now);
        this.gainNode.gain.setValueAtTime(0, now);
        this.gainNode.gain.linearRampToValueAtTime(targetVol, now + 0.008);
      } catch {
        this.gainNode.gain.value = targetVol;
      }
      try { src.start(0); }
      catch {
        src.onended = null;
        src.disconnect();
        return false;
      }
      this.currentSource = src;
      return true;
    } catch {
      return false;
    }
  }

  async playViaElement(url, seq) {
    // Keep delayed events on the old element from terminating the new take.
    const el = this.audioEl = new Audio();
    el.preload = 'auto';
    el.src = url;
    el.volume = this.effectiveVolume;
    el.onended = () => {
      if (seq === this.playSeq && this.audioEl === el) this.stop();
    };
    el.onerror = () => {
      if (seq !== this.playSeq || this.audioEl !== el) return;
      this.stop();
      this.callbacks.onError?.('语音播放失败，请检查音频文件');
    };
    await el.play();
  }

  /**
   * Live2D 互动包：点击部位 → 台词语气（按 basicActions + motionCue 匹配）：
   *   TouchHead → touch_head，TouchBody → touch_1，TouchSpecial → touch_2
   */
  pickCue(cue) {
    if (!cue) return null;
    const want = String(cue).toLowerCase();
    const pool = preferredTakes(this.clips.filter(c =>
      normalizeVoiceKind(c.kind, c.category === 'sfx' ? 'sfx' : 'portrait') === 'portrait'
      && String(c.cue || c.trigger || '').toLowerCase() === want), this.prefs.affinity);
    if (!pool.length) return null;
    const key = 'cue:' + want;
    const lastId = this.lastPlayedByBucket.get(key);
    const candidates = pool.length > 1 ? pool.filter((c) => c.id !== lastId) : pool;
    const picked = candidates[Math.floor(Math.random() * candidates.length)] || pool[0];
    this.lastPlayedByBucket.set(key, picked.id);
    return picked;
  }

  async playCue(cue) {
    return this.playClip(this.pickCue(cue));
  }

  /**
   * 好感度台词只在 affinity=love 时参与随机；普通模式下绝不混入好感台词
   * （与 arthub.skin portrait-audio.js 的 prefs.affinity 行为一致）
   */
  affinityPool(list) {
    const love = list.filter((c) => c && c.affinity === 'love');
    const normal = list.filter((c) => !c || c.affinity !== 'love');
    if (this.prefs.affinity === 'love') return love.length ? love : normal;
    return normal.length ? normal : love;
  }

  /**
   * 点击立绘或触发互动动作时自动挑选并播放匹配台词
   */
  async playForTrigger(categoryOrTrigger = 'touch', animName = '', cue = '') {
    if (!this.prefs.enabled || !this.prefs.tapToSpeak || !this.clips.length) return false;
    const exact = this.pickCue(cue);
    if (exact) return this.playClip(exact);
    const animLow = String(animName || '').toLowerCase();
    const trigLow = String(categoryOrTrigger || 'touch').toLowerCase();
    // 普通立绘点击只允许立绘语音：技能过场语音/音效绝不在这里随机播放
    const isPortrait = (c) => normalizeVoiceKind(c.kind, c.category === 'sfx' ? 'sfx' : 'portrait') === 'portrait';

    // 1. 精确匹配 trigger 或动画名
    let pool = this.clips.filter((c) => {
      if (!isPortrait(c)) return false;
      const t = String(c.trigger || '').toLowerCase();
      return (animLow && t && (t === animLow || animLow.includes(t))) || (t && t === trigLow);
    });
    // 2. 按分类匹配
    if (!pool.length) {
      const targetCat = /wedding|love|oath/i.test(animLow) ? 'love'
        : /login|home|mail|mission/i.test(animLow) ? 'greeting'
        : /skill|battle|burst|attack/i.test(animLow) ? 'battle'
        : /idle|stay/i.test(animLow) ? 'idle'
        : 'touch';
      pool = this.clips.filter((c) => isPortrait(c) && c.category === targetCat);
    }
    // 3. 回退：只到点击台词池为止，绝不退化成「任意非音效」（那会把过场/技能台词混进来）
    if (!pool.length) pool = this.clips.filter((c) => isPortrait(c) && c.category === 'touch');
    if (!pool.length) pool = this.clips.filter((c) => isPortrait(c));
    if (!pool.length) return false;

    pool = this.affinityPool(preferredTakes(pool, this.prefs.affinity));
    if (!pool.length) return false;

    const bucket = `${trigLow}:${animLow}`;
    const lastId = this.lastPlayedByBucket.get(bucket);
    const candidates = pool.length > 1 ? pool.filter((c) => c.id !== lastId) : pool;
    const picked = candidates[Math.floor(Math.random() * candidates.length)] || pool[0];
    if (!picked) return false;
    this.lastPlayedByBucket.set(bucket, picked.id);
    return this.playClip(picked);
  }

  snapshot() {
    return {
      enabled: this.prefs.enabled,
      tapToSpeak: this.prefs.tapToSpeak,
      volume: this.prefs.volume,
      effectiveVolume: this.effectiveVolume,
      activeClipId: this.activeClipId,
      clipCount: this.clips.length,
    };
  }

  dispose() {
    this.stop();
    this.revokeBlobUrls();
    this.unsubMaster?.();
    if (this.ctx) {
      this.ctx.close().catch(() => {});
      this.ctx = null;
    }
  }
}
