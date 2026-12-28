/* Shared parts list, selection, canvas confirmation, and visibility history. */
(() => {
  'use strict';
  const K = window.SpineKit;

  // ---------- 精简清晰的部件大类分组（少而准，不拆分碎裂前缀组、不强行猜测前景/中景/后景） ----------
  const BASE_GROUPS = [
    { id: 'character', label: '角色主体' },
    { id: 'outfit', label: '服装与配饰' },
    { id: 'scene', label: '背景与特效' },
    { id: 'other', label: '其它部件' },
    { id: 'helper', label: '辅助与隐藏层' },
  ];
  const SEMANTIC_GROUP_IDS = new Set(['character', 'outfit', 'scene']);
  const BASE_GROUP_MAP = new Map(BASE_GROUPS.map(g => [g.id, g]));

  // 仅当模型具备明确、高覆盖率的语义部件命名时才启用分组；纯编号/杂乱图层直接平铺展示，不硬分「其它/隐藏层」
  function shouldGroupParts(items) {
    const visible = items.filter(item => item.groupId !== 'helper');
    if (visible.length < 4) return false;
    const semantic = visible.filter(item => SEMANTIC_GROUP_IDS.has(item.groupId));
    if (semantic.length < 4) return false;
    const semanticGroups = new Set(semantic.map(item => item.groupId));
    if (semanticGroups.size < 2) return false;
    return (semantic.length / visible.length) >= 0.45;
  }

  // 常见方位/前后修饰前缀，用于识别中文拼音复合词（如 zuotui / youxiong / youxiuzi / qianfa）
  const DIR_PREFIX_RE = /^(?:zuo|you|qian|hou|shang|xia|nei|wai|da|xiao|left|right|front|back|upper|lower|inner|outer)(?=[a-z]{2,})/;

  // 优先级：服装与配饰 -> 角色主体 -> 背景与特效，避免 youxiuzi(袖子) / wazi(袜子) / hair_shadow 误归类
  const GROUP_SPECS = [
    [
      'outfit',
      new Set([
        'cloth', 'clothes', 'outfit', 'costume', 'uniform', 'suit', 'dress', 'skirt', 'shirt',
        'blouse', 'vest', 'coat', 'jacket', 'blazer', 'cardigan', 'sweater', 'hoodie', 'cloak',
        'cape', 'mantle', 'shawl', 'scarf', 'muffler', 'collar', 'lapel', 'tie', 'necktie',
        'bowtie', 'ribbon', 'bow', 'frill', 'lace', 'ruffle', 'hem', 'pleat', 'strap', 'belt',
        'waistband', 'buckle', 'sash', 'apron', 'pant', 'pants', 'shorts', 'jeans', 'underwear',
        'bra', 'panty', 'panties', 'bikini', 'swimsuit', 'lingerie', 'bodysuit', 'leotard', 'corset',
        'sleeve', 'sleeves', 'cuff', 'glove', 'gloves', 'bracelet', 'bangle', 'armband', 'gauntlet',
        'shoe', 'shoes', 'boot', 'boots', 'sandal', 'slipper', 'sneaker', 'heel', 'sock', 'socks',
        'stocking', 'stockings', 'tights', 'pantyhose', 'garter', 'legging', 'leggings', 'anklet',
        'cap', 'hat', 'beret', 'helmet', 'hood', 'crown', 'tiara', 'headband', 'hairband', 'hairpin',
        'glasses', 'goggle', 'goggles', 'monocle', 'eyepatch', 'veil', 'headset', 'headphone',
        'earphone', 'earring', 'earrings', 'zipper', 'pocket', 'badge', 'medal', 'brooch', 'pendant',
        'necklace', 'choker', 'jewel', 'gem', 'pearl', 'chain', 'bell', 'bag', 'pouch', 'backpack',
        'holster', 'sheath', 'armor', 'pauldron', 'wing', 'wings', 'feather', 'tail', 'fur', 'acc',
        'accessory', 'deco', 'decor', 'ornament',
        'gun', 'rifle', 'pistol', 'handgun', 'shotgun', 'sniper', 'smg', 'launcher', 'cannon',
        'turret', 'barrel', 'muzzle', 'scope', 'magazine', 'ammo', 'bullet', 'grenade', 'missile',
        'rocket', 'bomb', 'weapon', 'wpn', 'sword', 'blade', 'katana', 'saber', 'dagger', 'knife',
        'axe', 'spear', 'lance', 'halberd', 'scythe', 'hammer', 'staff', 'wand', 'arrow', 'quiver',
        'shield', 'drone', 'mecha', 'robot',
        'yifu', 'fuzhuang', 'qun', 'qunzi', 'qunbai', 'kuzi', 'duanku', 'waitao', 'chenshan',
        'shangyi', 'xiayi', 'neiyi', 'neiku', 'xiongzhao', 'yongyi', 'pifeng', 'weijin', 'lingdai',
        'lingzi', 'yaodai', 'sidai', 'caidai', 'peishi', 'xianglian', 'beibao', 'chibang', 'yumao',
        'weiba', 'hudiejie', 'xiuzi', 'xiukou', 'shoutao', 'xiezi', 'xie', 'xuezi', 'wazi', 'wa',
        'siwa', 'diaowadai', 'maozi', 'fashi', 'toushi', 'erhuan', 'wuqi', 'qiang', 'changjian',
        'fuku', 'sukaato', 'kutsu', 'kutsushita', 'buki',
      ]),
      /衣服|衣物|服装|裙|裤|袖|衣领|丝带|彩带|腰带|配饰|头饰|发饰|眼镜|帽|鞋|靴|袜|手套|背包|护甲|翅膀|羽毛|尾巴|围巾|披风|蝴蝶结|项链|内衣|泳装|武器|枪|銃|炮|长剑|盾牌|法杖/,
    ],
    [
      'character',
      new Set([
        'head', 'face', 'hair', 'bang', 'bangs', 'ahoge', 'braid', 'ponytail', 'twintail', 'fringe',
        'cheek', 'blush', 'brow', 'eyebrow', 'eyebrows', 'eye', 'eyes', 'pupil', 'iris', 'lash',
        'eyelash', 'eyelashes', 'eyelid', 'tear', 'nose', 'mouth', 'lip', 'lips', 'tongue', 'tooth',
        'teeth', 'jaw', 'chin', 'ear', 'ears', 'neck', 'horn', 'horns', 'halo', 'expression',
        'smile', 'wink',
        'arm', 'arms', 'forearm', 'upperarm', 'elbow', 'wrist', 'hand', 'hands', 'palm', 'finger',
        'fingers', 'thumb', 'nail', 'fist',
        'leg', 'legs', 'thigh', 'thighs', 'knee', 'calf', 'shin', 'ankle', 'foot', 'feet', 'toe', 'toes',
        'body', 'torso', 'chest', 'breast', 'breasts', 'bust', 'boob', 'boobs', 'oppai', 'cleavage',
        'waist', 'belly', 'stomach', 'navel', 'abdomen', 'hip', 'hips', 'pelvis', 'butt', 'spine',
        'rib', 'shoulder', 'shoulders', 'clavicle', 'collarbone', 'trunk', 'skin', 'flesh',
        'tou', 'toufa', 'fa', 'liuhai', 'lian', 'yan', 'yanjing', 'yanzhu', 'biyan', 'zhayan',
        'mei', 'meimao', 'jiemao', 'yanpi', 'zui', 'zuiba', 'bizi', 'er', 'erduo', 'tuer', 'maoer',
        'bozi', 'saihong', 'shou', 'shoubi', 'gebo', 'bi', 'shouzhang', 'shouzhi', 'shouwan',
        'tui', 'datui', 'xiaotui', 'xigai', 'jiao', 'jiaohuai',
        'shenti', 'qugan', 'xiong', 'xiongbu', 'yao', 'duzi', 'fubu', 'beibu', 'tun', 'pigu',
        'jianbang', 'suogu', 'shangshen', 'xiashen', 'pifu',
        'kami', 'maegami', 'kao', 'mayu', 'kuchi', 'mimi', 'kubi', 'ude', 'yubi', 'ashi',
        'karada', 'mune', 'koshi', 'kata',
      ]),
      /头|頭|脸|顔|发|髪|刘海|眼|目|眉|睫|瞳|嘴|唇|鼻|耳|颈|脖|表情|兔耳|猫耳|手臂|手掌|手指|手腕|手肘|胳膊|大腿|小腿|腿|脚|足|膝|踝|身体|躯干|胸|腰|腹|臀|肩|锁骨|上身|下身|皮肤/,
    ],
    [
      'scene',
      new Set([
        'fx', 'vfx', 'eff', 'effect', 'effects', 'spark', 'sparks', 'sparkle', 'smoke', 'fog',
        'mist', 'steam', 'cloud', 'dust', 'fire', 'flame', 'ember', 'explosion', 'burst', 'water',
        'splash', 'wave', 'bubble', 'rain', 'snow', 'ice', 'frost', 'thunder', 'lightning', 'electric',
        'wind', 'trail', 'slash', 'petal', 'sakura', 'flower', 'leaf', 'leaves', 'tree', 'plant',
        'aura', 'beam', 'laser', 'flare', 'flash', 'glare', 'bloom', 'glow', 'vignette',
        'bg', 'background', 'fg', 'foreground', 'scene', 'stage', 'room', 'wall', 'floor', 'ground',
        'ceiling', 'sky', 'moon', 'sun', 'star', 'stars', 'window', 'curtain', 'frame', 'border',
        'watermark', 'logo', 'shadow', 'shade', 'light', 'ray', 'highlight', 'overlay', 'clipping',
        'mask', 'ui',
        'prop', 'chair', 'seat', 'sofa', 'bed', 'pillow', 'cushion', 'table', 'desk', 'cup',
        'bottle', 'wine', 'cake', 'book', 'card', 'mahjong', 'umbrella', 'parasol', 'phone',
        'guitar', 'doll', 'plush', 'bouquet', 'pigeon', 'dove', 'balloon', 'cat', 'dog', 'pet',
        'guang', 'guangju', 'guangyun', 'guangshu', 'shanguang', 'texiao', 'beijing', 'qianjing',
        'changjing', 'mubu', 'chuanglian', 'diban', 'tiankong', 'hua', 'huaban', 'xingxing',
        'yanwu', 'huoyan', 'shuihua', 'xuehua', 'yinying', 'yingzi', 'zhezhao',
        'chuang', 'chuangdan', 'beizi', 'zhentou', 'zhuo', 'zhuozi', 'zhuomian', 'yizi', 'shafa',
        'gezi', 'qiqiu', 'daoju', 'majiang', 'yusan', 'shanzi', 'wanou',
        'haikei', 'hikari', 'kage',
      ]),
      /特效|背景|前景|场景|光柱|光效|烟雾|火焰|水花|雪花|花瓣|阴影|遮罩|床|枕|桌|椅|沙发|幕布|窗帘|地板|天空|花|道具|杯子|书本|雨伞|玩偶|鸽子|气球/,
    ],
  ];

  function tokenizeName(raw) {
    const cleaned = String(raw || '')
      .trim()
      .replace(/^c\d{2,4}(?:_\d{2})?[_\-.]+/i, '');
    return cleaned
      .replace(/([a-z])([A-Z])/g, '$1 $2')
      .replace(/([a-zA-Z])(\d)/g, '$1 $2')
      .replace(/(\d)([a-zA-Z])/g, '$1 $2')
      .replace(/([\u4e00-\u9fff])([a-zA-Z0-9])/g, '$1 $2')
      .replace(/([a-zA-Z0-9])([\u4e00-\u9fff])/g, '$1 $2')
      .split(/[_\-.\s/\\:()[\]]+/)
      .filter(Boolean);
  }

  function expandTokens(rawTokens) {
    const out = [];
    for (const raw of rawTokens) {
      const tok = raw.toLowerCase();
      out.push(tok);
      const stripped = tok.replace(DIR_PREFIX_RE, '');
      if (stripped && stripped !== tok) out.push(stripped);
      // 处理末尾带方向单字母的拼音，如 faF / faB / touL
      if (/^[a-z]{2,}[fblr]$/.test(raw.replace(/[^a-zA-Z]/g, '')) && /[A-Z]$/.test(raw)) {
        out.push(raw.slice(0, -1).toLowerCase());
      }
    }
    return out;
  }

  function classifyText(text) {
    const str = String(text || '').trim();
    if (!str) return 'other';
    const tokens = expandTokens(tokenizeName(str));
    for (const [groupId, tokenSet, cjkRe] of GROUP_SPECS) {
      for (const tok of tokens) {
        if (tokenSet.has(tok)) return groupId;
      }
      if (cjkRe.test(str)) return groupId;
    }
    return 'other';
  }

  function localizeRows(rows, cache = null) {
    // 1) 保留准确原名，按 4 大核心类别做简洁归类（自身名称 -> 附件/骨骼/父级 Part）
    const enriched = rows.map((row, orderIndex) => {
      const cached = cache?.get(row.id);
      if (cached) {
        return {
          ...row,
          hints: cached.hints,
          groupId: cached.groupId,
          groupLabel: cached.groupLabel,
          displayName: cached.displayName,
          _cached: true,
        };
      }
      const hints = Array.isArray(row.hints) ? row.hints.filter(Boolean) : [];
      let groupId = classifyText(row.name);
      if (groupId === 'other') {
        for (const hint of hints) {
          const g = classifyText(hint);
          if (g !== 'other') { groupId = g; break; }
        }
      }
      return {
        ...row,
        hints,
        groupId,
        groupLabel: '',
        displayName: String(row.name || row.id),
        orderIndex,
        _cached: false,
      };
    });
    if (enriched.every(r => r._cached)) return enriched;

    // 2) 热区与原生不可见辅助层收进折叠组
    for (const row of enriched) {
      if (row._cached) continue;
      if (row.hitArea || (row.groupId === 'other' && row.visible === false && !(row.hidden > 0))) {
        row.groupId = 'helper';
      }
      row.groupLabel = BASE_GROUP_MAP.get(row.groupId)?.label || '其它部件';
      if (cache) {
        cache.set(row.id, {
          hints: row.hints,
          groupId: row.groupId,
          groupLabel: row.groupLabel,
          displayName: row.displayName,
        });
      }
    }
    return enriched;
  }

  // ---------- 部件显隐状态：只记录手动隐藏，独立于动画当前的透明度 ----------
  K.createPartsState = (o) => {
    let context = [], history = [], known = '';
    const targets = () => (o.getTargets() || []).filter(t => t?.hidden && t.parts);
    const snapshot = list => [...new Set(list.map(t => t.hidden))].map(set => ({ set, names: [...set] }));
    const signature = value => JSON.stringify(value.map(item => item.names.slice().sort()));
    const sync = () => {
      const list = targets(), next = list.flatMap(t => [t.key || t.hidden, t.hidden, t.active !== false]), current = signature(snapshot(list));
      if (next.length !== context.length || next.some((key, i) => key !== context[i])) {
        context = next; history = []; o.onContextChange?.();
      } else if (known !== current) history = []; // External state changes invalidate older undo entries.
      known = current;
      return list;
    };
    const rowsFor = list => {
      const rows = new Map();
      for (const target of list) {
        if (target.active === false) continue;
        for (const part of target.parts) {
          const id = String(part.id);
          const row = rows.get(id) || {
            id,
            name: part.name || id,
            hidden: 0,
            total: 0,
            hints: part.hints,
            visible: part.visible,
            hitArea: part.hitArea,
          };
          row.total++; if (target.hidden.has(id)) row.hidden++;
          if (part.visible === true) row.visible = true;
          rows.set(id, row);
        }
      }
      return [...rows.values()];
    };
    const changed = (before, list) => {
      const after = snapshot(list);
      if (signature(before) === signature(after)) return false;
      history.push(before); if (history.length > 20) history.shift();
      known = signature(after); o.onChange?.(); return true;
    };
    const apply = (list, mutate) => {
      const before = snapshot(list), previous = new Map(before.map(item => [item.set, new Set(item.names)]));
      mutate(list);
      for (const target of list) for (const part of target.parts) {
        const id = String(part.id), hidden = target.hidden.has(id);
        if (previous.get(target.hidden).has(id) !== hidden) target.setVisible?.(id, !hidden);
      }
      return changed(before, list);
    };
    return {
      rows() { return rowsFor(sync()); },
      canUndo() { sync(); return history.length > 0; },
      hiddenCount() { return snapshot(sync()).reduce((n, item) => n + item.names.length, 0); },
      setVisible(ids, visible) {
        const list = sync(), wanted = new Set(ids);
        return apply(list, () => { for (const target of list) if (target.active !== false) for (const part of target.parts) {
          const id = String(part.id); if (wanted.has(id)) { if (visible) target.hidden.delete(id); else target.hidden.add(id); }
        } });
      },
      invert(ids) {
        const list = sync(), wanted = new Set(ids), changes = new Map();
        // Composite layers can share a hidden Set: reverse each slot once.
        for (const target of list) if (target.active !== false) for (const part of target.parts) if (wanted.has(String(part.id))) {
          if (!changes.has(target.hidden)) changes.set(target.hidden, new Set());
          changes.get(target.hidden).add(String(part.id));
        }
        return apply(list, () => { for (const [set, names] of changes) for (const id of names) {
          if (set.has(id)) set.delete(id); else set.add(id);
        } });
      },
      restoreAll() { const list = sync(); return apply(list, () => { for (const target of list) target.hidden.clear(); }); },
      undo() {
        const list = sync(), saved = history.pop(); if (!saved) return false;
        const previous = new Map(snapshot(list).map(item => [item.set, new Set(item.names)]));
        for (const item of saved) { item.set.clear(); for (const id of item.names) item.set.add(id); }
        for (const target of list) for (const part of target.parts) {
          const id = String(part.id), hidden = target.hidden.has(id);
          if (previous.get(target.hidden).has(id) !== hidden) target.setVisible?.(id, !hidden);
        }
        known = signature(snapshot(list)); o.onChange?.(); return true;
      },
    };
  };

  // Large Live2D exports can have hundreds of ungrouped ArtMesh entries. Keep
  // filtering, undo and picking on the complete model. Only mount nearby rows.
  function meshWindow(list, parts, renderRow, scroll) {
    const step = matchMedia('(pointer:coarse)').matches ? 40 : 36;
    const batch = 16, block = step * batch;
    const before = document.createElement('div'), after = document.createElement('div');
    before.setAttribute('aria-hidden', 'true');
    after.setAttribute('aria-hidden', 'true');
    list.classList.add('parts-windowed');
    list.style.setProperty('--mesh-row-height', step + 'px');
    list.setAttribute('role', 'list');
    list.replaceChildren(before, after);
    const rows = new Map();
    let start = -1, end = -1;
    function draw(top, height) {
      const lo = Math.max(0, Math.floor(top / block) - 1) * batch;
      const hi = Math.min(parts.length, (Math.ceil((top + height) / block) + 1) * batch);
      if (lo === start && hi === end) return;
      start = lo;
      end = hi;
      before.style.height = (lo * step) + 'px';
      after.style.height = ((parts.length - hi) * step) + 'px';
      // Retain overlapping nodes so focus, touches and pointer hover survive.
      for (const [i, row] of rows) if (i < lo || i >= hi) {
        row.remove();
        rows.delete(i);
      }
      let next = after;
      for (let i = hi - 1; i >= lo; --i) {
        let row = rows.get(i);
        if (!row) {
          row = renderRow(parts[i]);
          row.setAttribute('role', 'listitem');
          row.setAttribute('aria-posinset', String(i + 1));
          row.setAttribute('aria-setsize', String(parts.length));
          list.insertBefore(row, next);
          rows.set(i, row);
        }
        next = row;
      }
    }
    const update = () => {
      const height = list.clientHeight;
      if (height) draw(list.scrollTop, height);
    };
    const height = list.clientHeight || 720;
    const top = Math.min(scroll, Math.max(0, parts.length * step - height));
    draw(top, height);
    list.scrollTop = top;
    list.addEventListener('scroll', update, { passive: true });
    const observer = new ResizeObserver(update);
    observer.observe(list);
    return {
      reveal(id) {
        const index = parts.findIndex(part => part.id === id);
        if (index < 0) return false;
        const h = list.clientHeight || 720;
        const y = Math.max(0, Math.min(index * step - (h - step) / 2, parts.length * step - h));
        draw(y, h);
        list.scrollTop = y;
        return true;
      },
      dispose() {
        observer.disconnect();
        list.removeEventListener('scroll', update);
        list.classList.remove('parts-windowed');
        list.style.removeProperty('--mesh-row-height');
        list.removeAttribute('role');
      }
    };
  }

  // One panel implementation for classic Spine, interactive Spine and Live2D.
  K.mountPartsPanel = (o) => {
    const list = o.listEl, page = list.closest('.rp-page'), controls = document.createElement('div');
    controls.className = 'parts-controls'; page?.classList.add('parts-panel'); list.classList.add('parts-list');
    const searchRow = o.filterEl.closest('.row'); searchRow.classList.add('parts-search-row');
    o.filterEl.placeholder = '搜索部件'; o.filterEl.setAttribute('aria-label', '搜索部件名称');
    const searchIcon = document.createElement('span'); searchIcon.className = 'parts-search-icon'; searchIcon.innerHTML = K.uiIcon('search', 15); searchIcon.setAttribute('aria-hidden', 'true'); searchRow.prepend(searchIcon);
    const pickControl = page?.querySelector('#partEditControls') || page?.querySelector('#exitPartEdit');
    if (pickControl) {
      pickControl.classList.add('parts-pick-control'); searchRow.append(pickControl);
      if (pickControl.id === 'partEditControls') {
        const exit = pickControl.querySelector('#exitPartEdit');
        if (exit) { exit.title = exit.textContent; exit.textContent = '结束点选'; }
      }
    }
    const filters = document.createElement('div'); filters.className = 'parts-filters'; filters.setAttribute('role', 'group'); filters.setAttribute('aria-label', '部件显示筛选');
    const makeButton = (text, title) => { const button = document.createElement('button'); button.type = 'button'; button.textContent = text; button.title = title || text; return button; };
    const allFilter = makeButton('全部', '查看全部部件'), hiddenFilter = makeButton('已隐藏', '只查看手动隐藏的部件');
    const undoButton = makeButton('撤销', '撤销上一次部件显隐操作'); undoButton.className = 'parts-undo'; undoButton.setAttribute('aria-label', '撤销部件操作');
    filters.append(allFilter, hiddenFilter);
    const searchToggle = makeButton('', '搜索部件名称或分组');
    searchToggle.className = 'parts-search-toggle';
    searchToggle.setAttribute('aria-label', '搜索部件');
    searchToggle.setAttribute('aria-expanded', 'false');
    const compactLabels = K.inWorkspace && document.body.classList.contains('pack-viewer-body');
    if (compactLabels) searchToggle.textContent = '搜索';
    else searchToggle.innerHTML = K.uiIcon('search', 15);
    const setSearchOpen = (open, focus = false) => {
      const next = !!open;
      searchRow.hidden = !next;
      searchToggle.setAttribute('aria-expanded', String(next));
      searchToggle.setAttribute('aria-pressed', String(next || !!o.filterEl.value.trim()));
      if (next && focus) setTimeout(() => o.filterEl.focus(), 0);
    };
    searchToggle.onclick = () => {
      if (!searchRow.hidden && o.filterEl.value.trim()) {
        o.filterEl.focus();
        return;
      }
      setSearchOpen(searchRow.hidden, true);
    };
    o.filterEl.addEventListener('input', () => {
      searchToggle.setAttribute('aria-pressed', String(!searchRow.hidden || !!o.filterEl.value.trim()));
    });
    o.filterEl.addEventListener('keydown', (e) => {
      if (e.key === 'Escape' && !o.filterEl.value.trim()) {
        setSearchOpen(false);
        searchToggle.focus();
      }
    });
    const moreButton = makeButton('更多', '部件批量操作'); moreButton.className = 'parts-more'; moreButton.setAttribute('aria-label', '更多部件操作'); moreButton.setAttribute('aria-haspopup', 'menu'); moreButton.setAttribute('aria-expanded', 'false'); moreButton.innerHTML = '<span>更多</span>' + K.uiIcon('chevronDown', 13);
    if (compactLabels) moreButton.textContent = '更多';
    else if (K.inWorkspace) moreButton.innerHTML = K.uiIcon('more', 16);
    const toolbar = document.createElement('div'); toolbar.className = 'parts-toolbar';
    toolbar.append(searchToggle, undoButton);
    if (!o.inlineActions) toolbar.append(moreButton);
    const actions = o.allEl.parentNode; actions.classList.add('parts-actions');
    const restoreButton = makeButton('恢复全部', '恢复当前资源的所有手动隐藏部件，不受搜索和筛选限制');
    restoreButton.setAttribute('aria-label', '恢复所有部件'); actions.append(restoreButton);
    if (K.inWorkspace) {
      page.insertBefore(controls, list);
      controls.append(filters);
      if (pickControl) controls.append(pickControl);
      controls.append(toolbar, searchRow, actions);
      setSearchOpen(!!o.filterEl.value.trim());
    } else {
      toolbar.prepend(filters);
      page.insertBefore(controls, list);
      controls.append(searchRow, toolbar, actions);
    }
    const pickButton = page.querySelector('#exitPartEdit');
    if (K.inWorkspace && pickButton) {
      const status = document.createElement('p');
      status.className = 'parts-status';
      status.textContent = '点选画面中的部件，确认后隐藏。';
      (pickControl || filters).after(status);
      const updateStatus = () => { status.hidden = pickButton.getAttribute('aria-pressed') !== 'true'; };
      new MutationObserver(updateStatus).observe(pickButton, { attributes: true, attributeFilter: ['aria-pressed'] });
      updateStatus();
    }
    const foldedGroups = new Set();
    const classCache = new Map();
    let meshList = null;
    // Parse the two constant SVGs once, including on very large mesh lists.
    const eyeTemplates = ['eye', 'eyeOff'].map(icon => {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'eye';
      button.innerHTML = K.uiIcon(icon, 16);
      return button;
    });
    let foldInitialized = false;
    let onlyHidden = false, focused = null, confirmation = null;
    function clearSelection() {
      focused = null;
      confirmation?.remove();
      confirmation = null;
      const row = list.querySelector('.parts-focused');
      row?.classList.remove('parts-focused');
      row?.querySelector('.sn')?.setAttribute('aria-pressed', 'false');
      o.onHover?.(null);
    }
    function trackPointer(stage, enabled, hit) {
      let frame = 0, x, y;
      function leave() {
        cancelAnimationFrame(frame); frame = 0;
        if (!focused) o.onHover?.(null);
      }
      stage.addEventListener('pointermove', event => {
        if (event.pointerType === 'touch' || event.buttons || focused || !enabled()) return;
        if (event.target !== stage && !event.target.closest('canvas,svg')) { leave(); return; }
        x = event.clientX; y = event.clientY;
        if (!frame) frame = requestAnimationFrame(() => {
          frame = 0;
          if (!focused && enabled()) o.onHover?.(hit(x, y) ?? null);
        });
      }, true);
      stage.addEventListener('pointerleave', leave);
    }
    function focus(id) {
      id = String(id);
      const rows = localizeRows(state.rows(), classCache);
      const target = rows.find(row => row.id === id);
      if (!target) { clearSelection(); return false; }
      const previous = list.querySelector('.parts-focused');
      previous?.classList.remove('parts-focused');
      previous?.querySelector('.sn')?.setAttribute('aria-pressed', 'false');
      focused = id;
      const row = [...list.children].find(node => node.dataset.partId === id);
      if (!row) {
        if (meshList?.reveal(id)) o.onHover?.(id);
        else {
          foldedGroups.delete(target.groupId);
          onlyHidden = false;
          o.filterEl.value = '';
          refresh();
          meshList?.reveal(id);
        }
      } else {
        row.classList.add('parts-focused');
        row.querySelector('.sn')?.setAttribute('aria-pressed', 'true');
        o.onHover?.(id);
      }
      requestAnimationFrame(revealRow);
      return true;
    }
    function pick(id, x, y) {
      clearSelection();
      if (id == null || !focus(String(id))) return;
      const sn = list.querySelector('.parts-focused .sn');
      const display = sn?.textContent || id;
      const rawTitle = sn?.title || display;
      const box = document.createElement('div');
      box.className = 'part-confirmation';
      box.setAttribute('role', 'group');
      box.setAttribute('aria-label', '已选中部件');
      const label = document.createElement('strong');
      label.textContent = display;
      label.title = rawTitle;
      const hide = makeButton('隐藏', '隐藏此部件'), cancel = makeButton('取消');
      hide.onclick = () => {
        state.rows(); // A resource or layer switch invalidates the pending selection.
        if (box !== confirmation || focused === null) return;
        const selected = focused;
        clearSelection(); state.setVisible([selected], false); refresh();
      };
      cancel.onclick = clearSelection;
      box.append(label, hide, cancel);
      document.body.append(box);
      confirmation = box;
      const bounds = document.querySelector('#stage')?.getBoundingClientRect();
      const rail = document.querySelector('#toolStrip')?.getBoundingClientRect();
      const right = Math.min(innerWidth, bounds?.right ?? innerWidth, rail?.width && rail.left > x ? rail.left : innerWidth);
      const dock = document.getElementById('workspace-tools')?.getBoundingClientRect();
      const below = dock?.width && y < dock.top && x >= dock.left ? dock.top : innerHeight;
      const bottom = Math.min(below, bounds?.bottom ?? innerHeight);
      const place = (point, size, limit) => Math.max(4, point + 10 + size <= limit ? point + 10 : point - size - 10);
      box.style.left = place(x, box.offsetWidth, right) + 'px';
      box.style.top = place(y, box.offsetHeight, bottom) + 'px';
    }
    document.addEventListener('keydown', event => {
      if (event.key === 'Escape' && confirmation) { event.preventDefault(); event.stopImmediatePropagation(); clearSelection(); }
    }, true);
    window.addEventListener('resize', () => { if (confirmation) clearSelection(); });
    const panel = page?.closest('#floatPanel');
    const visibility = new MutationObserver(() => {
      if ((focused || confirmation) && !list.getClientRects().length) clearSelection();
    });
    for (const node of [panel, page]) if (node) visibility.observe(node, { attributes: true, attributeFilter: ['class','hidden'] });
    const state = K.createPartsState({ getTargets: o.getTargets, onChange: o.onChange,
      onContextChange() { onlyHidden = false; o.filterEl.value = ''; foldedGroups.clear(); classCache.clear(); foldInitialized = false; clearSelection(); },
    });
    const matching = rows => {
      const query = o.filterEl.value.trim().toLocaleLowerCase();
      return rows.filter(row => {
        if (onlyHidden && !row.hidden) return false;
        if (!query) return true;
        const hintText = row.hints ? row.hints.join(' ') : '';
        return (row.displayName + ' ' + row.groupLabel + ' ' + row.name + ' ' + row.id + ' ' + hintText).toLocaleLowerCase().includes(query);
      });
    };
    const revealRow = () => {
      const row = [...list.children].find(el => el.dataset.partId === focused);
      if (!row || !list.clientHeight) return;
      const rect = row.getBoundingClientRect(), box = list.getBoundingClientRect();
      if (rect.top < box.top) list.scrollTop -= box.top - rect.top;
      else if (rect.bottom > box.bottom) list.scrollTop += rect.bottom - box.bottom;
    };
    function orderedGroups(items) {
      const map = new Map();
      for (const item of items) {
        if (!map.has(item.groupId)) map.set(item.groupId, { id: item.groupId, label: item.groupLabel, items: [] });
        map.get(item.groupId).items.push(item);
      }
      const baseRank = new Map(BASE_GROUPS.map((g, idx) => [g.id, idx]));
      return [...map.values()].sort((a, b) => {
        const ra = baseRank.has(a.id) ? baseRank.get(a.id) : BASE_GROUPS.length;
        const rb = baseRank.has(b.id) ? baseRank.get(b.id) : BASE_GROUPS.length;
        if (ra !== rb) return ra - rb;
        return b.items.length - a.items.length || a.label.localeCompare(b.label, 'zh-CN');
      });
    }
    function refresh() {
      o.onHover?.(focused);
      const scroll = list.scrollTop;
      meshList?.dispose();
      meshList = null;
      const rows = localizeRows(state.rows(), classCache);
      const allGroups = orderedGroups(rows);
      if (!foldInitialized && rows.length) {
        foldInitialized = true;
        if (rows.length > 10) {
          for (const g of allGroups) foldedGroups.add(g.id);
        } else {
          foldedGroups.add('helper');
        }
      }
      const shown = matching(rows), filtered = onlyHidden || !!o.filterEl.value.trim();
      allFilter.textContent = '全部 ' + rows.length; hiddenFilter.textContent = '已隐藏 ' + rows.filter(row => row.hidden).length;
      allFilter.setAttribute('aria-pressed', String(!onlyHidden)); hiddenFilter.setAttribute('aria-pressed', String(onlyHidden));
      undoButton.disabled = !state.canUndo(); restoreButton.disabled = !state.hiddenCount();
      const ids = shown.map(row => row.id);
      for (const [button, label] of [[o.allEl, filtered ? '显示结果' : '全部显示'], [o.noneEl, filtered ? '隐藏结果' : '全部隐藏'], [o.invEl, filtered ? '反转结果' : '反转显示']]) {
        button.type = 'button'; button.textContent = label; button.disabled = !ids.length;
        button.title = (filtered ? '仅作用于当前筛选的 ' : '作用于列表中的全部 ') + ids.length + ' 个部件';
      }
      const fragment = document.createDocumentFragment();
      function renderPart(part, grouped = false) {
        const row = document.createElement('div');
        row.className = (o.rowClass || 'slot-row') + (grouped ? ' parts-grouped-row' : '') + (part.hidden ? ' off' : '') + (part.id === focused ? ' parts-focused' : '');
        row.dataset.partId = part.id;
        const eye = eyeTemplates[part.hidden ? 1 : 0].cloneNode(true);
        eye.setAttribute('aria-pressed', String(!part.hidden));
        eye.setAttribute('aria-label', (part.hidden ? '显示部件 ' : '隐藏部件 ') + part.displayName);
        eye.title = part.hidden ? '显示此部件' : '隐藏此部件';
        eye.onclick = event => { event.stopPropagation(); state.setVisible([part.id], !!part.hidden); refresh(); };
        const name = document.createElement('button'); name.type = 'button'; name.className = 'sn parts-part-name';
        name.textContent = part.displayName;
        name.title = part.groupLabel + ' · ' + part.name;
        name.setAttribute('aria-pressed', String(part.id === focused));
        name.onclick = () => {
          if (focused === part.id) clearSelection();
          else focus(part.id);
        };
        row.onpointerenter = () => { if (!focused) o.onHover?.(part.id); };
        row.onpointerleave = () => { if (!focused) o.onHover?.(null); };
        row.append(eye, name);
        return row;
      }
      if (!shown.length) {
        const empty = document.createElement('div'); empty.className = 'parts-empty';
        empty.textContent = onlyHidden ? '当前没有手动隐藏的部件' : rows.length ? '没有匹配的部件' : '当前资源没有可编辑的部件';
        fragment.append(empty);
      } else {
        const useGroups = !filtered && shouldGroupParts(shown);
        const activeGroups = useGroups ? orderedGroups(shown) : [];
        if (!useGroups || activeGroups.length <= 1) {
          // 无法精准归类时直接平铺显示（可见层在前，隐藏/辅助层在后），避免无意义的「其它部件」大包
          const orderedFlat = [...shown].sort((a, b) => {
            const ah = a.groupId === 'helper' ? 1 : 0;
            const bh = b.groupId === 'helper' ? 1 : 0;
            return ah - bh;
          });
          if (compactLabels && o.rowClass === 'viewer-part-row' && orderedFlat.length > 160 && window.ResizeObserver) {
            meshList = meshWindow(list, orderedFlat, renderPart, scroll);
          } else {
            for (const part of orderedFlat) fragment.append(renderPart(part, false));
          }
        } else {
          for (const group of activeGroups) {
            const expanded = !foldedGroups.has(group.id);
            const hiddenInGroup = group.items.filter(item => item.hidden).length;
            const allGroupHidden = hiddenInGroup === group.items.length;

            const wrap = document.createElement('div');
            wrap.className = 'parts-group-row' + (allGroupHidden ? ' all-hidden' : '');

            const toggle = document.createElement('button');
            toggle.type = 'button';
            toggle.className = 'parts-group';
            toggle.setAttribute('aria-expanded', String(expanded));
            toggle.title = expanded ? '收起 ' + group.label : '展开 ' + group.label;

            const titleEl = document.createElement('span');
            titleEl.className = 'parts-group-title';
            titleEl.textContent = group.label;
            const countEl = document.createElement('span');
            countEl.className = 'parts-group-count';
            countEl.textContent = String(group.items.length);
            toggle.append(titleEl, countEl);
            if (hiddenInGroup > 0) {
              const hiddenBadge = document.createElement('span');
              hiddenBadge.className = 'parts-group-hidden';
              hiddenBadge.textContent = '隐 ' + hiddenInGroup;
              toggle.append(hiddenBadge);
            }
            toggle.onclick = () => {
              if (expanded) foldedGroups.add(group.id);
              else foldedGroups.delete(group.id);
              refresh();
            };

            const groupEye = document.createElement('button');
            groupEye.type = 'button';
            groupEye.className = 'eye parts-group-eye';
            groupEye.innerHTML = K.uiIcon(allGroupHidden ? 'eyeOff' : 'eye', 16);
            groupEye.setAttribute('aria-pressed', String(!allGroupHidden));
            groupEye.setAttribute('aria-label', (allGroupHidden ? '显示整组 ' : '隐藏整组 ') + group.label);
            groupEye.title = allGroupHidden ? '一键显示整组 ' + group.label : '一键隐藏整组 ' + group.label;
            groupEye.onclick = event => {
              event.stopPropagation();
              const groupIds = group.items.map(item => item.id);
              state.setVisible(groupIds, allGroupHidden);
              refresh();
            };

            wrap.append(toggle, groupEye);
            fragment.append(wrap);
            if (expanded) {
              for (const part of group.items) fragment.append(renderPart(part, true));
            }
          }
        }
      }
      if (!meshList) {
        list.replaceChildren(fragment);
        list.scrollTop = scroll;
      }
      if (focused && !rows.some(row => row.id === focused)) clearSelection();
    }
    const run = fn => { fn(); refresh(); };
    allFilter.onclick = () => run(() => { onlyHidden = false; });
    hiddenFilter.onclick = () => run(() => { onlyHidden = true; });
    undoButton.onclick = () => run(() => state.undo());
    restoreButton.onclick = () => run(() => state.restoreAll());
    o.allEl.onclick = () => run(() => state.setVisible(matching(localizeRows(state.rows(), classCache)).map(row => row.id), true));
    o.noneEl.onclick = () => run(() => state.setVisible(matching(localizeRows(state.rows(), classCache)).map(row => row.id), false));
    o.invEl.onclick = () => run(() => state.invert(matching(localizeRows(state.rows(), classCache)).map(row => row.id)));
    moreButton.onclick = event => {
      event.stopPropagation();
      if (moreButton.getAttribute('aria-expanded') === 'true') { K.hideMenu(); return; }
      const rows = localizeRows(state.rows(), classCache);
      const shown = matching(rows), filtered = onlyHidden || !!o.filterEl.value.trim(), ids = shown.map(row => row.id);
      const canFoldGroups = !filtered && shouldGroupParts(rows);
      const allGroupIds = canFoldGroups ? orderedGroups(rows).map(g => g.id) : [];
      const allFolded = allGroupIds.length > 0 && allGroupIds.every(id => foldedGroups.has(id));
      const rect = moreButton.getBoundingClientRect();
      K.showMenu([
        ...(allGroupIds.length > 1 ? [
          { label: allFolded ? '展开全部分组' : '折叠全部分组', fn: () => run(() => {
            if (allFolded) foldedGroups.clear();
            else for (const id of allGroupIds) foldedGroups.add(id);
          }) },
          { sep: true },
        ] : []),
        { label: filtered ? '隐藏筛选结果' : '全部隐藏', disabled: !ids.length, fn: () => run(() => state.setVisible(ids, false)) },
        { label: filtered ? '反转筛选结果' : '反转显示', disabled: !ids.length, fn: () => run(() => state.invert(ids)) },
        { label: filtered ? '显示筛选结果' : '全部显示', disabled: !ids.length, fn: () => run(() => state.setVisible(ids, true)) },
        { sep: true },
        { label: '恢复全部默认显示', disabled: !state.hiddenCount(), fn: () => run(() => state.restoreAll()) },
      ], rect.left, rect.bottom + 6, { owner: moreButton });
    };
    o.filterEl.addEventListener('input', refresh);
    return { refresh, focus, pick, clearSelection, trackPointer, undo: () => run(() => state.undo()), restoreAll: () => run(() => state.restoreAll()) };
  };

  function spineBoneHints(slot) {
    const hints = [];
    if (slot.attachment?.name && slot.attachment.name !== slot.data.name) hints.push(slot.attachment.name);
    if (slot.data.attachmentName && slot.data.attachmentName !== slot.data.name) hints.push(slot.data.attachmentName);
    let bone = slot.bone;
    for (let depth = 0; bone && depth < 4; depth++) {
      const bname = bone.data?.name;
      if (bname && bname !== 'root') hints.push(bname);
      bone = bone.parent;
    }
    return hints;
  }

  // Classic Spine adapters retain their existing layer and persistence rules.
  K.buildPartsPanel = (o) => K.mountPartsPanel({ ...o,
    getTargets: () => {
      const active = o.getTargets() || [], all = o.getAllTargets?.() || active;
      return all.map(target => ({ key: target.skeleton, hidden: target.hiddenSlots, active: active.includes(target),
        parts: target.skeleton.slots.map(slot => ({
          id: String(slot.data.name),
          name: String(slot.data.name),
          hints: spineBoneHints(slot),
          visible: Boolean(slot.attachment && slot.bone?.active && slot.color.a > 0.001),
        })),
        setVisible(id, visible) { if (visible) K.showSlot(target.skeleton, id); else K.hideSlot(target.skeleton, id); },
      }));
    },
  });

  K._localizePartsRows = localizeRows;
  K._shouldGroupParts = shouldGroupParts;
  K._partGroups = BASE_GROUPS;
})();
