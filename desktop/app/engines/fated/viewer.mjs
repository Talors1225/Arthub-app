function animationGroupsFor(picture) {
  const gestures = picture.gestures;
  const variants = picture.variants || new Map([[gestures.groupIndex, picture]]);
  const grouped = new Map();
  for (const [owner, variant] of variants) {
    for (const group of variant.gestures.animationGroups) {
      const target = grouped.get(group.key) || { ...group, clips: [] };
      grouped.set(group.key, target);
      for (const clip of group.clips) {
        // Identical names can be authored in both skeletons; prefer the matching stage.
        const existing = target.clips.findIndex(item => item.name === clip.name);
        const candidate = { ...clip, owner };
        if (existing < 0) target.clips.push(candidate);
        else if (owner === clip.groupIndex) target.clips[existing] = candidate;
      }
    }
  }
  const groups = [...grouped.values()].sort((a, b) => Number(a.key === 'other') - Number(b.key === 'other') || a.key.localeCompare(b.key, 'en', { numeric: true }));
  return groups;
}
import { combineStageModels, encodedPath, interactionPaths, packagePrefixes, readModelAudio } from './pack-paths.mjs';
import { prepareProfile, resolveReactionSlots } from './reaction-profile.mjs';
import { FatedGestures } from './gestures.mjs?v=20261219-waits2';
import { FatedSound } from './sounds.mjs?v=20261219-amb2';
import { localTextures } from './local-textures.mjs?v=20261204';
import { WebglPostProcessor, composePostParams } from '../../common/webgl-post.mjs?v=20261219-stageCD';
import { detectFatedId } from './fated-detect.mjs?v=1';
import { startVideoCapture, VIDEO_FPS, VIDEO_LIMIT } from './video.mjs?v=20261125-studio1';
import { throwIfAborted } from './abort.mjs?v=20261125-r19';
import { loadLocalFatedOverride, clearLocalFatedOverride, createLocalFatedResolver, saveLocalFatedOverride, detectFatedModel } from '../../common/local-fated-bridge.mjs';

const backgroundMattes = { B_BG_black: ['B_BG_black', 'B_BG_black2', 'B_BG_black3', 'B_BG_black4'] };
const frameMattes = {
  dating6: { Black: ['Black'] },
  dating7: backgroundMattes,
  dating9: { 'BK _type2': ['BK _type2'], white: ['black', 'black2', 'black3', 'black4'] },
  dating11: { 'fr (1013)': ['fr (1013)'] },
  dating12: { BK: ['BK'] },
  dating13: { BK: ['BK'], BK2: ['BK2'], BK3: ['BK3'], BK4: ['BK4'] },
  dating14: backgroundMattes,
  dating15: { FR: ['FR'] },
  dating16: { ...backgroundMattes, 'ID1_fr)Bk glow': ['ID1_fr)Bk glow'] },
  dating17: backgroundMattes,
  dating18: backgroundMattes,
  dating19: { 'black glow side_re': ['black glow side_re', 'black glow side_re2', 'black glow side_re3', 'black glow side_re4'] },
  dating20: backgroundMattes,
  dating21: { Black_blur: ['Black_blur'] },
  dating22: { BK_side: ['BK_side', 'BK_side2'], BK_ud: ['BK_ud', 'BK_ud2'] },
};
const matteTransitions = {
  dating16: { clips: ['motion1_15', 'motion1_16', 'motion1_17'], regions: ['ID1_fr)Bk glow'] },
  dating18: { clips: ['mix6_32_1', 'mix6_33_1'], regions: ['B_BG_black'] },
};

function findFrameMattes(model, skeleton) {
  const mattes = [];
  for (const [region, names] of Object.entries(frameMattes[model.id] ?? {})) {
    for (const name of names) {
      const slot = skeleton.findSlot(name);
      if (slot) mattes.push({ region, slot });
    }
  }
  return mattes;
}

function muteFrameMattes({ model, mattes, state }) {
  const transition = matteTransitions[model.id];
  const preserveFade = transition && state.tracks.some(track => {
    for (let entry = track; entry; entry = entry.mixingFrom) {
      if (transition.clips.includes(entry.animation.name)) return true;
    }
    return false;
  });
  const muted = [];
  for (const { region, slot } of mattes) {
    // A transition can use its own vignette while the outer frame is still attached.
    if (preserveFade && transition.regions.includes(region)) continue;
    if (slot.attachment?.region?.name !== region || slot.color.a <= 0) continue;
    muted.push([slot, slot.color.a]);
    slot.color.a = 0;
  }
  return muted;
}

const isImageAttachment = (attachment, spine) =>
  attachment instanceof spine.RegionAttachment || attachment instanceof spine.MeshAttachment;

function createPartTarget(skeleton, spine) {
  const indices = new Set();
  for (const skin of skeleton.data.skins) {
    for (const { slotIndex, attachment } of skin.getAttachments()) {
      if (isImageAttachment(attachment, spine)) indices.add(slotIndex);
    }
  }
  const slots = new Map(skeleton.slots.filter(slot => indices.has(slot.data.index)).map(slot => [slot.data.name, slot]));
  return { slots, hidden: new Set(), parts: [...slots.keys()].map(name => ({ id: name, name })) };
}

const K = window.SpineKit;
const $ = id => document.getElementById(id);
const library = $('gridView'), stage = $('stage'), canvas = $('portrait');
const search = $('gridSearch'), cards = $('thumbGrid'), tool = $('tool');
const sort = $('fated-sort'), sortDirection = $('fated-sort-direction');
const libraryAll = $('fated-library-all'), libraryStars = $('fated-library-stars');
const soundControl = $('sound-mode');
const hints = $('hints'), hintLayer = $('gesture-hints'), hintStatus = $('hint-status');
const scoreMeter = $('score-meter'), scoreBar = scoreMeter.querySelector('progress'), scoreText = scoreMeter.querySelector('span');
const panel = $('floatPanel'), panelTabs = [...panel.querySelectorAll('[data-panel-tab]')];
const animationStage = $('animation-stage'), partsDialog = $('parts-dialog'), pickButton = $('exitPartEdit');
const interactButton = $('btnStagePan'), immersiveExit = $('immersiveExit');
const zoomButtons = [$('zOut'), $('zPct'), $('zIn')];
const exportButtons = [$('btnPng'), $('btnGif')];
const localTextureButton = $('btnLocalTextures');
const localTextureInput = document.createElement('input');
localTextureInput.type = 'file';
localTextureInput.multiple = true;
localTextureInput.accept = 'image/png,image/webp,image/jpeg,.zip';
localTextureInput.hidden = true;
document.body.append(localTextureInput);
const texturesReady = localTextures.init().catch(() => {});
const localFatedReset = document.createElement('button');
localFatedReset.type = 'button';
localFatedReset.className = 'ctl';
localFatedReset.textContent = '恢复原始资源';
localFatedReset.hidden = true;
(localTextureButton?.parentElement || $('toolStrip'))?.append(localFatedReset);
localFatedReset.onclick = async () => {
  if (!activeModel) return;
  await clearLocalFatedOverride(activeModel.id);
  localFatedReset.hidden = true;
  const u = new URL(location.href);
  if (u.searchParams.has('localFated')) { u.searchParams.delete('localFated'); history.replaceState(null, '', u); }
  K.toast('已恢复原始资源', 'ok');
  void showModel(activeModel);
};
const recordingBar = $('recording-bar'), recordingTime = $('recording-time');
const store = K.Store('bd2-fated');
const volume = window.ArtHubBd2Volume;
const soundLevel = () => K.inWorkspace ? window.ArtHubAudio.master() : volume.read();
const soundLevels = () => K.inWorkspace && window.ArtHubAudio?.channels
  ? window.ArtHubAudio.channels()
  : { master: volume.read(), bgm: window.ArtHubAudio?.channel?.('bgm') ?? 1, fx: window.ArtHubAudio?.channel?.('fx') ?? 1, voice: window.ArtHubAudio?.channel?.('voice') ?? 1 };
const stageBackground = K.createStageBackground({ stage, read: () => store.get('bg', 'checker'), write: color => store.set('bg', color) });

localTextureButton.onclick = async event => {
  if (event.altKey) {
    await localTextures.clear();
    K.toast('已清除本地替换贴图', 'ok');
    if (activeModel) void showModel(activeModel);
    return;
  }
  localTextureInput.value = '';
  localTextureInput.click();
};
localTextureInput.onchange = async () => {
  const files = [...localTextureInput.files];
  if (!files.length) return;
  localTextureButton.disabled = true;
  try {
    const result = await localTextures.save(files);
    K.toast(`已导入 ${result.saved} 张本地贴图${result.skipped ? `，跳过 ${result.skipped} 个文件` : ''}`, result.saved ? 'ok' : 'err');
    if (activeModel && result.saved) void showModel(activeModel);
  } catch (error) {
    K.toast('本地贴图导入失败: ' + error.message, 'err');
  } finally {
    localTextureButton.disabled = false;
  }
};
const markers = new Map();
const nameOrder = new Intl.Collator('zh-CN', { numeric: true });
const moreButton = () => document.querySelector('.kit-more-tool');
let guideMode = 'off', lastGuideFrame = -Infinity, hoveredMarkerKey = null;
const markerCoords = new Map();
let authoredRules;
let audioRoot, audioManifest, soundMode = 'all';
const initialParams = new URLSearchParams(location.search);
const probe = initialParams.get('probe') === '1' && ['127.0.0.1', 'localhost'].includes(location.hostname);
let models = [], libraryMatches = [], favoritesOnly = false, descending = store.get('descending', false);
let page = 1, assetsRoot, request, activeModel, scene, gl, runtime, lastFrame = 0;
let interactive = false, playing = true, playbackSpeed = K.playbackRate();
let pan = null, interactionTouch = null, partTap = null, pendingPartPick = null;
let routePending = false;
let videoRecording = null;

function modelURL(id) {
  const url = new URL(location.href);
  if (id) url.searchParams.set('id', id);
  else url.searchParams.delete('id');
  return url;
}

function asset(path) {
  return new URL(path, assetsRoot).href;
}

function starredIds() {
  return new Set(store.get('stars', []));
}

function neighbor(direction) {
  const index = libraryMatches.indexOf(activeModel);
  return index >= 0 ? libraryMatches[index + direction] : null;
}

function toggleFavorite(id) {
  const stars = starredIds();
  if (!stars.delete(id)) stars.add(id);
  store.set('stars', [...stars]);
  renderLibrary();
  K.refreshStageUI?.();
}

function libraryCard(model, starred) {
  const card = document.createElement('article');
  card.className = 'thumb-card';
  card.classList.toggle('selected', model === activeModel);
  const link = document.createElement('a');
  link.className = 'fated-card-link';
  link.href = modelURL(model.id);
  const image = document.createElement('div');
  image.className = 'ph';
  const thumbSrc = model.packThumbUrl || K.thumbnailURL(model.thumbnail ? K.siteRoot() + 'thumbs/' + model.thumbnail : asset('thumbs/' + model.id + '.webp'));
  K.setPreview(image, thumbSrc);
  const meta = document.createElement('div'), name = document.createElement('div');
  meta.className = 'tm';
  name.className = 'tn';
  name.textContent = model.name;
  meta.append(name);
  link.append(image, meta);
  link.onclick = event => {
    if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    event.preventDefault();
    navigate(model.id);
  };
  const star = document.createElement('button');
  star.type = 'button';
  star.className = 'tstar' + (starred ? ' on' : '');
  star.innerHTML = K.uiIcon('star', 18, starred);
  star.onclick = () => toggleFavorite(model.id);
  card.append(link, star);
  return card;
}

function renderPagination(total) {
  for (const nav of K.paginationHosts(library)) {
    nav.hidden = total <= 1;
    nav.replaceChildren();
    if (nav.hidden) continue;
    const pages = Array.from({ length: total }, (_, index) => [String(index + 1), index + 1]);
    for (const [label, target] of [['‹', page - 1], ...pages, ['›', page + 1]]) {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'grid-page-btn' + (target === page ? ' on' : '');
      button.textContent = label;
      button.disabled = target < 1 || target > total;
      if (target === page) button.setAttribute('aria-current', 'page');
      button.onclick = () => {
        page = target;
        renderLibrary();
        library.scrollTo({ top: 0, behavior: 'smooth' });
      };
      nav.append(button);
    }
  }
}

function renderLibrary() {
  const query = search.value.trim().toLocaleLowerCase();
  const stars = starredIds();
  const matches = models.filter(model => (!favoritesOnly || stars.has(model.id)) &&
    [model.name, model.id, model.prefab].join(' ').toLocaleLowerCase().includes(query));
  if (sort.value === 'name') matches.sort((a, b) => nameOrder.compare(a.name, b.name));
  else if (sort.value === 'updated') matches.sort((a, b) =>
    (K.updatedAt('fated:' + b.id) - K.updatedAt('fated:' + a.id)) || nameOrder.compare(a.name, b.name));
  if (descending) matches.reverse();
  libraryMatches = matches;
  const pageSize = K.libraryPageSize();
  const pages = Math.max(1, Math.ceil(matches.length / pageSize));
  page = Math.min(page, pages);
  K.registerLibraryPage(matches, page, pageSize, next => { page = next; renderLibrary(); });
  cards.replaceChildren(...matches.slice((page - 1) * pageSize, page * pageSize).map(model => libraryCard(model, stars.has(model.id))));
  $('gridSub').textContent = matches.length + ' 个资源';
  $('fated-star-count').textContent = String(models.filter(model => stars.has(model.id)).length);
  libraryAll.classList.toggle('on', !favoritesOnly);
  libraryStars.classList.toggle('on', favoritesOnly);
  if (!matches.length) {
    const empty = document.createElement('p');
    empty.className = 'fated-library-empty';
    empty.textContent = favoritesOnly && !query ? '暂无收藏资源' : '没有符合条件的立绘';
    cards.append(empty);
  }
  renderPagination(pages);
  K.navigation.changed();
}

