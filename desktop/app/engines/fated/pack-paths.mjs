// Model paths are relative to the selected library. The folder containing
// 01_model also owns its sibling 02_interaction and 03_audio directories.
const isSafeSegments = (segs) => segs.every((s) => s && s !== '.' && s !== '..' && !s.includes('\0'));

export function packagePrefixes(files = []) {
  const normalized = [];
  for (const file of files || []) {
    const clean = String(file || '').replace(/\\/g, '/').replace(/^\/+/, '');
    if (clean) normalized.push(clean.split('/'));
  }

  const prefixes = new Set();
  for (const parts of normalized) {
    const index = parts.map((s) => s.toLowerCase()).lastIndexOf('01_model');
    if (index < 0 || index >= parts.length - 1) continue;
    const parent = parts.slice(0, index);
    if (!isSafeSegments(parent)) continue;
    prefixes.add(parent.length ? parent.join('/') + '/' : '');
  }

  for (const parts of normalized) {
    const dirParts = parts.slice(0, -1);
    if (!dirParts.length || !isSafeSegments(dirParts)) continue;
    for (let len = dirParts.length; len >= 1; len -= 1) {
      prefixes.add(dirParts.slice(0, len).join('/') + '/');
    }
  }

  prefixes.add('');
  return [...prefixes];
}

export function interactionPaths(files, preferV2=true) {
  const names = ['interaction.json','interaction-v2.json'];
  if (preferV2) names.reverse();
  return packagePrefixes(files).flatMap(prefix =>
    ['02_interaction/', 'interaction/', ''].flatMap(dir => names.map(name => prefix + dir + name)));
}

export function encodedPath(path) {
  return path.split('/').map(encodeURIComponent).join('/');
}

export async function readModelAudio(id, files, base, getJSON, signal) {
  const candidates = [
    '03_audio/audio_manifest_' + id + '.json', '03_audio/audio_manifest.json',
    '03_audio/manifest.json', 'audio/manifest.json'
  ];
  // Keep the first sound directory. "ambient/BGM/..." has two matching names.
  const clean = raw => {
    const path = String(raw).replace(/\\/g,'/');
    const start = path.search(/(?:^|\/)(?:ambient|fx|voice|sfx|ui|bgm)\//i);
    return start > 0 ? path.slice(start + 1) : path.replace(/^\//,'');
  };
  for (const prefix of packagePrefixes(files)) {
    for (const path of candidates) {
      if (signal?.aborted) throw signal.reason;
      const url = new URL(encodedPath(prefix + path), base);
      const data = await getJSON(url.href, {signal}).catch(() => null);
      if (!data?.models?.[id] || !data.files) continue;
      const manifest = path === 'audio/manifest.json' ? data : {
        ...data,
        files: Object.fromEntries(Object.entries(data.files).map(([key, rel]) => [key,clean(rel)])),
        variants: Object.fromEntries(Object.entries(data.variants || {}).map(([key, paths]) =>
          [key,Array.isArray(paths) ? paths.map(clean) : []]))
      };
      const root = new URL('.',url);
      // This standard bundle records the stage-entry effect only in its FX list.
      if (id === 'dating23' && path.startsWith('03_audio/') && !manifest.models[id].switches?.motion2_0) {
        const events = await getJSON(new URL('events_all.json',root).href, {signal}).catch(() => null);
        const event = 'event:/Cinematic/Visual_Novel/Char067592/Interaction/idle3/motion2_0';
        if (Array.isArray(events?.fx) && events.fx.some(row => row?.path === event && !row.err)) {
          manifest.files[event] ||= 'fx/' + event.slice('event:/'.length) + '.mp3';
          const model = manifest.models[id];
          manifest.models = {...manifest.models, [id]:{...model,switches:{...model.switches,motion2_0:{fx:event}}}};
        }
      }
      return {manifest, root};
    }
  }
  return null;
}

// Windows lists each skeleton. Android lists each folder. Build the same card
// for a complete set of stages and keep all files from the same source directory.
export function combineStageModels(items, catalog) {
  const required = new Map();
  for (const cm of catalog || []) {
    const assets = new Set(Object.values(cm.groupAssets || {}).map(s=>s.skel?.toLowerCase()).filter(Boolean));
    if (assets.size>1) for (const name of assets) required.set(name,{cm,assets});
  }
  const parts = new Map(), owners = new Map();
  for (const item of items) {
    const entry = String(item.entry || '').replace(/\\/g,'/');
    const leaf = entry.slice(entry.lastIndexOf('/')+1).toLowerCase();
    const info = required.get(leaf);
    if (!info || !Array.isArray(item.files)) continue;
    const dir = entry.slice(0,entry.length - leaf.length);
    const key = info.cm.id + '/' + dir;
    if (!parts.has(key)) parts.set(key,{...info,dir,files:new Set(),rows:[]});
    const group=parts.get(key);
    group.rows.push(item);
    if (leaf===info.cm.skel.toLowerCase()) group.main=item;
    for (const rel of item.files) group.files.add(rel);
  }
  const packages = new Set();
  for (const group of parts.values()) {
    const names = new Set([...group.files].map(f=>f.split(/[\\/]/).pop().toLowerCase()));
    if (![...group.assets].every(name=>names.has(name))) continue;
    const main=group.main || group.rows[0];
    const name = /^(?:illust_dating\d+(?:_\d+)?|spine)$/i.test(main.name) ? group.cm.name : main.name;
    group.result={...main,name,files:[...group.files]};
    for (const row of group.rows) owners.set(row,group);
    const base = group.dir.match(/^(.*\/)?01_model\//i);
    if (base) packages.add(group.cm.id+'|'+(base[1]||''));
  }
  return items.flatMap(item=>{
    const group=owners.get(item);
    if (!group) return [item];
    const demo=group.dir.match(/^(.*\/)?05_runnable_demo\//i);
    if (demo && packages.has(group.cm.id+'|'+(demo[1]||''))) return [];
    return item===group.rows[0] ? [group.result] : [];
  });
}
