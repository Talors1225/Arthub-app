// 按骨骼文件内容识别多阶段手势互动角色：不依赖文件名。
// 指纹来自各角色骨骼文件里独有的字符串（骨骼/插槽/附件名）的 32 位哈希。
let fingerprints;
const cache = new Map();
const MIN_SCORE = 0.5;

const fnv = (s) => {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 0x01000193) >>> 0; }
  return h;
};

async function loadFingerprints() {
  if (!fingerprints) {
    fingerprints = fetch(new URL('./fingerprints.json?v=1', import.meta.url))
      .then((r) => (r.ok ? r.json() : null))
      .then((j) => (j && j.models ? Object.entries(j.models).map(([id, list]) => [id, new Set(list)]) : []))
      .catch(() => []);
  }
  return fingerprints;
}

export async function scoreSkeleton(buffer) {
  const refs = await loadFingerprints();
  if (!refs.length) return null;
  const text = new TextDecoder('latin1').decode(buffer);
  const seen = new Set();
  for (const m of text.matchAll(/[\x21-\x7e]{6,40}/g)) seen.add(fnv(m[0]));
  let best = null, second = 0;
  for (const [id, set] of refs) {
    let hit = 0;
    for (const h of set) if (seen.has(h)) hit++;
    const score = hit / set.size;
    if (!best || score > best.score) { if (best) second = best.score; best = { id, score }; }
    else if (score > second) second = score;
  }
  return best && best.score >= MIN_SCORE && best.score - second >= 0.2 ? best : null;
}

// 骨骼候选：二进制 .skel（含 .skel.bytes）与文本 Spine JSON（含 gzip 压缩的 .json.gz）。
// 排除 Live2D 与配置类 JSON，避免无谓的抓取。
const SKELETON_RE = /\.(?:skel(?:\.bytes)?|json(?:\.gz)?)$/i;
const NON_SKELETON_RE = /(?:motion3|exp3|physics3|pose3|cdi3|model3|interaction|package_manifest|catalog|manifest|config|atlas)\.json(?:\.gz)?$/i;

export function isSkeletonFile(rel) {
  const path = String(rel || '');
  return SKELETON_RE.test(path) && !NON_SKELETON_RE.test(path);
}

// .json.gz 先解压，否则指纹匹配拿到的是 gzip 字节。
async function readSkeletonBytes(res, rel) {
  const buffer = await res.arrayBuffer();
  if (!/\.gz$/i.test(rel) || typeof DecompressionStream !== 'function') return buffer;
  try {
    const stream = new Response(buffer).body.pipeThrough(new DecompressionStream('gzip'));
    return await new Response(stream).arrayBuffer();
  } catch { return buffer; }
}

// files: 相对路径数组；urlOf(rel) -> 可 fetch 的地址。返回角色 id（如 dating12）或 null。
export async function detectFatedId(files, urlOf, key = '') {
  const cacheKey = key || (files || []).join('|');
  if (cache.has(cacheKey)) return cache.get(cacheKey);
  const task = (async () => {
    const skels = (files || []).filter(isSkeletonFile);
    for (const rel of skels) {
      try {
        const res = await fetch(urlOf(rel), { cache: 'force-cache' });
        if (!res.ok) continue;
        const hit = await scoreSkeleton(await readSkeletonBytes(res, rel));
        if (hit) return hit.id;
      } catch { /* 忽略单个文件失败 */ }
    }
    return null;
  })();
  cache.set(cacheKey, task);
  return task;
}