function setMessage(text, retry = false) {
  $('message').textContent = text;
  $('load').hidden = !text;
  $('retry').hidden = !retry;
  stage.setAttribute('aria-busy', String(Boolean(text) && !retry));
}

function cancelInput(id) {
  scene?.gestures.cancel(id);
  if (id == null || pan?.id === id) pan = null;
  if (id == null || interactionTouch === id) interactionTouch = null;
  if (id == null || partTap?.id === id) partTap = null;
  if (id == null) pendingPartPick = null;
  if (!scene?.gestures.gesture) delete canvas.dataset.gesture;
}

function dispose() {
  stopVideoRecording();
  request?.abort();
  K.hideMenu();
  K.closeToolPopup();
  closePanel();
  setImmersive(false);
  cancelInput();
  scene?.sound?.dispose();
  scene?.localFatedResolver?.dispose();
  for (const extra of scene?.extraAtlases || []) if (extra !== scene.atlas) K.disposeAtlas(extra);
  K.disposeAtlas(scene?.atlas);
  scene = null;
  activeModel = null;
  $('fated-tool-field').hidden = $('interaction-more').hidden = true;
  scoreMeter.hidden = true;
  setStageReady(false);
  animationStage.hidden = true;
  animationStage.replaceChildren();
  $('animFilter').value = '';
  playbackUI.refreshAnimations();
  clearGuide();
  delete canvas.dataset.ready;
}

function showLibrary(keepCurrent = false) {
  if (keepCurrent && canvas.dataset.ready) {
    closePanel();
    K.hideMenu();
    K.closeToolPopup();
    cancelInput();
    scene.sound?.setMode('off');
  } else dispose();
  stage.hidden = true;
  library.classList.add('open');
  K.setLibraryStageReady(Boolean(canvas.dataset.ready));
  document.title = '互动资源库 | ArtHub';
  renderLibrary();
}

function showStage(model) {
  library.classList.remove('open');
  K.closeThemePalette();
  stage.hidden = false;
  document.title = model.name + ' | ArtHub';
  K.refreshStageUI?.();
  K.stageEffects?.updateLayout?.();
}

function closeLibrary() {
  if (!scene || !canvas.dataset.ready) return;
  scene.sound?.setMode(soundMode, Boolean(scene.sound.context));
  showStage(scene.model);
}

function updateTools() {
  const gestures = scene.gestures;
  const options = gestures.tools;
  const value = scene.model.id + '/' + options.map(option => option.id).join(',');
  if (tool.dataset.options !== value) {
    tool.dataset.options = value;
    tool.replaceChildren(...options.map(option => new Option(option.id === 0 ? '手势' : (scene.model.id === 'dating23' && option.id === 14 ? '上下拖动' : '道具 ' + option.id), option.id)));
  }
  const selected = String(gestures.tool.id);
  if (tool.value !== selected) tool.value = selected;
  $('fated-tool-field').hidden = $('interaction-more').hidden = options.length <= 1;
  tool.disabled = gestures.toolLocked;
  const hint = document.querySelector('#interaction-panel .ah-instruction');
  if (hint) {
    const text = scene.model.id !== 'dating23' ? '点按、长按或拖动立绘，触发互动。'
      : options.length < 2 ? '点按或拖动触点，拖动语音点可听配音。'
      : gestures.tool.id === 14 ? '上下拖动到目标区域，切回手势可点按互动。'
      : '点按触点互动，切换到“上下拖动”可触发阶段动作。';
    if (hint.textContent !== text) hint.textContent = text;
  }
}

function resize() {
  if (!gl || stage.hidden || K.pngExporting || videoRecording?.capturing) return;
  K.resizeCanvas(canvas, gl.renderer);
  K.syncRendererSize(canvas, gl.mgl, gl.renderer);
  fit(undefined, true);
}

function portraitFrame(picture, forExport = false) {
  const custom = !forExport && picture === scene && K.crop.stageFrame();
  if (custom) return custom;
  // Fit and export use the game's stage rectangle. Original preview still draws
  // all source layers, including the parts outside this stage.
  if (picture.model.uncropped && (K.framing.original || !picture.model.displayFrame)) {
    return forExport ? picture.model.originalFrame ?? picture.nativeFrame : picture.model.frame;
  }
  if (K.framing.original) return picture.nativeFrame;
  const { model, bounds, gestures, state } = picture;
  const clip = state.getCurrent(0)?.animation.name;
  let reviewedClip = clip;
  for (let overlay = state.getCurrent(1); overlay; overlay = overlay.mixingFrom) {
    if (overlay.animation.name === '<empty>') continue;
    reviewedClip = overlay.animation.name;
    break;
  }
  const group = model.groupFrames?.[gestures.group.id];
  const fullFrame = Boolean(group?.fullFrameClips?.includes(clip));
  const reviewedGroup = model.reviewedFrames?.[String(gestures.groupIndex)];
  const reviewedFrame = reviewedGroup?.[reviewedClip] || (!fullFrame && reviewedGroup?.['*']);
  if (reviewedFrame) return reviewedFrame;
  // These clips reveal a second scene beyond the first shot's vignette.
  if (group && !fullFrame) return group.frame;
  return model.displayFrame || (forExport && model.exportFrame) || bounds;
}

function fit(frame = scene && portraitFrame(scene), preserveView = false) {
  if (!scene || videoRecording?.capturing) return;
  const { skeleton, displayFrame, fitScale, viewArea } = scene;
  const area = K.stageViewArea(canvas);
  const width = frame.maxX - frame.minX, height = frame.maxY - frame.minY;
  const scale = 0.97 * Math.min(area.pixelWidth / width, area.pixelHeight / height);
  const keep = preserveView && displayFrame && fitScale && viewArea;
  const zoom = keep ? skeleton.scaleX / fitScale : 1;
  const panX = keep ? skeleton.x + (displayFrame.minX + displayFrame.maxX) * skeleton.scaleX / 2 - viewArea.offsetX : 0;
  const panY = keep ? skeleton.y + (displayFrame.minY + displayFrame.maxY) * skeleton.scaleY / 2 - viewArea.offsetY : 0;
  scene.fitScale = scale;
  scene.displayFrame = frame;
  scene.viewArea = area;
  skeleton.scaleX = skeleton.scaleY = scale * zoom;
  skeleton.x = area.offsetX + panX - (frame.minX + frame.maxX) * skeleton.scaleX / 2;
  skeleton.y = area.offsetY + panY - (frame.minY + frame.maxY) * skeleton.scaleY / 2;
  $('zPct').textContent = Math.round(zoom * 100) + '%';
}

function toWorld(clientX, clientY) {
  const rect = canvas.getBoundingClientRect();
  return {
    x: (clientX - rect.left) * canvas.width / rect.width - canvas.width / 2,
    y: canvas.height / 2 - (clientY - rect.top) * canvas.height / rect.height,
  };
}

function toClient(position, rect = canvas.getBoundingClientRect()) {
  return {
    x: rect.left + (position.x + canvas.width / 2) * rect.width / canvas.width,
    y: rect.top + (canvas.height / 2 - position.y) * rect.height / canvas.height,
  };
}

function syncHintControls() {
  for (const button of hints.querySelectorAll('[data-hint-mode]')) {
    button.setAttribute('aria-checked', String(button.dataset.hintMode === guideMode));
  }
  hintLayer.dataset.display = guideMode;
}

function updateMarkerHover(clientX, clientY) {
  let nextKey = null;
  if (guideMode === 'dots' && interactive && clientX != null) {
    let best = 24;
    for (const [key, pos] of markerCoords) {
      const dist = Math.hypot(pos.x - clientX, pos.y - clientY);
      if (dist <= best) {
        best = dist;
        nextKey = key;
      }
    }
  }
  if (nextKey === hoveredMarkerKey) return;
  if (hoveredMarkerKey && markers.has(hoveredMarkerKey)) {
    delete markers.get(hoveredMarkerKey).dataset.hover;
  }
  hoveredMarkerKey = nextKey;
  if (hoveredMarkerKey && markers.has(hoveredMarkerKey)) {
    markers.get(hoveredMarkerKey).dataset.hover = 'true';
  }
}

function clearGuide() {
  scene?.gestures.setGuideSpeed();
  markers.clear();
  markerCoords.clear();
  hoveredMarkerKey = null;
  hintLayer.replaceChildren();
  hintLayer.hidden = true;
  hintStatus.hidden = true;
  lastGuideFrame = -Infinity;
}

function setGuideMode(mode) {
  if (mode !== 'off' && mode !== 'dots' && mode !== 'full') mode = 'off';
  guideMode = mode;
  if (mode === 'off') {
    clearGuide();
    syncHintControls();
    return;
  }
  if (!interactive) setInteractionMode(true);
  lastGuideFrame = -Infinity;
  syncHintControls();
}

function guideObstructions() {
  const boxes = (doc, selector, offsetX = 0, offsetY = 0) =>
    [...doc.querySelectorAll(selector)].flatMap(element => {
      const { left, top, right, bottom, width, height } = element.getBoundingClientRect();
      if (!width || !height || doc.defaultView.getComputedStyle(element).visibility !== 'visible') return [];
      return [{ left: left - offsetX, top: top - offsetY, right: right - offsetX, bottom: bottom - offsetY }];
    });
  const obstructions = boxes(document, '#toolStrip, #siteMobileDock, #playbar, #floatPanel.open, #workspace-tools > [data-docked-tool], #status, #hint-status, #score-meter, #recording-bar');
  const frame = K.inWorkspace && window.frameElement;
  if (frame) {
    const { left, top } = frame.getBoundingClientRect();
    obstructions.push(...boxes(frame.ownerDocument, '#context-nav, #resources', left, top));
  }
  return obstructions;
}

function updateGuide(t) {
  if (guideMode === 'off' || !interactive || t - lastGuideFrame < 34) return;
  lastGuideFrame = t;
  const rect = canvas.getBoundingClientRect();
  const origin = stage.getBoundingClientRect();
  const project = position => toClient(position, rect);
  const obstructions = guideObstructions();
  const fits = (left, top, right, bottom) => left >= rect.left + 4 && right <= rect.right - 4 &&
    top >= rect.top + 4 && bottom <= rect.bottom - 4 &&
    !obstructions.some(box => left < box.right + 4 && right > box.left - 4 &&
      top < box.bottom + 4 && bottom > box.top - 4);
  const radius = 10;
  const markerRadius = marker => (marker?.priority ? radius : 8);
  const circle = marker => {
    const r = markerRadius(marker);
    return { left: marker.x - r, top: marker.y - r, right: marker.x + r, bottom: marker.y + r };
  };
  const frame = !videoRecording?.capturing && previewFrame(scene);
  let artTopLeft, artBottomRight;
  if (frame) {
    const { x, y, scaleX, scaleY } = scene.skeleton;
    artTopLeft = project({ x: x + frame.minX * scaleX, y: y + frame.maxY * scaleY });
    artBottomRight = project({ x: x + frame.maxX * scaleX, y: y + frame.minY * scaleY });
  }
  const usable = point => {
    const { left, top, right, bottom } = circle(point);
    return fits(left, top, right, bottom) && (!frame ||
      (point.x >= artTopLeft.x && point.x <= artBottomRight.x && point.y >= artTopLeft.y && point.y <= artBottomRight.y));
  };
  const guide = scene.gestures.guide(project, usable, t);
  scene.gestures.setGuideSpeed(guide.speed);
  const keys = new Set(guide.markers.map(marker => marker.key));
  for (const [key, element] of markers) {
    if (keys.has(key)) continue;
    element.remove();
    markers.delete(key);
    markerCoords.delete(key);
    if (hoveredMarkerKey === key) hoveredMarkerKey = null;
  }
  hintLayer.hidden = !keys.size;
  hintLayer.dataset.display = guideMode;
  const labels = {
    tap: '点按',
    hold: '长按',
    'tap-hold': '点按/长按',
    drag: '拖动',
    'drag-hold': '拖住',
    drop: '落点',
  };
  const baseObstructions = obstructions.slice();
  obstructions.push(...guide.markers.map(circle));
  const fitsCaption = (left, top, right, bottom, boxList) => left >= rect.left + 4 && right <= rect.right - 4 &&
    top >= rect.top + 4 && bottom <= rect.bottom - 4 &&
    !boxList.some(box => left < box.right + 4 && right > box.left - 4 &&
      top < box.bottom + 4 && bottom > box.top - 4);
  for (const marker of guide.markers) {
    let element = markers.get(marker.key);
    if (!element) {
      element = document.createElement('div');
      element.append(document.createElement('span'));
      markers.set(marker.key, element);
      hintLayer.append(element);
    }
    markerCoords.set(marker.key, { x: marker.x, y: marker.y });
    element.className = marker.kind === 'drop' ? 'drop-marker' : 'gesture-marker';
    element.dataset.point = marker.point;
    element.dataset.source = marker.key;
    element.dataset.kind = marker.kind;
    element.dataset.next = marker.next ?? '';
    element.dataset.clicksLeft = marker.clicksLeft || '';
    element.dataset.priority = marker.priority || '';
    element.dataset.ready = String(Boolean(marker.ready));
    if (hoveredMarkerKey === marker.key) element.dataset.hover = 'true';
    else delete element.dataset.hover;
    element.style.transform = `translate(${marker.x - origin.left}px, ${marker.y - origin.top}px) translate(-50%, -50%)`;
    const baseLabel = marker.audioOnly ? '拖动听语音' : marker.kind === 'tap' && marker.clicksTotal > 1
      ? (marker.clicksDone > 0 && marker.clicksDone < marker.clicksTotal
        ? `连点 ${marker.clicksDone}/${marker.clicksTotal}`
        : `连点×${marker.clicksTotal}`)
      : labels[marker.kind];
    const label = marker.ready ? (marker.waiting ? '按住' : '松开')
      : marker.kind === 'drop' && marker.priority === 'reveal' ? '继续互动' : baseLabel;
    const caption = element.firstChild;
    if (caption.textContent !== label) caption.textContent = label;
    const { offsetWidth: width, offsetHeight: height } = caption;
    const gap = markerRadius(marker) + 5;
    const offsets = [[gap, -height / 2], [-gap - width, -height / 2], [-width / 2, gap], [-width / 2, -gap - height]];
    const boxList = guideMode === 'dots' && marker.kind !== 'drop' ? [...baseObstructions, circle(marker)] : obstructions;
    const offset = offsets.find(([x, y]) => fitsCaption(marker.x + x, marker.y + y, marker.x + x + width, marker.y + y + height, boxList));
    caption.style.visibility = offset ? '' : 'hidden';
    if (offset) {
      const [x, y] = offset;
      caption.style.transform = `translate(${x}px, ${y}px)`;
      if (guideMode === 'full' || marker.kind === 'drop') {
        obstructions.push({ left: marker.x + x, top: marker.y + y, right: marker.x + x + width, bottom: marker.y + y + height });
      }
    }
  }
  if (hintStatus.textContent !== guide.message) hintStatus.textContent = guide.message;
  hintStatus.hidden = false;
}

