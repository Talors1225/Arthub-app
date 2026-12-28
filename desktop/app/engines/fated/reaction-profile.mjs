// Preserve the user's preference when both tracks exist, falling back per clip.
const variant = /_v[23]$/i;
export function prepareProfile(raw, data, preferVariants) {
  const available = new Set(data.animations.map(a => a.name));
  function resolve(name) {
    if (!name || typeof name !== 'string') return name;
    const base = name.replace(variant, '');
    const candidates = preferVariants ? [base+'_v3', base+'_v2', base] : [base, base+'_v3', base+'_v2'];
    return candidates.find(n => available.has(n)) || name;
  }
  // Only remap animation ids. A point's bone name, source id and rule keys
  // may also end in a version suffix and must remain stable.
  const actionKeys = new Set(['idle','switch','motions','reactions','stop','loop','success','fail','animation']);
  function walk(value, key) {
    if (Array.isArray(value)) return value.map(item => walk(item,key));
    if (value && typeof value === 'object')
      return Object.fromEntries(Object.entries(value).map(([k,v]) => [k,walk(v,k)]));
    return actionKeys.has(key) ? resolve(value) : value;
  }
  if (!preferVariants) {
    data.animations = data.animations.filter(a => !variant.test(a.name) || resolve(a.name) === a.name);
  }
  const out = walk(raw,'');
  // Newer packs (e.g. dating24) may omit optional `hold` / array fields on interaction points.
  if (out && Array.isArray(out.points)) {
    for (const pt of out.points) {
      if (!pt || typeof pt !== 'object') continue;
      if (!Array.isArray(pt.reactions)) pt.reactions = [];
      if (!Array.isArray(pt.motions)) pt.motions = [];
      if (!Array.isArray(pt.destinations)) pt.destinations = [];
      const h = (pt.hold && typeof pt.hold === 'object') ? pt.hold : {};
      pt.hold = {
        action: Number.isFinite(Number(h.action)) ? Number(h.action) : 0,
        threshold: Number.isFinite(Number(h.threshold)) ? Number(h.threshold) : 0,
        loop: Array.isArray(h.loop) ? h.loop : [],
        success: Array.isArray(h.success) ? h.success : [],
        fail: Array.isArray(h.fail) ? h.fail : [],
      };
    }
  }
  return out;
}

// Some V3 overlays have a delayed or missing key for their matching idle
// attachment. Only mask competing slots, preserving idle for all other bones.
const handoff = new Map();
handoff.set('mix1_5_2_v3', ['idle1_v3','B_Panty_normal_v3','B_Panty_grab1_v3','B_Panty_grab2']);
for (let i=1; i<=9; i++) handoff.set('mix3_9_'+i+'_v3', ['idle3_v3','C_crotch_v3','C_crotch_touch_v3']);
handoff.set('mix3_43_1_v3', ['idle3_v3','C_crotch_v3','C_lower_body_gather_crotch_v3']);
handoff.set('mix3_46_1_v3', ['idle3_v3','C_crotch_v3','C_crotch_touch_v3']);
const resolved = new WeakMap();
const delayedClears = new WeakMap();

function getDelayedClearTimelines(animation) {
  if (!animation || !Array.isArray(animation.timelines)) return [];
  let cached = delayedClears.get(animation);
  if (cached) return cached;
  cached = [];
  for (const tl of animation.timelines) {
    if (
      tl &&
      typeof tl.slotIndex === 'number' &&
      Array.isArray(tl.frames) &&
      Array.isArray(tl.attachmentNames) &&
      tl.frames.length > 0 &&
      tl.frames[0] > 0 &&
      !tl.attachmentNames[0]
    ) {
      cached.push({ slotIndex: tl.slotIndex, firstFrame: tl.frames[0] });
    }
  }
  delayedClears.set(animation, cached);
  return cached;
}

export function resolveReactionSlots(skeleton,state) {
  const entry = state.getCurrent(1);
  if (!entry?.animation) return;

  // General rule: if a track-1 reaction has a sparse AttachmentTimeline whose
  // first key clears the slot to null after t=0, track 0 (idle) would otherwise
  // leave its attachment visible on frames 0..firstFrame. Mask it until firstFrame.
  const delayed = getDelayedClearTimelines(entry.animation);
  if (delayed.length) {
    const time = entry.trackTime || 0;
    for (const item of delayed) {
      if (time < item.firstFrame) {
        const slot = skeleton.slots?.[item.slotIndex];
        if (slot?.attachment) slot.setAttachment(null);
      }
    }
  }

  const rule = handoff.get(entry.animation.name);
  if (!rule || state.getCurrent(0)?.animation?.name !== rule[0]) return;
  let slots = resolved.get(skeleton);
  if (slots?.rule !== rule) {
    slots = { rule, base:skeleton.findSlot(rule[1]), other:rule.slice(2).map(name=>skeleton.findSlot(name)) };
    resolved.set(skeleton,slots);
  }
  if (!slots.base || !slots.other[0]) return;
  if (slots.other.some(s=>s?.attachment)) {
    if (slots.base.attachment) slots.base.setAttachment(null);
  } else if (!slots.base.attachment && entry.mixingFrom?.animation?.name === 'mix1_5_1_v3' && rule[0] === 'idle1_v3') {
    const idle = skeleton.getAttachment(slots.base.data.index, slots.base.data.name);
    if (idle) slots.base.setAttachment(idle);
  }
}