function zoom(factor, x, y) {
  if (!scene || videoRecording?.capturing) return;
  const { skeleton, fitScale } = scene;
  const old = skeleton.scaleX;
  const scale = K.stageZoom.clamp(old * factor, fitScale);
  const anchor = x === undefined ? { x: 0, y: 0 } : toWorld(x, y);
  skeleton.x = anchor.x + (skeleton.x - anchor.x) * scale / old;
  skeleton.y = anchor.y + (skeleton.y - anchor.y) * scale / old;
  skeleton.scaleX = skeleton.scaleY = scale;
  $('zPct').textContent = Math.round(scale / fitScale * 100) + '%';
}

async function showModel(model) {
  // 切换角色：先保存上一个角色未落盘的滤镜，再重置为本角色自己的模板
  try { K.stageEffects?.flushModelSave?.(); } catch (e) { /* noop */ }
  dispose();
  activeModel = model;
  K.stageEffects?.resetForModel?.();
  // 每个互动角色独立保存/恢复滤镜模板
  K.stageEffects?.setModelKey?.('fated::' + String(model.id || ''));
  try { K.stageEffects?.restoreModelState?.(); } catch (e) { /* noop */ }
  K.setWorkspaceSelection(model.id);
  playing = true;
  $('status').textContent = model.name;
  showStage(model);
  K.navigation.changed();
  canvas.setAttribute('aria-label', model.name + ' · 可点按、长按和拖动的互动立绘');
  setMessage('正在加载 ' + model.name);
  const controller = request = new AbortController();
  const { signal } = controller;
  if (activePackId && K.stageEffects?.loadConfigForPath) {
    const packFiles = packModelFilesByFatedId.get(model.id) || [];
    const packBase = `/__packs/${encodeURIComponent(activePackId)}/files/`;
    const baseUrls = packFiles.length
      ? packagePrefixes(packFiles).map(prefix => packBase + (prefix ? encodedPath(prefix.replace(/\/+$/, '')) : ''))
      : [packBase];
    const expectedKey = 'fated::' + String(model.id || '');
    try {
      K.stageEffects.loadConfigForPath({
        packId: activePackId,
        item: { files: packFiles },
        baseUrls,
        signal,
      })?.then?.(() => {
        if ((K.stageEffects?.getModelKey?.() || '') !== expectedKey) return;
        try { K.stageEffects?.restoreModelState?.(); } catch (e) { /* noop */ }
      });
    } catch { /* 无视觉配置时静默跳过 */ }
  }
  const dir = 'assets/' + model.dir;
  let atlas;
  let resolver = null;
  try {
    if (activePackId && packModelFilesByFatedId.has(model.id)) {
      const files = packModelFilesByFatedId.get(model.id) || [];
      const base = `/__packs/${encodeURIComponent(activePackId)}/files/`;
      const entries = [];
      await Promise.all(files.map(async rel => {
        const url = base + rel.split('/').map(encodeURIComponent).join('/');
        const res = await fetch(url);
        if (!res.ok) return;
        const blob = await res.blob();
        entries.push({ name: rel.split('/').pop(), path: rel, blob });
      }));
      if (entries.length) {
        await saveLocalFatedOverride(model.id, entries, model.name);
      }
    }
    const override = await loadLocalFatedOverride(model.id);
    if (override) {
      resolver = createLocalFatedResolver(override);
      localFatedReset.hidden = false;
    } else {
      localFatedReset.hidden = true;
    }
    const fatedV2 = true;
    const packFileUrl = (rel) => `/__packs/${encodeURIComponent(activePackId)}/files/` + rel.split('/').map(encodeURIComponent).join('/');
    // 原版游戏资源包（dating22/23 等）通常只有 interact.json（游戏导出结构），
    // 这里把它转换成多阶段手势互动的 interaction 配置结构，保证导入后能显示互动点。
    const convertInteractProfile = (raw) => {
      const asList = (value) => {
        if (Array.isArray(value)) return value.filter(Boolean).map(String);
        if (typeof value === 'string') return value.split(/\s+/).filter(Boolean);
        return [];
      };
      const rawGroups = raw && raw.groups
        ? (Array.isArray(raw.groups) ? raw.groups : Object.values(raw.groups))
        : [];
      const rawPoints = raw && Array.isArray(raw.points) ? raw.points : [];
      const zoneOf = (point, radius) => {
        const rect = (point && point.rect) || {};
        return {
          rect: String((point && point.key) || ''),
          bone: String((point && point.bone) || ''),
          size: [Number(rect.w) || 0, Number(rect.h) || 0],
          pivot: [0.5, 0.5],
          chain: [],
          radius,
          override: false,
        };
      };
      const groups = rawGroups.map((group, index) => ({
        id: Number(group.id) || index + 1,
        idle: String(group.idle || ''),
        switch: String(group.switchMotion || group.switch || ''),
        tools: Array.isArray(group.tools) ? group.tools : [],
        keepTool: false,
      }));
      const points = rawPoints.map((point, index) => {
        const longPress = point.longPress || null;
        const holdAction = longPress && (longPress.type || longPress.threshold != null) ? 1 : 0;
        return {
          id: Number.isFinite(Number(point.id)) ? Number(point.id) : index,
          group: Number(point.group) || 1,
          tool: Number(point.tool) || 0,
          name: String(point.go || point.bone || ('互动点 ' + (index + 1))).replace(/\s*\[Override\]\s*$/i, ''),
          sourceId: String(point.key || ''),
          initiallyActive: true,
          action: Number(point.mode) || 0,
          shape: Number((point.rect || {}).shape) || 0,
          zone: zoneOf(point, 1),
          dragBone: zoneOf(point, 0),
          destinations: [],
          destinationCount: 0,
          reactions: asList(point.mix),
          random: !!point.random,
          hideCount: !!point.hideCount,
          motions: asList(point.motions),
          stop: typeof point.stop === 'string' ? point.stop : '',
          advance: !!point.nextStage,
          forceIdle: false,
          clicks: Math.max(0, Number(point.clickMax) || 0),
          clickReset: Number.isFinite(Number(point.clickReset)) ? Number(point.clickReset) : 1,
          hold: {
            action: holdAction,
            threshold: Number(longPress && longPress.threshold) || 0,
            loop: asList(longPress && longPress.loops),
            fail: asList(longPress && longPress.fails),
            success: asList(longPress && longPress.successes),
          },
        };
      });
      return {
        schemaVersion: 1,
        id: model.id,
        name: model.name || ('互动场景 ' + model.id),
        prefab: String((raw && raw.prefab) || ''),
        skeletonScale: 0.01,
        groups,
        allowDuringAnimation: !!(raw && raw.allowClickToolDuringAnim),
        points,
      };
    };
    let packWaits = null;
    const loadSiblingWaits = async (rel) => {
      const normalized = String(rel || '').replace(/\\/g, '/').replace(/^\/+/, '');
      const dirPart = normalized.includes('/') ? normalized.slice(0, normalized.lastIndexOf('/') + 1) : '';
      try {
        const w = await K.fetchJSON(packFileUrl(dirPart + 'waits.json'), {});
        if (w && typeof w === 'object' && w.waits && typeof w.waits === 'object') return w.waits;
      } catch { /* optional file */ }
      return null;
    };
    const loadPackInteractionProfile = async () => {
      if (!activePackId) throw new Error('no-pack');
      const dirPrefix = String(dir || '').replace(/\\/g, '/').replace(/^\.?\//, '').replace(/\/?$/, '/');
      const modelFiles = packModelFilesByFatedId.get(model.id) || [];
      const fileInteractions = modelFiles
        .map((rel) => String(rel).replace(/\\/g, '/'))
        .filter((rel) => /(^|\/)interaction(-v2)?\.json$/i.test(rel));
      const v2First = fileInteractions.filter((rel) => /interaction-v2\.json$/i.test(rel));
      const v1First = fileInteractions.filter((rel) => /interaction\.json$/i.test(rel));
      const modelDirs = [...new Set(modelFiles.map((rel) => {
        const normalized = String(rel).replace(/\\/g, '/');
        return normalized.includes('/') ? normalized.slice(0, normalized.lastIndexOf('/')) : '';
      }).filter(Boolean))];
      const candidates = [];
      if (fatedV2) candidates.push(...v2First, ...v1First);
      else candidates.push(...v1First, ...v2First);
      // 资源包自己的互动配置通常与包内骨骼/动作版本一致，优先于 app 内置的旧配置。
      for (const modelDir of modelDirs) {
        candidates.push(modelDir + '/interaction-v2.json', modelDir + '/interaction.json');
      }
      candidates.push(
        dirPrefix + 'interaction-v2.json',
        dirPrefix + 'interaction.json',
        ...interactionPaths(modelFiles, fatedV2)
    );
    const seen = new Set();
      for (const rel of candidates) {
        const normalized = rel.replace(/^\/+/, '');
        if (!normalized || seen.has(normalized)) continue;
        seen.add(normalized);
        try {
          const json = await K.fetchJSON(packFileUrl(normalized), {});
          if (json && json.schemaVersion === 1 && json.id === model.id && Array.isArray(json.groups) && json.groups.length) {
            packWaits = await loadSiblingWaits(normalized);
            return json;
          }
        } catch { /* try next */ }
      }
      // 没有标准 interaction.json 时，尝试资源包自带的原版 interact.json（dating22/23 常见）。
      const rawCandidates = [];
      const rawFromFiles = modelFiles
        .map((rel) => String(rel).replace(/\\/g, '/'))
        .filter((rel) => /(^|\/)interact\.json$/i.test(rel));
      rawCandidates.push(...rawFromFiles);
      for (const modelDir of modelDirs) {
        let parent = modelDir;
        for (let depth = 0; depth < 3 && parent; depth += 1) {
          rawCandidates.push(parent + '/interact.json');
          parent = parent.includes('/') ? parent.slice(0, parent.lastIndexOf('/')) : '';
        }
      }
      rawCandidates.push(dirPrefix + 'interact.json', 'interact.json');
      const seenRaw = new Set();
      for (const rel of rawCandidates) {
        const normalized = String(rel).replace(/^\/+/, '');
        if (!normalized || seenRaw.has(normalized)) continue;
        seenRaw.add(normalized);
        try {
          const json = await K.fetchJSON(packFileUrl(normalized), {});
          if (!json || !Array.isArray(json.points) || !json.points.length) continue;
          const converted = convertInteractProfile(json);
          if (converted.groups.length && converted.points.length) return converted;
        } catch { /* try next */ }
      }
      throw new Error('资源包没有可用的互动配置');
    };
    const loadBundledInteractionProfile = () => fatedV2
      ? K.fetchJSON(asset(dir + 'interaction-v2.json'), { signal }).catch(() => K.fetchJSON(asset(dir + 'interaction.json'), { signal }))
      : K.fetchJSON(asset(dir + 'interaction.json'), { signal });
    const loadInteractionProfile = () => {
      // 资源包模式：优先用包内 interaction.json（和资源包骨骼/动作版本一致，等同网页版导入体验）；
      // 包内没有时再退回 app 内置 20261107 互动配置。
      if (activePackId) return loadPackInteractionProfile().catch(() => loadBundledInteractionProfile());
      return loadBundledInteractionProfile();
    };
    const readSkeletonData = (sp, targetAtlas, bytes) => {
      const loader = new sp.AtlasAttachmentLoader(targetAtlas);
      let i = bytes && bytes.length >= 3 && bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf ? 3 : 0;
      while (bytes && i < bytes.length && (bytes[i] === 0x20 || bytes[i] === 0x09 || bytes[i] === 0x0a || bytes[i] === 0x0d)) i++;
      if (bytes && bytes[i] === 0x7b) {
        return new sp.SkeletonJson(loader).readSkeletonData(JSON.parse(new TextDecoder().decode(bytes)));
      }
      return new sp.SkeletonBinary(loader).readSkeletonData(bytes);
    };
    const localSpineVer = await (async () => { await localTextures.init().catch(() => {}); return K.detectLocalSpineVersion?.(localTextures.has(model.skel) ? asset(dir + model.skel) : (resolver?.skeletonURL(model.skel) || asset(dir + model.skel))); })();
    const [SP, rawProfile, packageAudio] = await Promise.all([
      K.ensureSpine(localSpineVer || model.spineVersion, '../../common/vendor/'),
      loadInteractionProfile(),
      activePackId ? readModelAudio(model.id, packModelFilesByFatedId.get(model.id),
        new URL(packFileUrl(''), location.href), (url, opts) => K.fetchJSON(url, opts), signal) : null,
    ]);
    throwIfAborted(signal);
    if (rawProfile.schemaVersion !== 1 || rawProfile.id !== model.id || !rawProfile.groups.length) throw new Error('互动配置不匹配');
    if (!gl || runtime !== SP) {
      gl = K.createGL(canvas, SP);
      if (!gl) throw new Error('无法启动 WebGL');
      runtime = SP;
      const q = new URLSearchParams(location.search);
      const readFlag = (paramName, storageKey, fallback) => {
        const v = q.get(paramName);
        if (v === '1') return true;
        if (v === '0') return false;
        try {
          const sv = localStorage.getItem(storageKey);
          if (sv === '1') return true;
          if (sv === '0') return false;
        } catch {}
        return fallback;
      };
      const wantLinear = readFlag('linear', 'arthub.linearScene', false);
      const wantHdrGrading = readFlag('hdrGrading', 'arthub.hdrGrading', true);
      const wantLdrCamera = readFlag('ldrCamera', 'arthub.ldrCamera', false);
      postProcessor = new WebglPostProcessor(gl.mgl.gl, {
        linearScene: wantLinear,
        hdrGrading: wantHdrGrading,
        ldrCamera: wantLdrCamera,
      });
      window.__ARTHUB_SRGB_TEXTURES = Boolean(postProcessor.linearScene);
      try {
        console.info('[ArtHub Post]', {
          ready: postProcessor.ready,
          isHdr: postProcessor.isHdr,
          linearScene: postProcessor.linearScene,
          hdrGrading: postProcessor.hdrGrading,
          ldrCamera: postProcessor.ldrCamera,
        });
      } catch {}
      try { K.stageEffects?.setWebglPostActive?.(postProcessor.ready); } catch {}
    }
    await localTextures.init().catch(() => {}); // re-read mods imported from settings; mods take priority over pack textures
    const files = await K.loadSpineFiles(SP, gl.mgl, {
      progressiveTexture: false, retryIdleMs: 15000, retryHTTP: true,
      atlasURL: localTextures.url(model.atlas) || resolver?.atlasURL(model.atlas) || asset(dir + model.atlas),
      skeletonURL: localTextures.url(model.skel) || resolver?.skeletonURL(model.skel) || asset(dir + model.skel),
      signal,
      atlasPageURL: page => localTextures.url(page) || resolver?.atlasPageURL(page) || undefined,
      onProgress: text => { if (!signal.aborted) setMessage(text); },
    });
    atlas = files.atlas;
    throwIfAborted(signal);
    const data = readSkeletonData(SP, atlas, files.bytes);
    const profile = prepareProfile(rawProfile,data,fatedV2);
    const skeleton = new SP.Skeleton(data);
    const stateData = new SP.AnimationStateData(data);
    stateData.defaultMix = 0.12;
    const state = new SP.AnimationState(stateData);
    const manifest = packageAudio?.manifest || audioManifest;
    const audioModel = manifest?.models?.[model.id];
    const sound = audioModel ? new FatedSound(audioModel, manifest, packageAudio?.root || audioRoot, soundMode, probe) : null;
    sound?.setVolumes ? sound.setVolumes(soundLevels()) : sound?.setVolume(soundLevel());
    sound?.prime();
    const gestures = new FatedGestures(profile, skeleton, state, data, SP.TranslateTimeline, model.frame, authoredRules[model.id], sound, 0, packWaits);
    state.apply(skeleton);
    resolveReactionSlots(skeleton, state);
    K.updateWorldTransform(skeleton, SP.Physics?.pose);
    const bounds = (model.uncropped ? null : model.frame) || K.measureBounds(skeleton, SP, false);
    if (!bounds || bounds.maxX <= bounds.minX || bounds.maxY <= bounds.minY) throw new Error('立绘没有可见画面');
    scene = {
      model, skeleton, state, gestures, bounds, atlas, sound, pma: Boolean(atlas.pages[0].pma),
      nativeFrame: bounds,
      mattes: findFrameMattes(model, skeleton),
      partTarget: createPartTarget(skeleton, SP),
      localFatedResolver: resolver,
    };
    atlas = null;
    if (model.groupAssets) {
      const activeScene = scene;
      activeScene.loadingVariants = true;
      const variants = new Map([[0, {
        skeleton, state, gestures, atlas: activeScene.atlas, pma: activeScene.pma, mattes: activeScene.mattes,
        nativeFrame: activeScene.nativeFrame,
        partTarget: activeScene.partTarget,
      }]]);
      activeScene.extraAtlases = [activeScene.atlas];
      activeScene.variants = variants;
      // Multiple consecutive stages can share one atlas and one skeleton.
      const byAsset = new Map([[model.skel,variants.get(0)]]);
      for (let index = 1; index < profile.groups.length; index++) {
        const spec = model.groupAssets[profile.groups[index].id];
        if (!spec) continue;
        if (byAsset.has(spec.skel)) {
          variants.set(index,byAsset.get(spec.skel));
          continue;
        }
        try {
          const groupFiles = await K.loadSpineFiles(SP, gl.mgl, {
            progressiveTexture: false, retryIdleMs: 15000, retryHTTP: true,
            atlasURL: localTextures.url(spec.atlas) || resolver?.atlasURL(spec.atlas) || asset(dir + spec.atlas),
            skeletonURL: localTextures.url(spec.skel) || resolver?.skeletonURL(spec.skel) || asset(dir + spec.skel),
            signal,
            atlasPageURL: page => localTextures.url(page) || resolver?.atlasPageURL(page) || undefined,
          });
          activeScene.extraAtlases.push(groupFiles.atlas);
          throwIfAborted(signal);
          const groupData = readSkeletonData(SP, groupFiles.atlas, groupFiles.bytes);
          const groupProfile = prepareProfile(rawProfile,groupData,fatedV2);
          const groupSkeleton = new SP.Skeleton(groupData);
          const groupStateData = new SP.AnimationStateData(groupData);
          groupStateData.defaultMix = 0.12;
          const groupState = new SP.AnimationState(groupStateData);
          const groupGestures = new FatedGestures(groupProfile, groupSkeleton, groupState, groupData,
            SP.TranslateTimeline, spec.frame || model.frame, authoredRules[model.id], sound, index, packWaits);
          variants.set(index, { skeleton: groupSkeleton, state: groupState, gestures: groupGestures,
            atlas: groupFiles.atlas, pma: Boolean(groupFiles.atlas.pages[0].pma), mattes: findFrameMattes(model, groupSkeleton),
            nativeFrame: spec.frame || bounds,
            partTarget: createPartTarget(groupSkeleton, SP) });
          byAsset.set(spec.skel,variants.get(index));
        } catch (variantError) {
          if (signal.aborted) throw variantError;
          console.warn('[fated] variant skipped:', spec.skel, variantError);
        }
      }
      for (const variant of new Set(variants.values())) {
        variant.gestures.onGroupChange = (next, transition) => {
          if (variant === variants.get(next) || !variants.has(next)) return false;
          const target = variants.get(next);
          for (const key of ['x','y','scaleX','scaleY']) target.skeleton[key] = activeScene.skeleton[key];
          for (const key of ['displayFrame','fitScale','viewArea']) if (activeScene[key]) target[key] = activeScene[key];
          target.gestures.enterGroup(next, transition);
          Object.assign(activeScene, target);
          if (canvas.dataset.ready) setStageReady(true);
          if (panel.classList.contains('open') && partsDialog.classList.contains('on')) partsPanel.refresh();
          return true;
        };
      }
    }
    scene.loadingVariants = false;
    const groups = animationGroupsFor(scene);
    scene.animationGroups = groups;
    scene.animationClips = new Map(groups.flatMap(group => group.clips.map(clip => [clip.name, clip])));
    animationStage.replaceChildren(new Option('全部阶段', ''),
      ...groups.map(group => new Option(group.label, group.key)));
    animationStage.hidden = groups.length < 2;
    $('status').textContent = model.name + ' · ' + scene.animationClips.size + ' 个动作' + (resolver ? ' · 本地替换' : '');
    soundControl.value = soundMode;
    soundControl.disabled = !sound;
    renderSoundOptions(sound);
    resize();
    updateTools();
    playbackUI.refreshAnimations();
  } catch (error) {
    if (!signal.aborted) setMessage('加载失败 · ' + error.message, true);
  } finally {
    if (resolver && scene?.localFatedResolver !== resolver) resolver.dispose();
    K.disposeAtlas(atlas);
  }
}

function renderRoute() {
  if (K.pngExporting) {
    routePending = true;
    return;
  }
  routePending = false;
  const id = new URLSearchParams(location.search).get('id');
  const model = models.find(entry => entry.id === id);
  if (model) void showModel(model);
  else showLibrary();
}

function navigate(id) {
  if (scene?.model.id === id && canvas.dataset.ready) {
    if (library.classList.contains('open')) closeLibrary();
    return;
  }
  history.pushState(null, '', modelURL(id));
  renderRoute();
}

function previewFrame(picture) {
  const custom = picture === scene && K.crop.stageFrame();
  if (custom) return custom;
  return !K.framing.original && (!picture.model.uncropped || picture.model.displayFrame)
    && (picture.model.frame || picture.displayFrame !== picture.bounds) && picture.displayFrame;
}

let postProcessor = null;

function drawPortrait(picture, cropPreview = false, clearColor = null) {
  const { mgl, renderer } = gl;
  const raw = mgl.gl;
  if (!picture || picture.loadingVariants) {
    if (clearColor) raw.clearColor(...clearColor, 1);
    else raw.clearColor(0, 0, 0, 0);
    raw.clear(raw.COLOR_BUFFER_BIT);
    return;
  }
  const postParams = postProcessor?.ready ? composePostParams(K.stageEffects?.getPostState?.()) : null;
  const usingPost = Boolean(postParams?.active && postProcessor.begin(raw.drawingBufferWidth, raw.drawingBufferHeight, postParams, clearColor));
  if (!usingPost) {
    if (clearColor) raw.clearColor(...clearColor, 1);
    else raw.clearColor(0, 0, 0, 0);
    raw.clear(raw.COLOR_BUFFER_BIT);
  }
  const { skeleton } = picture;
  const frame = cropPreview && previewFrame(picture);
  if (frame) {
    // Some portraits draw an opaque matte past the authored frame.
    const x = raw.drawingBufferWidth / 2 + skeleton.x;
    const y = raw.drawingBufferHeight / 2 + skeleton.y;
    const left = Math.floor(x + frame.minX * skeleton.scaleX);
    const bottom = Math.floor(y + frame.minY * skeleton.scaleY);
    const right = Math.ceil(x + frame.maxX * skeleton.scaleX);
    const top = Math.ceil(y + frame.maxY * skeleton.scaleY);
    raw.scissor(left, bottom, right - left, top - bottom);
    raw.enable(raw.SCISSOR_TEST);
  }
  // Edge textures are separate from the scene lights and can share slots with animation attachments.
  const muted = muteFrameMattes(picture);
  const hiddenAttachments = [];
  try {
    for (const name of picture.partTarget.hidden) {
      const slot = picture.partTarget.slots.get(name);
      const attachment = slot.attachment;
      if (!isImageAttachment(attachment, runtime)) continue;
      // A temporary draw override preserves the current attachment, deform and timeline state.
      hiddenAttachments.push([slot, attachment]);
      slot.attachment = null;
    }
    renderer.begin();
    try {
      renderer.drawSkeleton(skeleton, picture.pma);
      if (cropPreview && highlightedPart) K.drawSlotHighlight(renderer, skeleton, highlightedPart);
    }
    finally { renderer.end(); }
  } finally {
    for (const [slot, attachment] of hiddenAttachments) slot.attachment = attachment;
    for (const [slot, opacity] of muted) slot.color.a = opacity;
    if (frame) raw.disable(raw.SCISSOR_TEST);
    if (usingPost) postProcessor.end(postParams, raw.drawingBufferWidth, raw.drawingBufferHeight);
  }
}

function renderFrame(t) {
  requestAnimationFrame(renderFrame);
  const dt = lastFrame ? Math.min((t - lastFrame) / 1000, 0.1) : 0;
  lastFrame = t;
  if (!gl || document.hidden || stage.hidden || K.pngExporting || K.measuringVideoPlayback || gl.mgl.gl.isContextLost()) return;
  if (!scene || scene.loadingVariants) { drawPortrait(null); return; }
  if (playing) scene.gestures.tick(t, dt);
  const { state, skeleton, gestures } = scene;
  if (playing) state.update(dt * playbackSpeed);
  state.apply(skeleton);
  resolveReactionSlots(skeleton, state);
  const recording = videoRecording?.capturing;
  if (recording) syncVideoFrame(videoRecording);
  else {
    const frame = portraitFrame(scene);
    if (scene.displayFrame !== frame) fit(frame, true);
  }
  const updateWorld = () => K.updateWorldTransform(skeleton, runtime.Physics?.update);
  updateWorld();
  gestures.applyOverrides(updateWorld);
  if (playing) gestures.updateDragDestination(t);
  if (!gestures.gesture?.dragging) delete canvas.dataset.gesture;
  if (!captureVideoFrame(t)) {
    drawPortrait(scene, !recording, recording ? videoRecording.clearColor : null);
    if(K.crop.editing) K.crop.present(canvas);
  }
  updateTools();
  const gauge = gestures.gauge;
  scoreMeter.hidden = !gauge;
  if (gauge) {
    const text = Math.round(gestures.score) + '/' + gauge.range[1];
    if (scoreText.textContent !== text) {
      scoreBar.max = gauge.range[1] - gauge.range[0];
      scoreBar.value = gestures.score - gauge.range[0];
      scoreText.textContent = text;
    }
  }
  if (!canvas.dataset.ready) {
    for (const atlas of new Set([scene.atlas, ...(scene.extraAtlases || [])])) K.queueTextureUpgrade(atlas);
    canvas.dataset.ready = 'true';
    setStageReady(true);
    setMessage('');
  }
  playbackUI.update();
  if (panel.dataset.tab === 'interaction' && panel.classList.contains('open')) {
    const motion = playbackTrack()?.animation?.name;
    const status = $('fated-interaction-status');
    const version = motion?.match(/_v([23])$/i)?.[1] || '1';
    const text = motion ? K.animationTitle(motion.replace(/_v[23]$/i,'')) + ' · V' + version : '等待互动';
    if (status.textContent !== text) status.textContent = text;
  }
  updateGuide(t);
}

  K.crop.configure({
    // Keep custom crop scoped to the Fated Guest character so triggering
    // interactions, switching animations, or advancing stages preserves it.
    key: () => scene && [scene.model.id],
    view: () => scene && {scale:scene.skeleton.scaleX,x:scene.skeleton.x,y:scene.skeleton.y},
  });
function portraitExportFrame(picture) {
  return K.crop.saved() || portraitFrame(picture, true);
}

function pngPose(quality) {
  return K.pngExportPose([scene.skeleton], quality, runtime, portraitExportFrame(scene));
}

function captureWorldPose(skeleton) {
  const { x, y, scaleX, scaleY } = skeleton;
  // Gesture overrides can affect the displayed bones after their local values are restored.
  const bones = skeleton.bones.map(bone => ({
    bone, a: bone.a, b: bone.b, c: bone.c, d: bone.d, x: bone.worldX, y: bone.worldY,
  }));
  return () => {
    const sx = skeleton.scaleX / scaleX, sy = skeleton.scaleY / scaleY;
    for (const saved of bones) {
      const { bone } = saved;
      bone.a = saved.a * sx; bone.b = saved.b * sx;
      bone.c = saved.c * sy; bone.d = saved.d * sy;
      bone.worldX = skeleton.x + (saved.x - x) * sx;
      bone.worldY = skeleton.y + (saved.y - y) * sy;
    }
  };
}

function portraitFilename(model) {
  return 'bd2-' + model.name.replace(/[\\/:*?"<>|]+/g, '_');
}

async function exportPortrait(quality, transparent, copy = false) {
  if (!scene || !canvas.dataset.ready || K.pngExporting || videoRecording) return;
  const picture = scene, { width, height } = canvas, { mgl, renderer } = gl;
  K.closeToolPopup();
  moreButton()?.focus({ preventScroll: true });
  try {
    await K.requireTextureQuality([picture.atlas, ...(picture.extraAtlases || [])]);
    if (scene !== picture || K.pngExporting || videoRecording) return;
    const applyWorldPose = captureWorldPose(picture.skeleton);
    const pose = pngPose(quality);
    cancelInput();
    const result = await K.exportPNG({
      canvas, size: pose.size, pose, transparent, copy, background: stageBackground.get(),
      filename: portraitFilename(picture.model) + '.png',
      resize(_scale, tile) {
        K.syncRendererSize(canvas, mgl, renderer);
        pose.apply(tile);
        applyWorldPose();
      },
      draw: () => drawPortrait(picture),
      restore() {
        pose.restore();
        K.resizeCanvas(canvas, renderer);
        K.syncRendererSize(canvas, mgl, renderer);
        if (canvas.width !== width || canvas.height !== height) fit();
        applyWorldPose();
        drawPortrait(picture, true);
      },
    });
    const label = copy ? '已复制图片' : '已导出 PNG';
    K.toast(label + ' · ' + result.w + '×' + result.h + (result.adapted ? '（适配尺寸）' : ''), 'ok');
  } catch (error) {
    if (K.isAbort(error)) K.toast('已取消导出', 'info');
    else K.toast((copy ? '复制失败 · ' : '导出失败 · ') + error.message, 'err');
  } finally {
    if (routePending && !K.pngExporting) renderRoute();
  }
}

function restoreVideoView(session) {
  if (!session.capturing) return;
  session.capturing = false;
  clearTimeout(session.limitTimer);
  recordingBar.hidden = true;
  delete stage.dataset.videoRecording;
  delete document.body.dataset.viewerExporting;
  stage.style.removeProperty('--video-aspect');
  if (scene !== session.picture) return;
  cancelInput();
  const { skeleton, gestures } = scene;
  K.resizeCanvas(canvas, gl.renderer);
  K.syncRendererSize(canvas, gl.mgl, gl.renderer);
  if (canvas.width === session.view.width && canvas.height === session.view.height) {
    Object.assign(skeleton, session.view.transform);
    const frame = portraitFrame(scene);
    if (scene.displayFrame !== frame) fit(frame, true);
  } else fit();
  const updateWorld = () => K.updateWorldTransform(skeleton, runtime.Physics?.pose);
  updateWorld();
  gestures.applyOverrides(updateWorld);
  drawPortrait(scene, true);
}

function stopVideoRecording(save = true) {
  const session = videoRecording;
  if (!session?.capturing) return;
  if (session.capture) session.capture.stop(save);
  else session.controller.abort();
  restoreVideoView(session);
}

async function completeVideoRecording(session) {
  try {
    const file = await session.capture.result;
    if (session.frameError) throw session.frameError;
    if (file) {
      await K.measureCustomVideo(file, session.quality, file.mode || 'recorder', file.codecName, session.skipped);
      K.finishMediaExport(
        file.blob,
        portraitFilename(session.picture.model) + '-互动.' + file.extension,
        session.size?.width,
        session.size?.height,
        {
          rate: file.rate,
          onRetry: skipped => { if (scene === session.picture) recordPortrait(session.quality, session.withAudio, skipped); },
          live: true,
        },
      );
      K.toast('已导出 ' + file.extension.toUpperCase() + ' 视频', 'ok');
      await K.measureCustomVideo(file, session.quality, file.mode || 'recorder', file.codecName, session.skipped);
      if (scene === session.picture) K.showVideoRate($('btnGif'), file.rate,
        skipped => recordPortrait(session.quality, session.withAudio, skipped), true);
    } else K.toast('已取消录制', 'info');
  } catch (error) {
    if(!session.controller.signal.aborted)await K.invalidateFailedVideoLimit(session.quality,error);
    K.toast('视频录制失败 · ' + error.message, 'err');
  } finally {
    restoreVideoView(session);
    session.audio?.release();
    videoRecording = null;
  }
}

function captureVideoFrame(now) {
  const session = videoRecording;
  if (!session?.capturing || !session.capture) return false;
  try {
    session.capture.frame(now, () => drawPortrait(session.picture, false, session.clearColor));
    const seconds = Math.min(VIDEO_LIMIT, Math.max(0, Math.floor((now - session.started) / 1000)));
    const text = Math.floor(seconds / 60) + ':' + String(seconds % 60).padStart(2, '0');
    if (recordingTime.value !== text) recordingTime.value = text;
  } catch (error) {
    session.frameError = error;
    stopVideoRecording(false);
  }
  return true;
}

function syncVideoFrame(session, frame = session.cropFrame || portraitExportFrame(session.picture)) {
  if (frame === session.frame) return;
  const { skeleton } = session.picture;
  // Recording keeps its canvas size when a transition opens the wider scene.
  const scale = Math.min(canvas.width / (frame.maxX - frame.minX), canvas.height / (frame.maxY - frame.minY));
  skeleton.scaleX = skeleton.scaleY = scale;
  skeleton.x = -(frame.minX + frame.maxX) * scale / 2;
  skeleton.y = -(frame.minY + frame.maxY) * scale / 2;
  session.frame = frame;
}

async function recordPortrait(quality, withAudio, skipped = []) {
  if (!scene || !canvas.dataset.ready || K.pngExporting || videoRecording) return;
  const controller = new AbortController();
  const background = stageBackground.get();
  const clearColor = background === 'checker' ? null : K.parseColor(background, [0, 0, 0]);
  const session = videoRecording = { picture: scene, controller, clearColor, capturing: false, quality, withAudio, skipped };
  K.closeToolPopup();
  try {
    await K.requireTextureQuality([scene.atlas, ...(scene.extraAtlases || [])]);
    throwIfAborted(controller.signal);
    if (scene !== session.picture) throw new DOMException('已切换立绘', 'AbortError');
    const { skeleton } = scene;
    const { x, y, scaleX, scaleY } = skeleton;
    session.cropFrame = K.crop.saved();
    const frame = session.frame = quality.videoFramePlan?.frame || session.cropFrame || portraitExportFrame(scene);
    session.view = { width: canvas.width, height: canvas.height, transform: { x, y, scaleX, scaleY } };
    session.capturing = true;
    const size = session.size = quality.videoFramePlan || K.exportDimensions(frame, quality, 'video', 0);
    K.requireVideoCanvasSize(size,K.videoCanvasLimit(gl.mgl.gl));
    const applyWorldPose = captureWorldPose(skeleton);
    cancelInput();
    stage.style.setProperty('--video-aspect', String(size.width / size.height));
    stage.dataset.videoRecording = 'true';
    document.body.dataset.viewerExporting = 'true';
    canvas.width = size.width;
    canvas.height = size.height;
    const raw = gl.mgl.gl;
    if (raw.drawingBufferWidth !== size.width || raw.drawingBufferHeight !== size.height) {
      throw new Error('设备无法分配当前画质的画布，请试试标准画质');
    }
    K.syncRendererSize(canvas, gl.mgl, gl.renderer);
    skeleton.scaleX = skeleton.scaleY = size.scale;
    skeleton.x = -size.centerX * size.scale;
    skeleton.y = -size.centerY * size.scale;
    applyWorldPose();
    drawPortrait(scene, false, clearColor);
    recordingTime.value = '0:00';
    $('recording-state').textContent = '准备录制';
    $('video-save').disabled = true;
    recordingBar.hidden = false;
    // Let the recording layout render before starting the capture clock.
    await K.awaitExportTask(new Promise(resolve => setTimeout(resolve, 200)), controller.signal);
    if (withAudio) {
      try { session.audio = scene.sound?.captureAudio(); } catch {}
      if (!session.audio) K.toast('本次录制没有录入互动声音', 'info');
    }
    try {
      session.capture = await startVideoCapture(K, canvas, quality, background, session.audio?.track, controller.signal, !!clearColor, skipped);
    } catch(error) {
      if(!controller.signal.aborted)await K.invalidateFailedVideoLimit(quality,error);
      throw error;
    }
    session.started = performance.now();
    $('recording-state').textContent = '录制中';
    $('video-save').disabled = false;
    $('video-save').focus({ preventScroll: true });
    session.limitTimer = setTimeout(() => stopVideoRecording(), VIDEO_LIMIT * 1000);
    void completeVideoRecording(session);
  } catch (error) {
    restoreVideoView(session);
    session.audio?.release();
    videoRecording = null;
    if (K.isAbort(error)) K.toast('已取消录制', 'info');
    else if(!K.videoRecovery(error,p=>recordPortrait(p,withAudio))) K.toast('无法开始录制 · ' + error.message, 'err');
  }
}

async function exportAction(clip, quality, inspection) {
  if (!scene || !clip || videoRecording || K.pngExporting) return;
  const variant = scene.variants?.get(clip.owner) || scene;
  const data = variant.skeleton.data;
  const group = variant.gestures.profile.groups[clip.groupIndex ?? variant.gestures.groupIndex];
  const skeleton = new runtime.Skeleton(data);
  const skin = (group.tools.find(tool => tool.id === clip.point?.tool) || group.tools[0])?.skin;
  if (skin && data.findSkin(skin)) skeleton.setSkinByName(skin);
  skeleton.setSlotsToSetupPose();
  const state = new runtime.AnimationState(new runtime.AnimationStateData(data));
  if (clip.track === 1) state.setAnimation(0, group.idle, true);
  const entry = state.setAnimation(clip.track, clip.name, false);
  const target = {
    ...scene, ...variant, skeleton, state,
    gestures: { group, groupIndex: clip.groupIndex ?? variant.gestures.groupIndex },
    mattes: findFrameMattes(scene.model, skeleton),
    partTarget: createPartTarget(skeleton, runtime),
  };
  target.partTarget.hidden = new Set(variant.partTarget.hidden);
  state.apply(skeleton);
  resolveReactionSlots(skeleton, state);
  const frame = quality.videoFramePlan?.frame || inspection?.frame || K.crop.saved(clip.name) || portraitFrame(target, true);
  const size = quality.videoFramePlan || K.exportDimensions(frame, quality, 'video', 0);
  if (inspection?.sizeOnly) return {...size, frame, deviceEdge:K.videoCanvasLimit(gl.mgl.gl),duration:entry.animation.duration || 1};
  const width = canvas.width, height = canvas.height, job = inspection?.job || K.exportProgress('animation');
  K.pngExporting = true;
  document.body.dataset.viewerExporting = 'true';
  cancelInput();
  if (!inspection) K.closeToolPopup();
  try {
    await K.requireTextureQuality([variant.atlas]);
    job.check();
    const raw = gl.mgl.gl;
    K.requireVideoCanvasSize(size,K.videoCanvasLimit(raw));
    canvas.width = size.width;
    canvas.height = size.height;
    K.syncRendererSize(canvas, gl.mgl, gl.renderer);
    const scale = Math.min(size.width / (frame.maxX - frame.minX), size.height / (frame.maxY - frame.minY));
    skeleton.scaleX = skeleton.scaleY = scale;
    skeleton.x = -(frame.minX + frame.maxX) * scale / 2;
    skeleton.y = -(frame.minY + frame.maxY) * scale / 2;
    const clearColor = K.parseColor(stageBackground.get(), [0, 0, 0]);
    let lastTime = 0;
    const result = await (inspection?.encode || K.encodeCanvasVideo)({canvas, quality, duration: entry.animation.duration || 1, signal: job.signal,
      draw(time) {
        // The encoder can retry a frame or rewind before switching formats.
        state.update(Math.max(0, time - lastTime));
        for (const track of state.tracks) if (track) track.trackTime = time;
        lastTime = time;
        state.apply(skeleton);
        resolveReactionSlots(skeleton, state);
        K.updateWorldTransform(skeleton, runtime.Physics?.pose);
        drawPortrait(target, false, clearColor);
      }, onProgress: value => job.update(value, '正在导出动作…') });
    job.check();
    if (inspection) return result;
    K.downloadBlob(result.blob, portraitFilename(target.model) + '_' + clip.name + '.' + result.extension);
    K.showVideoRate($('btnGif'), result.rate);
  } finally {
    canvas.width = width;
    canvas.height = height;
    K.syncRendererSize(canvas, gl.mgl, gl.renderer);
    K.pngExporting = false;
    delete document.body.dataset.viewerExporting;
    if (!inspection) job.close();
    if (routePending) renderRoute();
    else resize();
  }
}

function mountVideoOptions(panel) {
  panel.innerHTML = '<div class="col video-options">'
    + '<details class="arthub-export-block" data-title="画质" open><summary>画质</summary>'
    + '<label for="video-quality" class="arthub-visually-hidden">画质</label>'
    + '<select class="ctl" id="video-quality" aria-label="画质"></select></details>'
    + '<details class="arthub-export-block" data-title="视频来源" open><summary>视频来源</summary>'
    + '<select class="ctl video-purpose" aria-label="视频来源"><option value="action">导出所选动作</option><option value="live">录制互动过程</option></select>'
    + K.customVideoFieldsHtml
    + '</details>'
    + '<details class="arthub-export-block" data-title="动作（无声视频）" open><summary>动作（无声视频）</summary>'
    + '<label for="export-action" class="arthub-visually-hidden">动作（无声视频）</label>'
    + '<select class="ctl" id="export-action" aria-label="动作"></select>'
    + '<output class="video-export-summary" data-dimensions hidden aria-live="polite"></output>'
    + '<button type="button" class="action-export">导出所选动作</button></details>'
    + '<details class="arthub-export-block" data-title="互动录音" open><summary>互动录音</summary>'
    + '<label><input id="video-audio" type="checkbox"> 录入互动声音</label>'
    + '<p role="status">录制时可以点按、拖拽，最长 ' + VIDEO_LIMIT + ' 秒。</p>'
    + '<button class="record-start" type="button">开始录制</button></details>'
    + '</div>';
  const applyBlockStates = () => {
    let states = {};
    try { states = JSON.parse(localStorage.getItem('arthub.ui.sections.v1') || '{}') || {}; } catch {}
    panel.querySelectorAll('details.arthub-export-block').forEach((block) => {
      const key = 'export:' + String(block.dataset.title || '');
      if (Object.prototype.hasOwnProperty.call(states, key)) block.open = !!states[key];
      block.addEventListener('toggle', () => {
        try {
          const next = JSON.parse(localStorage.getItem('arthub.ui.sections.v1') || '{}') || {};
          next[key] = !!block.open;
          localStorage.setItem('arthub.ui.sections.v1', JSON.stringify(next));
          window.dispatchEvent(new CustomEvent('arthub-section-state', { detail: { key, open: !!block.open } }));
        } catch {}
      });
    });
  };
  applyBlockStates();
  const quality = panel.querySelector('#video-quality'), audio = panel.querySelector('#video-audio');
  const button = panel.querySelector('.record-start');
  const actionButton = panel.querySelector('.action-export');
  const actions = panel.querySelector('#export-action');
  for (const clip of scene.animationClips.values()) actions.add(new Option(clip.name, clip.name));
  const current = playbackTrack()?.animation.name;
  if (scene.animationClips.has(current)) actions.value = current;
  actionButton.onclick = async () => {
    try { await exportAction(scene.animationClips.get(actions.value), quality.value==='custom'?await custom.exportRequest():custom.request(quality.value)); }
    catch (error) { if (!K.isAbort(error) && !K.videoRecovery(error,p=>exportAction(scene.animationClips.get(actions.value),p).catch(e=>K.toast(e.message,'err')))) K.toast(error.message,'err'); }
  };
  const choices = K.animationExportPresets;
  for (const preset of choices) {
    const label = preset.id === 'medium' ? '标准' : '高清';
    quality.add(new Option(label + ' · 长边 ' + preset.videoEdge + ' · ' + VIDEO_FPS + ' 帧/秒', preset.id));
  }
  quality.add(new Option('自定义', 'custom'));
  const purpose=panel.querySelector('.video-purpose');
  const isLive=()=>purpose.value==='live';
  const liveFrame=()=>K.crop.saved() || portraitExportFrame(scene);
  const actionExport=(p,inspection)=>exportAction(scene.animationClips.get(actions.value),p,inspection);
  const audioSettings = () => {
    if (!audio.checked || audio.disabled) return null;
    const tap = scene.sound?.captureAudio();
    try { return tap?.track?.getSettings() ?? null; }
    finally { tap?.release(); }
  };
  const actual = (p,signal) => {
    if (!isLive()) return actionExport(p,{sizeOnly:true,job:K.videoInspectionJob(signal)});
    const frame = liveFrame();
    return {...K.exportDimensions(frame,p,'video',0), frame, deviceEdge:K.videoCanvasLimit(gl.mgl.gl),latencyMode:'realtime',audioSettings:audioSettings()};
  };
  const sample=(p,inspection)=>isLive()?actionExport(p,{...inspection,frame:liveFrame(),encode:opts=>inspection.encode({...opts,latencyMode:'realtime',audioSettings:audioSettings()})}):actionExport(p,inspection);
  const custom=K.mountCustomVideoFields(panel,actual,null,sample,()=>{quality.value='custom';update();});
  actions.addEventListener('change',()=>custom.refresh());
  audio.addEventListener('change',()=>custom.refresh());
  const saved = K.exportPrefs.get('animationQuality', store.get('videoQuality', 'medium'));
  quality.value = saved === 'custom' || choices.some(preset => preset.id === saved) ? saved : 'medium';
  audio.disabled = !scene.sound || soundMode === 'off';
  audio.checked = !audio.disabled && store.get('videoAudio', true);
  if (!window.VideoEncoder || !window.VideoFrame) {
    try {
      if (!canvas.captureStream) throw new Error('不支持画面捕获');
      K.videoExportFormats();
    } catch {
      button.disabled = true;
      panel.querySelector('[role="status"]').textContent = '当前浏览器不支持录制互动视频。';
    }
  }
  const canRecord = !button.disabled;
  const status = panel.querySelector('.video-options p[role="status"]'), readyMessage = status ? status.textContent : '';
  const update = () => {
    const summary=panel.querySelector('.video-export-summary');
    const primary=isLive()?button:actionButton;
    if(primary.previousElementSibling!==summary)primary.before(summary);
    custom.setPreview(quality.value);
    actions.hidden=actions.labels[0].hidden=actionButton.hidden=isLive();
    button.hidden=audio.closest('label').hidden=!isLive();
    status.hidden=!isLive();
    try {
      custom.request(quality.value);
      actionButton.disabled = !actions.value || !custom.canExport();
      button.disabled = !custom.canExport() || !canRecord || custom.request(quality.value).videoCodec==='png';
      status.textContent = isLive() && custom.request(quality.value).videoCodec === 'png' ? 'PNG 无损 MOV 可用于导出所选动作。' : readyMessage;
    } catch (error) {
      button.disabled = true;
      actionButton.disabled = true;
      status.textContent = error.message;
    }
  };
  purpose.onchange=()=>{update();custom.refresh();};
  quality.onchange = custom.group.oninput = update;
  update();
  button.onclick = async () => {
    K.exportPrefs.set('animationQuality', quality.value);
    store.set('videoQuality', quality.value);
    if (!audio.disabled) store.set('videoAudio', audio.checked);
    try { await recordPortrait(quality.value==='custom'?await custom.exportRequest():custom.request(quality.value), audio.checked); }
    catch (error) { K.toast(error.message, 'err'); }
  };
}

let highlightedPart = null;
const partsPanel = K.mountPartsPanel({
  listEl: $('fated-parts-list'),
  filterEl: $('fated-part-filter'),
  allEl: $('fated-parts-show'),
  noneEl: $('fated-parts-hide'),
  invEl: $('fated-parts-invert'),
  getTargets: () => scene ? [scene.partTarget] : [],
  onHover: id => { highlightedPart = id; },
});

function setPartPicking(enabled) {
  cancelInput();
  if (!enabled) { K.hideMenu(); partsPanel.clearSelection(); }
  else {
    panel.classList.remove('open');
    document.body.classList.remove('interaction-open');
    K.toast('点击画面选择部件，再打开「部件」可退出点选。', 'info', 2400);
  }
  stage.toggleAttribute('data-picking-parts', enabled);
  pickButton.setAttribute('aria-pressed', String(enabled));
  pickButton.textContent = enabled ? '结束点选' : '画面点选';
}

function partAt(clientX, clientY) {
  const { x, y } = toWorld(clientX, clientY);
  const { skeleton, partTarget } = scene;
  const frame = previewFrame(scene);
  if (frame) {
    const localX = (x - skeleton.x) / skeleton.scaleX;
    const localY = (y - skeleton.y) / skeleton.scaleY;
    if (localX < frame.minX || localX > frame.maxX || localY < frame.minY || localY > frame.maxY) return;
  }
  const muted = muteFrameMattes(scene);
  try {
    const drawOrder = skeleton.drawOrder.filter(slot => !partTarget.hidden.has(slot.data.name) &&
      isImageAttachment(slot.attachment, runtime));
    return K.hitTestPart({ drawOrder }, x, y);
  } finally {
    for (const [slot, opacity] of muted) slot.color.a = opacity;
  }
}

partsPanel.trackPointer(stage, () => !!scene && stage.hasAttribute('data-picking-parts'), partAt);

function closePanel() {
  panel.classList.remove('open');
  document.body.classList.remove('interaction-open');
  if (stage.hasAttribute('data-picking-parts')) setPartPicking(false);
}

function setStageReady(ready) {
  for (const button of [...zoomButtons, ...exportButtons, interactButton, $('btnAnimTab')]) button.disabled = !ready;
  const available = {
    anim: scene?.animationClips?.size,
    parts: scene?.partTarget.parts.length,
    interaction: Boolean(scene),
    voice: Boolean(scene),
  };
  for (const tab of panelTabs) {
    tab.disabled = !ready || !available[tab.dataset.panelTab];
    tab.hidden = ready && !available[tab.dataset.panelTab];
  }
}

function playbackTrack() {
  const overlay = scene?.state.getCurrent(1);
  return overlay && overlay.animationEnd > overlay.animationStart ? overlay : scene?.state.getCurrent(0);
}

function playbackCanEdit() {
  const gestures = scene?.gestures;
  return Boolean(gestures && !gestures.gesture && !gestures.switching &&
    (!gestures.reaction || gestures.reaction.kind === 'preview'));
}

function setPlaying(enabled) {
  if (!enabled) {
    cancelInput();
    scene?.sound?.stopReaction();
  }
  playing = enabled;
}

function animationOptions() {
  const groups = scene?.animationGroups ?? [];
  const listed = animationStage.value
    ? groups.find(group => group.key === animationStage.value)?.clips ?? []
    : [...(scene?.animationClips?.values() ?? [])];
  return listed.map(clip => ({
    name: clip.name,
    duration: (scene.variants?.get(clip.owner)?.skeleton ?? scene.skeleton).data.findAnimation(clip.name)?.duration ?? 0,
  }));
}

const playbackUI = window.createInteractionViewerUI({
  canvas: () => canvas,
  animations: animationOptions,
  playback: () => {
    const track = playbackTrack();
    const canEdit = playbackCanEdit();
    return {
      key: scene?.model.id,
      ready: Boolean(scene && canvas.dataset.ready),
      name: track?.animation.name,
      time: track ? track.getAnimationTime() - track.animationStart : 0,
      duration: track ? track.animationEnd - track.animationStart : 0,
      loop: track?.loop,
      playing,
      speed: playbackSpeed,
      canSeek: canEdit,
      canLoop: canEdit,
    };
  },
  selectAnimation(name) {
    const clip = scene?.animationClips?.get(name);
    if (!clip || !canvas.dataset.ready || K.pngExporting || videoRecording) return;
    cancelInput();
    setPlaying(true);
    scene.sound?.unlock();
    if (scene.variants) scene.gestures.enterGroup(clip.owner, false);
    scene.gestures.previewAnimation(clip);
  },
  setPlaying,
  setSpeed: speed => { playbackSpeed = speed; },
  setLoop(loop) {
    const track = playbackTrack();
    if (track && playbackCanEdit()) track.loop = loop;
  },
  seek(time) {
    const track = playbackTrack();
    if (!track || !playbackCanEdit()) return;
    const duration = track.animationEnd - track.animationStart;
    track.trackTime = Math.min(time, track.loop ? Math.max(0, duration - 0.000001) : duration);
    track.trackLast = track.nextTrackLast = track.trackTime;
    track.animationLast = track.nextAnimationLast = track.animationStart + track.trackTime;
  },
  onError: error => K.toast(error.message, 'err'),
});

async function prepareOriginals() {
  if (!scene) throw new Error('请先加载一个资源');
  const target = scene;
  await K.requireTextureQuality([target.atlas, ...(target.extraAtlases || [])]);
  if (target !== scene) throw new Error('资源已切换，请重新选择导出');
}

function mountPngOptions(popup) {
  popup.classList.add('viewer-tools-popup');
  K.mountExportOptions(popup, {
    prepareOriginals,
    kind: 'png',
    quality: store.get('pngQuality', 'high'),
    transparent: stageBackground.get() === 'checker',
    onChange: quality => store.set('pngQuality', quality),
    getSize: quality => pngPose(quality).size,
    getDetail: () => 'PNG · 当前互动姿势',
    onExport: (quality, transparent) => exportPortrait(quality, transparent),
    onCopy: (quality, transparent) => exportPortrait(quality, transparent, true),
  });
  if (activePackId && activeModel && scene && canvas.dataset.ready) {
    const wrap = document.createElement('div');
    wrap.style.cssText = 'margin-top:8px;padding-top:8px;border-top:1px solid rgba(255,255,255,0.1);';
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.textContent = '裁切当前画面为缩略图';
    btn.style.cssText = 'width:100%;padding:8px 10px;border-radius:8px;border:1px solid rgba(232,168,110,0.45);background:rgba(232,168,110,0.14);color:#f3d2b3;font-size:13px;font-weight:500;cursor:pointer;';
    btn.onmouseenter = () => { btn.style.background = 'rgba(232,168,110,0.24)'; };
    btn.onmouseleave = () => { btn.style.background = 'rgba(232,168,110,0.14)'; };
    btn.onclick = () => {
      K.closeToolPopup();
      openLiveThumbCropper();
    };
    const tip = document.createElement('div');
    tip.textContent = '按当前缩放、动作和滤镜截取 16:10 高清封面';
    tip.style.cssText = 'margin-top:4px;font-size:11px;color:rgba(255,255,255,0.52);line-height:1.35;';
    wrap.append(btn, tip);
    popup.append(wrap);
  }
}

function openLiveThumbCropper() {
  if (!activePackId || !activeModel || !scene || !canvas.dataset.ready) {
    K.toast('请先在资源包中打开一个角色', 'info');
    return;
  }
  const targetModel = activeModel;
  const targetPackId = activePackId;
  const targetModelId = targetModel.packModelId || targetModel.id;

  // Render the clean current frame immediately before copying from WebGL canvas
  try {
    drawPortrait(scene, false);
  } catch { /* fallback to current canvas contents */ }

  const snap = document.createElement('canvas');
  snap.width = Math.max(1, canvas.width);
  snap.height = Math.max(1, canvas.height);
  const snapCtx = snap.getContext('2d');
  snapCtx.drawImage(canvas, 0, 0);

  // Restore preview overlay cleanly
  try { drawPortrait(scene, true); } catch { /* noop */ }

  const OUT_W = 512;
  const OUT_H = 320;
  const baseScale = Math.max(OUT_W / snap.width, OUT_H / snap.height);
  let zoom = 1;
  let offsetX = 0;
  let offsetY = 0;
  let dragging = null;

  const existing = document.getElementById('fatedThumbCropModal');
  if (existing) existing.remove();

  const overlay = document.createElement('div');
  overlay.id = 'fatedThumbCropModal';
  overlay.style.cssText = 'position:fixed;inset:0;z-index:9999;display:flex;align-items:center;justify-content:center;padding:16px;background:rgba(0,0,0,0.68);backdrop-filter:blur(4px);';

  const card = document.createElement('div');
  card.style.cssText = 'width:min(520px,100%);background:#17191f;border:1px solid #2b2f3a;border-radius:14px;padding:18px;box-shadow:0 20px 60px rgba(0,0,0,0.55);color:#f0f2f5;font-family:inherit;';

  const title = document.createElement('div');
  title.textContent = `裁切缩略图 · ${targetModel.name || targetModelId}`;
  title.style.cssText = 'font-size:15px;font-weight:600;margin-bottom:4px;';

  const hint = document.createElement('div');
  hint.textContent = '拖动调整取景位置，滑块或滚轮缩放（输出 512×320）';
  hint.style.cssText = 'font-size:12px;color:#9aa1ad;margin-bottom:12px;';

  const frame = document.createElement('div');
  frame.style.cssText = 'width:100%;aspect-ratio:16/10;background:#0b0c10;border:1px solid #303542;border-radius:10px;overflow:hidden;position:relative;';

  const cropCanvas = document.createElement('canvas');
  cropCanvas.width = OUT_W;
  cropCanvas.height = OUT_H;
  cropCanvas.style.cssText = 'width:100%;height:100%;display:block;touch-action:none;cursor:grab;user-select:none;';
  frame.append(cropCanvas);

  const zoomRow = document.createElement('div');
  zoomRow.style.cssText = 'display:flex;align-items:center;gap:10px;margin-top:12px;';
  const zoomLabel = document.createElement('span');
  zoomLabel.textContent = '缩放';
  zoomLabel.style.cssText = 'font-size:12px;color:#9aa1ad;flex:0 0 auto;';
  const zoomSlider = document.createElement('input');
  zoomSlider.type = 'range';
  zoomSlider.min = '1';
  zoomSlider.max = '6';
  zoomSlider.step = '0.05';
  zoomSlider.value = '1';
  zoomSlider.style.cssText = 'flex:1;accent-color:#e5a970;';
  const zoomValue = document.createElement('span');
  zoomValue.textContent = '1.0×';
  zoomValue.style.cssText = 'font-size:12px;color:#d6dbe4;min-width:36px;text-align:right;font-variant-numeric:tabular-nums;';
  zoomRow.append(zoomLabel, zoomSlider, zoomValue);

  const actions = document.createElement('div');
  actions.style.cssText = 'display:flex;align-items:center;justify-content:flex-end;gap:8px;margin-top:14px;';
  const btnReset = document.createElement('button');
  btnReset.type = 'button';
  btnReset.textContent = '居中';
  btnReset.style.cssText = 'margin-right:auto;padding:7px 12px;border-radius:8px;border:1px solid #303542;background:transparent;color:#d6dbe4;font-size:13px;cursor:pointer;';
  const btnCancel = document.createElement('button');
  btnCancel.type = 'button';
  btnCancel.textContent = '取消';
  btnCancel.style.cssText = 'padding:7px 14px;border-radius:8px;border:1px solid #303542;background:#232730;color:#e5e8ed;font-size:13px;cursor:pointer;';
  const btnSave = document.createElement('button');
  btnSave.type = 'button';
  btnSave.textContent = '设为缩略图';
  btnSave.style.cssText = 'padding:7px 16px;border-radius:8px;border:none;background:#e5a970;color:#17130e;font-size:13px;font-weight:600;cursor:pointer;';
  actions.append(btnReset, btnCancel, btnSave);

  card.append(title, hint, frame, zoomRow, actions);
  overlay.append(card);
  document.body.append(overlay);

  const ctx = cropCanvas.getContext('2d');
  const clampOffsets = () => {
    const drawW = snap.width * baseScale * zoom;
    const drawH = snap.height * baseScale * zoom;
    const maxX = Math.max(0, (drawW - OUT_W) / 2);
    const maxY = Math.max(0, (drawH - OUT_H) / 2);
    offsetX = Math.max(-maxX, Math.min(maxX, offsetX));
    offsetY = Math.max(-maxY, Math.min(maxY, offsetY));
  };
  const render = () => {
    clampOffsets();
    const drawW = snap.width * baseScale * zoom;
    const drawH = snap.height * baseScale * zoom;
    ctx.fillStyle = '#0b0c10';
    ctx.fillRect(0, 0, OUT_W, OUT_H);
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(snap, (OUT_W - drawW) / 2 + offsetX, (OUT_H - drawH) / 2 + offsetY, drawW, drawH);
    zoomValue.textContent = `${zoom.toFixed(1)}×`;
    zoomSlider.value = String(zoom);
  };

  const onKeyDown = (e) => {
    if (e.key === 'Escape') close();
  };
  const close = () => {
    window.removeEventListener('keydown', onKeyDown);
    overlay.remove();
  };
  window.addEventListener('keydown', onKeyDown);

  overlay.addEventListener('pointerdown', (e) => {
    if (e.target === overlay) close();
  });
  btnCancel.onclick = close;
  btnReset.onclick = () => {
    zoom = 1;
    offsetX = 0;
    offsetY = 0;
    render();
  };
  zoomSlider.oninput = () => {
    zoom = Math.max(1, Math.min(6, Number(zoomSlider.value) || 1));
    render();
  };
  cropCanvas.addEventListener('wheel', (e) => {
    e.preventDefault();
    const delta = e.deltaY < 0 ? 0.15 : -0.15;
    zoom = Math.max(1, Math.min(6, zoom + delta));
    render();
  }, { passive: false });
  cropCanvas.addEventListener('pointerdown', (e) => {
    dragging = { id: e.pointerId, x: e.clientX, y: e.clientY, ox: offsetX, oy: offsetY };
    cropCanvas.style.cursor = 'grabbing';
    cropCanvas.setPointerCapture?.(e.pointerId);
  });
  cropCanvas.addEventListener('pointermove', (e) => {
    if (!dragging || dragging.id !== e.pointerId) return;
    const rect = cropCanvas.getBoundingClientRect();
    const scaleX = rect.width ? OUT_W / rect.width : 1;
    const scaleY = rect.height ? OUT_H / rect.height : 1;
    offsetX = dragging.ox + (e.clientX - dragging.x) * scaleX;
    offsetY = dragging.oy + (e.clientY - dragging.y) * scaleY;
    render();
  });
  const endDrag = (e) => {
    if (!dragging || dragging.id !== e.pointerId) return;
    dragging = null;
    cropCanvas.style.cursor = 'grab';
  };
  cropCanvas.addEventListener('pointerup', endDrag);
  cropCanvas.addEventListener('pointercancel', endDrag);

  btnSave.onclick = async () => {
    btnSave.disabled = true;
    btnCancel.disabled = true;
    btnReset.disabled = true;
    btnSave.textContent = '保存中…';
    try {
      const blob = await new Promise(resolve => {
        try { cropCanvas.toBlob(b => resolve(b), 'image/webp', 0.88); } catch { resolve(null); }
      }) || await new Promise(resolve => {
        try { cropCanvas.toBlob(b => resolve(b), 'image/png'); } catch { resolve(null); }
      });
      if (!blob) throw new Error('图片转换失败');
      const res = await fetch(
        `/__packs/${encodeURIComponent(targetPackId)}/thumbs/${encodeURIComponent(targetModelId)}`,
        { method: 'POST', headers: { 'Content-Type': blob.type || 'image/webp' }, body: blob }
      );
      if (!res.ok) throw new Error(`上传失败 HTTP ${res.status}`);
      if (typeof targetModel.packThumbUrl === 'string' && targetModel.packThumbUrl.startsWith('blob:')) {
        try { URL.revokeObjectURL(targetModel.packThumbUrl); } catch { /* noop */ }
      }
      targetModel.packThumbUrl = (typeof URL !== 'undefined' && URL.createObjectURL)
        ? URL.createObjectURL(blob)
        : `/__packs/${encodeURIComponent(targetPackId)}/thumbs/${encodeURIComponent(targetModelId)}.webp?t=${Date.now()}`;
      renderLibrary();
      K.toast('缩略图已更新', 'ok');
      close();
    } catch (err) {
      K.toast('缩略图更新失败 · ' + (err?.message || err), 'err');
      btnSave.disabled = false;
      btnCancel.disabled = false;
      btnReset.disabled = false;
      btnSave.textContent = '设为缩略图';
    }
  };

  render();
}

function setInteractionMode(enabled) {
  cancelInput();
  interactive = enabled;
  stage.dataset.panMode = enabled ? 'interact' : 'pan';
  interactButton.classList.toggle('on', enabled);
  interactButton.setAttribute('aria-pressed', String(enabled));
  interactButton.title = enabled ? '关闭立绘互动' : '开启立绘互动';
  if (!enabled) {
    clearGuide();
    delete canvas.dataset.hotspot;
  }
  syncHintControls();
}

function setImmersive(enabled) {
  document.body.classList.toggle('viewer-immersive', enabled);
  immersiveExit.hidden = !enabled;
  if (enabled) closePanel();
  K.refreshStageUI?.();
}

function refreshLibraryFilter() {
  page = 1;
  library.scrollTop = 0;
  renderLibrary();
}

sort.value = store.get('sort', 'default');
if (!sort.value) sort.value = 'default';
if (descending) sortDirection.title = '当前降序，点击切换为升序';
search.oninput = refreshLibraryFilter;
sort.onchange = () => { store.set('sort', sort.value); refreshLibraryFilter(); };
sortDirection.onclick = () => {
  descending = !descending;
  sortDirection.title = descending ? '当前降序，点击切换为升序' : '当前升序，点击切换为降序';
  K.setUiIcon(sortDirection, descending ? 'down' : 'up');
  store.set('descending', descending);
  refreshLibraryFilter();
};
libraryAll.onclick = () => { favoritesOnly = false; refreshLibraryFilter(); };
libraryStars.onclick = () => { favoritesOnly = true; refreshLibraryFilter(); };
Object.assign(K.navigation, {
    step: direction => { const next = neighbor(direction); if (next) navigate(next.id); },
    canStep: direction => !!neighbor(direction),
    openLibrary: () => { if (!K.pngExporting && !videoRecording) showLibrary(true); },
    toggleFavorite: () => { if (activeModel) toggleFavorite(activeModel.id); },
    isFavorite: () => starredIds().has(activeModel?.id),
    canFavorite: () => !!activeModel
  });
$('gridClose').onclick = closeLibrary;
$('retry').onclick = renderRoute;

$('btnAnimTab').onclick = () => panel.classList.add('open');
$('panel-close').onclick = closePanel;
for (const tab of panelTabs) {
  tab.addEventListener('click', () => {
    if (tab.dataset.panelTab === 'parts') partsPanel.refresh();
    else if (stage.hasAttribute('data-picking-parts')) setPartPicking(false);
  });
}
animationStage.onchange = () => playbackUI.refreshAnimations();
pickButton.onclick = () => setPartPicking(!stage.hasAttribute('data-picking-parts'));
interactButton.onclick = () => {
  const alreadyOpen = panel.classList.contains('open') && panel.dataset.tab === 'interaction';
  if (alreadyOpen) {
    closePanel();
    return;
  }
  K.hideMenu?.();
  K.closeToolPopup?.();
  if (!interactive) setInteractionMode(true);
  if (scene) {
    const { gestures, sound } = scene;
    if (gestures.reaction?.kind === 'preview') {
      sound?.stopReaction();
      gestures.enterGroup(gestures.groupIndex, false);
    }
    setPlaying(true);
  }
  playbackUI.showTab('interaction');
  panel.classList.add('open');
  document.body.classList.add('interaction-open');
};
K.setUiIcon(interactButton, 'interact', '互动');
setInteractionMode(interactive);
hints.addEventListener('click', event => {
  const button = event.target.closest('[data-hint-mode]');
  if (button) setGuideMode(button.dataset.hintMode);
});
syncHintControls();
$('restart').onclick = () => { cancelInput(); setPlaying(true); scene?.gestures.restart(); };
$('exit-interaction')?.addEventListener('click', () => {
  cancelInput();
  setGuideMode('off');
  setInteractionMode(false);
  closePanel();
});
$('zPct').onclick = $('fated-refit').onclick = () => fit();
$('zIn').onclick = () => zoom(K.stageZoom.step);
$('zOut').onclick = () => zoom(1 / K.stageZoom.step);
tool.onchange = () => scene?.gestures.chooseTool(Number(tool.value));
function renderSoundOptions(sound) {
  const language = $('ah-locale'), order = $('ah-order'), bgm = $('ah-bgm'), note = $('ah-sound-status');
  const get = key => { try { return localStorage.getItem('arthub.audio.' + key); } catch { return null; } };
  const put = (key,value) => { try { localStorage.setItem('arthub.audio.' + key,value); } catch {} };
  const available = [...(sound?.locales || [])];
  const names = {KR:'韩语',JP:'日语',default:'资源包默认'};
  language.replaceChildren(...available.map(code => new Option(names[code] || code, code)));
  if (!available.length) language.add(new Option('未提供配音',''));
  language.disabled = available.length < 2;
  order.disabled = !sound || !available.length;
  bgm.disabled = !sound?.hasBackground?.();
  bgm.checked = !bgm.disabled && get('bgm') !== 'off';
  note.textContent = !sound ? '没有找到当前角色的互动声音清单。' :
    bgm.disabled ? '当前资源包没有背景音轨。' :
    available.length === 1 ? '仅提供一种配音，多条录音按所选顺序播放。' : '';
  if (!sound) return;
  sound.bgm = bgm.checked;
  if (!sound.bgm) sound.stopAmbient();
  if (available.includes(get('language'))) sound.language = get('language');
  language.value = sound.language;
  sound.voiceOrder = ['cycle','shuffle','fixed'].includes(get('order')) ? get('order') : 'cycle';
  order.value = sound.voiceOrder;
  language.onchange = () => {
    sound.stopReaction(); sound.language = language.value; put('language',language.value); sound.unlock();
  };
  order.onchange = () => { sound.voiceOrder = order.value; put('order',order.value); };
  bgm.onchange = () => { put('bgm', bgm.checked ? 'on' : 'off'); sound.setBgm(bgm.checked); };
  sound.onUnavailable = () => {
    if (scene?.sound === sound) note.textContent = '部分音频无法播放，请检查资源包中的文件与音频清单。';
  };
}
soundControl.onchange = () => {
  soundMode = soundControl.value;
  scene?.sound?.setMode(soundMode);
};
if (K.inWorkspace) {
  window.ArtHubAudio.subscribe(() => scene?.sound?.setVolumes ? scene.sound.setVolumes(soundLevels()) : scene?.sound?.setVolume(soundLevel()));
  window.ArtHubAudio.mountChannelMixers?.($('fated-voice-volume'));
} else {
  volume.mount($('fated-voice-volume'), value => scene?.sound?.setVolume(value));
  window.ArtHubAudio?.mountChannelMixers?.($('fated-voice-volume'));
  window.ArtHubAudio?.subscribe?.(() => scene?.sound?.setVolumes?.(soundLevels()));
}

K.makeStagePopup($('btnPng'), mountPngOptions);
K.makeStagePopup($('btnGif'), popup => {
  popup.classList.add('viewer-tools-popup');
  K.prepareExportMenu(popup, prepareOriginals, mountVideoOptions);
});
K.makeStagePopup($('btnBg'), stageBackground.mount);
$('btnPresetImmersive').onclick = () => { setImmersive(true); immersiveExit.focus(); };
immersiveExit.onclick = () => { setImmersive(false); moreButton()?.focus(); };
$('video-save').onclick = () => stopVideoRecording();
$('video-cancel').onclick = () => stopVideoRecording(false);

K.initTheme(store);
K.bindThemePalette($('btnTheme'), store);
cards.dataset.density = store.get('density', 'standard');
K.stageFramingMenuItem = () => K.framing.menuItem({
  disabled: !scene || !canvas.dataset.ready || K.pngExporting || Boolean(videoRecording),
  onChange() {
    if (!scene || K.pngExporting || videoRecording) return;
    const restoreWorld = captureWorldPose(scene.skeleton);
    fit();
    restoreWorld();
    drawPortrait(scene, true);
  },
});
K.initStageUI({ canvas, refit: () => { if (!stage.hidden) resize(); } });
matchMedia('(max-width: 720px)').addEventListener('change', () => {if(K.inWorkspace)return; if (models.length) renderLibrary(); });
window.addEventListener('popstate', renderRoute);
window.addEventListener('blur', () => cancelInput());
document.addEventListener('visibilitychange', () => {
  if (document.hidden) {
    stopVideoRecording();
    cancelInput();
  }
});
K.observeCanvas(canvas, resize);
function panBy(dx, dy) {
  if (!scene || videoRecording?.capturing) return;
  const rect = canvas.getBoundingClientRect();
  if (!rect.width || !rect.height) return;
  scene.skeleton.x += dx * canvas.width / rect.width;
  scene.skeleton.y -= dy * canvas.height / rect.height;
}

K.bindPinch(stage, {
  ready: () => Boolean(scene && canvas.dataset.ready && interactionTouch === null && !K.pngExporting && !videoRecording?.capturing),
  isChrome: target => target !== canvas,
  // The interaction handler owns single taps.
  isTap: () => false,
  cancelDrag: () => cancelInput(),
  zoom,
  pan: panBy,
});

// Keep Safari's viewport zoom out of the interaction stage.
const preventBrowserZoom = event => event.preventDefault();
stage.addEventListener('gesturestart', preventBrowserZoom, { passive: false });
stage.addEventListener('gesturechange', preventBrowserZoom, { passive: false });

canvas.addEventListener('wheel', event => {
  event.preventDefault();
  if (!K.pngExporting) zoom(K.stageZoom.wheel(event.deltaY), event.clientX, event.clientY);
}, { passive: false });
canvas.addEventListener('contextmenu', event => event.preventDefault());
canvas.addEventListener('pointerdown', event => {
  if (!event.isPrimary || event.button !== 0 || !scene || !canvas.dataset.ready || K.pngExporting) return;
  if (stage.hasAttribute('data-picking-parts')) {
    K.hideMenu();
    pendingPartPick = null;
    partTap = { id: event.pointerId, x: event.clientX, y: event.clientY };
    canvas.setPointerCapture(event.pointerId);
    return;
  }
  const { pointerId, clientX, clientY } = event;
  const screen = { x: clientX, y: clientY };
  const world = toWorld(clientX, clientY);
  if (interactive) {
    if (!playing) return;
    scene.sound?.unlock();
    if (scene.gestures.inputLocked) return;
    scene.gestures.audioRadius = 18 * canvas.width / Math.max(1,canvas.clientWidth);
    if (scene.gestures.start(pointerId, screen, world, performance.now())) {
      // Some hotspots trigger before release. Keep the touch reserved until it ends.
      if (event.pointerType === 'touch') interactionTouch = pointerId;
      canvas.setPointerCapture(pointerId);
    }
    return;
  }
  if (!videoRecording?.capturing) {
    pan = { id: pointerId, world };
    canvas.setPointerCapture(pointerId);
  }
});
canvas.addEventListener('pointermove', event => {
  if (!scene) return;
  const { pointerId, clientX, clientY } = event;
  const picking = stage.hasAttribute('data-picking-parts');
  if (picking) {
    if (partTap?.id !== pointerId) return;
    if (!pan && Math.hypot(clientX - partTap.x, clientY - partTap.y) > 8) {
      pan = { id: pointerId, world: toWorld(partTap.x, partTap.y) };
    }
  }
  const world = toWorld(clientX, clientY);
  if (pan?.id === pointerId) {
    scene.skeleton.x += world.x - pan.world.x;
    scene.skeleton.y += world.y - pan.world.y;
    pan.world = world;
  } else if (!picking && playing && interactive) {
    scene.gestures.move(pointerId, { x: clientX, y: clientY }, world, performance.now());
  }
  if (picking) return;
  if (scene.gestures.gesture?.dragging) canvas.dataset.gesture = 'drag';
  if (event.pointerType === 'mouse' && !event.buttons) {
    canvas.dataset.hotspot = String(playing && interactive && !scene.gestures.inputLocked && scene.gestures.match(world).length > 0);
    updateMarkerHover(clientX, clientY);
  } else {
    updateMarkerHover(null, null);
  }
});
canvas.addEventListener('pointerleave', () => { delete canvas.dataset.hotspot; updateMarkerHover(null, null); });
canvas.addEventListener('pointerup', event => {
  if (stage.hasAttribute('data-picking-parts')) {
    if (!pan && partTap?.id === event.pointerId && Math.hypot(event.clientX - partTap.x, event.clientY - partTap.y) <= 8) {
      pendingPartPick = { x: event.clientX, y: event.clientY, target: scene?.partTarget };
    }
    cancelInput(event.pointerId);
    if (pendingPartPick && event.pointerType === 'touch') {
      const { x, y } = pendingPartPick;
      pendingPartPick = null;
      partsPanel.pick(partAt(x, y), x, y);
    }
    return;
  }
  if (playing && interactive && scene) {
    if (event.isPrimary) scene.sound?.unlock();
    scene.gestures.finish(event.pointerId, toWorld(event.clientX, event.clientY), performance.now());
  }
  cancelInput(event.pointerId);
});
// Open after the completed click so the same tap cannot dismiss its own menu.
canvas.addEventListener('click', event => {
  const pick = pendingPartPick;
  pendingPartPick = null;
  if (!pick || !stage.hasAttribute('data-picking-parts') || !scene || scene.partTarget !== pick.target || K.pngExporting) return;
  event.preventDefault();
  event.stopPropagation();
  partsPanel.pick(partAt(pick.x, pick.y), pick.x, pick.y);
});
canvas.addEventListener('pointercancel', event => cancelInput(event.pointerId));
canvas.addEventListener('lostpointercapture', event => cancelInput(event.pointerId));

if (probe) {
  window.fatedGuestProbe = () => canvas.dataset.ready ? {
    ...scene.gestures.snapshot(toClient), sound: scene.sound?.snapshot(),
    zoom: scene.skeleton.scaleX / scene.fitScale,
  } : null;
}

let activePackId = '';
const packModelFilesByFatedId = new Map();

async function start() {
  const params = new URLSearchParams(location.search);
  const packId = params.get('pack');
  activePackId = packId || '';
  const root = packId ? './20261107/' : (window.ARTHUB_COS_CONFIG?.fatedGuestAssetsRoot || './20261107/');
  assetsRoot = new URL(root.replace(/\/?$/, '/'), location.href);
  // Local manifests are resolved separately for each selected model.
  const soundRoot = packId ? null : window.ARTHUB_COS_CONFIG?.fatedGuestAudioRoot;
  if (soundRoot) {
    const url = new URL(soundRoot.replace(/\/?$/, '/'), location.href);
    if (url.origin === location.origin || url.protocol === 'https:') audioRoot = url;
  }
  const [catalog, rules, sound] = await Promise.all([
    K.fetchJSON('./catalog.json?v=20261206-mod-audio1'), K.fetchJSON('./rules.json'),
    audioRoot ? K.fetchJSON(new URL('manifest.json', audioRoot).href).catch(() => null) : null,
  ]);
  if (catalog.schemaVersion !== 1 || !catalog.models.length) throw new Error('互动规则目录为空或版本不匹配');
  if (rules.version !== 1 || !catalog.models.every(model => rules.models?.[model.id])) throw new Error('互动规则不匹配');
  authoredRules = rules.models;
  if (sound?.models && sound.files) audioManifest = sound;
  models = catalog.models;

  if (packId) {
    try {
      const packCatalog = await K.fetchJSON(`/__packs/${encodeURIComponent(packId)}/catalog`);
      const packModels = combineStageModels(Array.isArray(packCatalog?.models) ? packCatalog.models : [], catalog.models);
      const matchedList = [];
      const seenFatedIds = new Set();

      for (const pm of packModels) {
        const files = Array.isArray(pm.files) ? pm.files : [];
        if (!files.length) continue;
        let cm = null;
        const hay = `${pm.dir || ''} ${pm.entry || ''} ${pm.name || ''}`;
        const m = hay.match(/dating\s*(\d+)/i);
        if (m) {
          cm = catalog.models.find(item => item.id === 'dating' + m[1]) || null;
        }
        if (!cm) {
          const fakeEntries = files.map(rel => ({ name: rel.split('/').pop(), path: rel }));
          const detected = detectFatedModel(fakeEntries, catalog.models);
          cm = detected?.model || null;
        }
        if (!cm) {
          try {
            const packBase = `/__packs/${encodeURIComponent(packId)}/files/`;
            const found = await detectFatedId(files, rel => packBase + rel.split('/').map(encodeURIComponent).join('/'), packId + '|' + (pm.dir || pm.name || ''));
            if (found) cm = catalog.models.find(item => item.id === found) || null;
          } catch { /* 内容识别失败时忽略 */ }
        }
        if (!cm || seenFatedIds.has(cm.id)) continue;
        seenFatedIds.add(cm.id);
        const clone = {
          ...cm,
          name: pm.name || cm.name,
          packThumbUrl: pm.hasThumb && pm.thumbUrl ? pm.thumbUrl : '',
          packModelId: pm.id || '',
        };
        packModelFilesByFatedId.set(cm.id, files);
        matchedList.push(clone);
      }

      if (matchedList.length) {
        models = matchedList;
        const reqId = params.get('id');
        const initial = matchedList.find(x => x.id === reqId) || matchedList[0];
        if (!reqId || !matchedList.some(x => x.id === reqId)) {
          const nextUrl = new URL(location.href);
          nextUrl.searchParams.set('id', initial.id);
          nextUrl.searchParams.set('localFated', '1');
          history.replaceState(null, '', nextUrl);
        }
      }

    } catch (err) {
      console.warn('本地互动包自动挂载失败:', err);
    }
  }

  if (K.inWorkspace) renderLibrary();
  renderRoute();
  requestAnimationFrame(renderFrame);
}

start().catch(error => { $('gridSub').textContent = error.message; });
