/* Standard ArtHub tools shared by interactive Spine and Live2D viewers. */
(() => {
  'use strict';
  const K = window.SpineKit, $ = id => document.getElementById(id);
  const poseTools = document.body.dataset.poseTools !== 'disabled';
  const siteRoot = new URL('../', document.currentScript.src).pathname;
  K.siteRoot = () => siteRoot;
  // Earlier web builds saved Azur Lane's relative asset base as a history URL.
  // Keep each record and repair only that viewer link so cross-game jumps work.
  for (const key of ['gav:hist', 'gav:favs']) try {
    const items = JSON.parse(localStorage.getItem(key) || '[]'); if (!Array.isArray(items)) continue; let changed = false;
    for (const item of items) if (item?.src === 'azurlane-interaction' && /^\.\.\/viewer\/index\.html\?/.test(item.u || '')) {
      const url = new URL(item.u, location.href); item.u = siteRoot + 'azurlane-interaction/viewer/index.html' + url.search + url.hash; changed = true;
    }
    if (changed) localStorage.setItem(key, JSON.stringify(items));
  } catch (_) { /* A disabled local store must not prevent the viewer opening. */ }
  const standardSearch = K.searchStaticCatalog, searchIndexes = new Map();
  K.searchStaticCatalog = async query => {
    const q = String(query || '').trim().toLocaleLowerCase(); if (q.length < 2) return [];
    const extra = [
      { key: 'azurlane', group: 'Live2D 互动', index: 'azurlane-interaction/characters.json', page: 'azurlane-interaction/viewer/index.html?id=' },
    ];
    const results = await Promise.allSettled(extra.map(async game => {
      if (!searchIndexes.has(game.key)) {
        const pending = K.fetchJSON(siteRoot + game.index).then(data => data.characters || []);
        searchIndexes.set(game.key, pending); pending.catch(() => searchIndexes.delete(game.key));
      }
      return (await searchIndexes.get(game.key)).filter(row => row.available !== false && [row.id, row.name, row.displayName, row.originalName, row.sourceBundle, row.characterName, row.skinName, row.title, row.group].filter(Boolean).join(' ').toLocaleLowerCase().includes(q)).slice(0, 15)
        .map(row => ({ group: game.group, title: row.displayName || row.name || row.id, sub: game.key === 'crosscore' ? (row.category || 'Spine') : (row.skinName || String(row.id)), url: siteRoot + game.page + encodeURIComponent(row.id) }));
    }));
    return [...results.flatMap(result => result.status === 'fulfilled' ? result.value : []), ...await standardSearch(query).catch(() => [])];
  };
  const fields = ['x', 'y', 'rotation', 'scaleX', 'scaleY'];
  const poseOf = bone => {
    const src = bone.pose || bone.appliedPose || bone;
    return Object.fromEntries(fields.map(key => [key, src[key]]));
  };
  const applyBonePose = (bone, values) => {
    if (bone.pose) Object.assign(bone.pose, values);
    else Object.assign(bone, values);
  };
  const boneWorld = bone => bone.appliedPose || bone;
  const slotPose = slot => slot.appliedPose || slot.pose || slot;
  const readSlotState = slot => {
    const p = slotPose(slot);
    return {
      attachment: p.attachment ?? slot.attachment ?? null,
      color: p.color ? { ...p.color } : { r: 1, g: 1, b: 1, a: 1 },
      darkColor: p.darkColor ? { ...p.darkColor } : null,
      deform: Array.isArray(p.deform) ? p.deform.slice() : [],
      sequenceIndex: p.sequenceIndex ?? -1,
    };
  };
  const writeSlotState = (slot, state) => {
    const targets = slot.pose ? [slot.pose, ...(slot.appliedPose && slot.appliedPose !== slot.pose ? [slot.appliedPose] : [])] : [slot];
    for (const t of targets) {
      if (typeof t.setAttachment === 'function') t.setAttachment(state.attachment);
      else t.attachment = state.attachment;
      if (t.color && state.color) Object.assign(t.color, state.color);
      if (t.darkColor && state.darkColor) Object.assign(t.darkColor, state.darkColor);
      if ('deform' in t) t.deform = state.deform.slice();
      if ('sequenceIndex' in t) t.sequenceIndex = state.sequenceIndex;
    }
  };
  const hideSlotAlpha = slot => {
    if (slot.pose?.color) slot.pose.color.a = 0;
    if (slot.appliedPose?.color) slot.appliedPose.color.a = 0;
    else if (slot.color) slot.color.a = 0;
  };
  const getDrawOrder = skeleton => {
    if (K.spineDrawOrder) return K.spineDrawOrder(skeleton);
    const d = skeleton?.drawOrder;
    return Array.isArray(d) ? d : ((d?.appliedPose || d?.pose)?.drawOrder || skeleton?.slots || []);
  };
  const setDrawOrder = (skeleton, order) => {
    if (Array.isArray(skeleton.drawOrder)) {
      skeleton.drawOrder = order.slice();
    } else if (skeleton.drawOrder) {
      if (skeleton.drawOrder.pose) skeleton.drawOrder.pose.drawOrder = order.slice();
      if (skeleton.drawOrder.appliedPose) skeleton.drawOrder.appliedPose.drawOrder = order.slice();
    }
  };
  const worldUpdate = (skeleton, ns) => skeleton.updateWorldTransform(ns.Physics?.pose ?? ns.Physics?.update);
  const path = (ctx, points, close = true) => {
    if (!points.length) return;
    ctx.beginPath(); ctx.moveTo(points[0][0], points[0][1]);
    for (const point of points.slice(1)) ctx.lineTo(point[0], point[1]);
    if (close) ctx.closePath(); ctx.stroke();
  };
  const boundaries = new WeakMap();
  function boundaryEdges(indices) {
    if (boundaries.has(indices)) return boundaries.get(indices);
    const edges = new Map();
    for (let i = 0; i < indices.length; i += 3) for (let j = 0; j < 3; j++) {
      const a = indices[i+j], b = indices[i+(j+1)%3];
      const key = Math.min(a,b) + ':' + Math.max(a,b);
      if (edges.has(key)) edges.delete(key); else edges.set(key, [a,b]);
    }
    const result = [...edges.values()];
    boundaries.set(indices, result);
    return result;
  }
  // Each runtime owns its native objects. Overrides are restored before its
  // next animation update so visibility and bone edits never accumulate.
  window.createInteractionSpineEditor = ({ layers, ns, project, unproject }) => {
    const hidden = new Set(), poses = new Map(), savedAlpha = new Map(), savedPose = new Map();
    const parts = [], bones = [];
    layers.forEach((layer, index) => {
      for (const slot of layer.skeleton.slots) {
        const hints = [];
        if (slot.attachment?.name && slot.attachment.name !== slot.data.name) hints.push(slot.attachment.name);
        if (slot.data.attachmentName && slot.data.attachmentName !== slot.data.name) hints.push(slot.data.attachmentName);
        let b = slot.bone;
        for (let d = 0; b && d < 4; d++) {
          if (b.data?.name && b.data.name !== 'root') hints.push(b.data.name);
          b = b.parent;
        }
        const entry = {
          id: `${index}:${slot.data.name}`,
          name: slot.data.name,
          layer,
          slot,
          hints,
          get visible() { return Boolean(slot.attachment && slot.bone?.active && slot.color.a > 0.001); },
          getBounds() {
            try {
              const g = geometry(entry);
              if (!g?.points?.length) return null;
              let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
              for (const [px, py] of g.points) {
                if (!Number.isFinite(px) || !Number.isFinite(py)) continue;
                if (px < minX) minX = px; if (px > maxX) maxX = px;
                if (py < minY) minY = py; if (py > maxY) maxY = py;
              }
              return maxX > minX && maxY > minY ? { minX, minY, maxX, maxY, yUp: false } : null;
            } catch { return null; }
          },
        };
        parts.push(entry);
      }
      for (const bone of layer.skeleton.bones) bones.push({ id: `${index}:${bone.data.name}`, name: bone.data.name, layer, bone });
    });
    function geometry(part) {
      const attachment = part.slot.attachment;
      if (!attachment || part.slot.bone.active === false || part.slot.color.a <= .001) return null;
      let vertices, triangles;
      if (attachment instanceof ns.RegionAttachment) {
        vertices = new Float32Array(8);
        K.computeRegionVertices(attachment, part.slot, vertices, 0, 2);
        triangles = [0, 1, 2, 2, 3, 0];
      } else if (attachment instanceof ns.MeshAttachment) {
        vertices = new Float32Array(attachment.worldVerticesLength);
        K.computeMeshVertices(attachment, part.slot, vertices.length, vertices, 0, 2);
        triangles = attachment.triangles;
      } else if (attachment.worldVerticesLength) {
        vertices = new Float32Array(attachment.worldVerticesLength);
        K.computeMeshVertices(attachment, part.slot, vertices.length, vertices, 0, 2);
      } else return null;
      const points = [];
      for (let i = 0; i < vertices.length; i += 2) { const p = project(vertices[i], vertices[i + 1]); points.push([p.x, p.y]); }
      const mesh = attachment instanceof ns.MeshAttachment;
      return { points, triangles, uvs: attachment.uvs, image: (attachment.region?.texture || attachment.region?.page?.texture)?.getImage?.(), mesh, hull: mesh && attachment.hullLength ? points.slice(0, attachment.hullLength / 2) : points,
        kind: ns.PathAttachment && attachment instanceof ns.PathAttachment ? 'paths' : ns.ClippingAttachment && attachment instanceof ns.ClippingAttachment ? 'clipping' : 'regions' };
    }
    return {
      type: 'spine', hidden, poses, parts: () => parts, bones: () => bones, geometry,
      drawOrder: part => parts.length * layers.indexOf(part.layer) + getDrawOrder(part.layer.skeleton).indexOf(part.slot),
      before() {
        for (const [slot, alpha] of savedAlpha) {
          if (slot.pose?.color) slot.pose.color.a = alpha;
          if (slot.appliedPose?.color) slot.appliedPose.color.a = alpha;
          else if (slot.color) slot.color.a = alpha;
        }
        for (const [bone, pose] of savedPose) applyBonePose(bone, pose);
        savedAlpha.clear(); savedPose.clear();
      },
      after() {
        for (const part of parts) if (hidden.has(part.id)) { savedAlpha.set(part.slot, part.slot.color.a); hideSlotAlpha(part.slot); }
        const dirty = new Set();
        for (const item of bones) if (poses.has(item.id)) {
          savedPose.set(item.bone, poseOf(item.bone)); applyBonePose(item.bone, poses.get(item.id)); dirty.add(item.layer.skeleton);
        }
        for (const skeleton of dirty) worldUpdate(skeleton, ns);
      },
      pose: id => { const item = bones.find(item => item.id === id); return item ? poseOf(item.bone) : null; },
      setPose(id, values) { const item = bones.find(item => item.id === id); if (item) poses.set(id, { ...poseOf(item.bone), ...values }); },
      moveBone(id, x, y) {
        const item = bones.find(item => item.id === id); if (!item) return;
        const p = unproject(x, y), parent = item.bone.parent;
        if (parent) {
          const pw = boneWorld(parent);
          const dx = p.x - pw.worldX, dy = p.y - pw.worldY, det = pw.a * pw.d - pw.b * pw.c;
          if (Math.abs(det) > 1e-8) this.setPose(id, { x: (dx * pw.d - dy * pw.b) / det, y: (dy * pw.a - dx * pw.c) / det });
        } else this.setPose(id, { x: (p.x - item.layer.skeleton.x) / item.layer.skeleton.scaleX, y: (p.y - item.layer.skeleton.y) / item.layer.skeleton.scaleY });
      },
      bonePoint: item => { const bw = boneWorld(item.bone); return project(bw.worldX, bw.worldY); },
      boneEnd: item => { const bw = boneWorld(item.bone); return project(bw.worldX + bw.a * item.bone.data.length, bw.worldY + bw.c * item.bone.data.length); },
      capturePose: () => Object.fromEntries(bones.map(item => [item.id, poseOf(item.bone)])),
      applyPose(value) { poses.clear(); for (const item of bones) if (value[item.id]) poses.set(item.id, value[item.id]); },
      resetPose() { this.before(); poses.clear(); },
    };
  };

  window.createInteractionLive2DEditor = ({ live, core, hitAreas = [] }) => {
    const hidden = new Set(), poses = new Map(), saved = new Map(), drawables = core.drawables;
    const interactionMeshes = new Set(hitAreas.map(area => area.id));
    const coreParts = core.parts;
    const partHints = index => {
      const hints = [];
      let p = drawables.parentPartIndices?.[index] ?? -1;
      for (let d = 0; p >= 0 && d < 5 && coreParts?.ids; d++) {
        const pid = coreParts.ids[p];
        if (pid && pid !== 'Part') hints.push(pid);
        p = coreParts.parentPartIndices?.[p] ?? -1;
      }
      return hints;
    };
    const parts = drawables.ids.map((name, index) => ({
      id: name,
      name,
      index,
      hints: partHints(index),
      hitArea: interactionMeshes.has(name) || drawables.textureIndices[index] < 0,
      get visible() { return !interactionMeshes.has(name) && drawables.textureIndices[index] >= 0 && drawables.opacities[index] > 0.001; },
      getBounds() {
        try {
          if (drawables.textureIndices[index] < 0 || drawables.opacities[index] <= 0.001) return null;
          const vertices = live.internalModel.getDrawableVertices(index);
          if (!vertices || vertices.length < 4) return null;
          let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
          for (let i = 0; i < vertices.length; i += 2) {
            const pt = live.internalModel.localTransform.apply({ x: vertices[i], y: vertices[i + 1] });
            if (pt.x < minX) minX = pt.x; if (pt.x > maxX) maxX = pt.x;
            if (pt.y < minY) minY = pt.y; if (pt.y > maxY) maxY = pt.y;
          }
          return maxX > minX && maxY > minY ? { minX, minY, maxX, maxY, yUp: false } : null;
        } catch { return null; }
      },
    }));
    const parameters = core.parameters.ids.map((name, index) => ({ id: name, name, index }));
    let dirty = false;
    return {
      type: 'live2d', hidden, poses, parts: () => parts, bones: () => [], parameters: () => parameters,
      pickable: part => !interactionMeshes.has(part.id) && drawables.textureIndices[part.index] >= 0,
      before() { for (const [index, alpha] of saved) drawables.opacities[index] = alpha; saved.clear(); },
      applyParameters() { for (const [id, value] of poses) { const i = core.parameters.ids.indexOf(id); if (i >= 0) core.parameters.values[i] = value; } },
      after() {
        if (dirty) { this.applyParameters(); live.internalModel.coreModel.update(); dirty = false; }
        for (const part of parts) if (hidden.has(part.id)) { saved.set(part.index, drawables.opacities[part.index]); drawables.opacities[part.index] = 0; }
      },
      geometry(part) {
        if (drawables.opacities[part.index] <= .001) return null;
        const vertices = live.internalModel.getDrawableVertices(part.id), points = [];
        for (let i = 0; i < vertices.length; i += 2) {
          const p = new PIXI.Point(vertices[i], vertices[i + 1]); live.internalModel.localTransform.apply(p, p); live.worldTransform.apply(p, p); points.push([p.x, p.y]);
        }
        return { points, triangles: drawables.indices[part.index], mesh: true };
      },
      parameter(item) { const p = core.parameters, i = item.index; return { value: poses.get(item.id) ?? p.values[i], min: p.minimumValues[i], max: p.maximumValues[i], default: p.defaultValues[i] }; },
      setParameter(id, value) { poses.set(id, value); dirty = true; },
      capturePose: () => Object.fromEntries(parameters.map(item => [item.id, core.parameters.values[item.index]])),
      applyPose(value) { poses.clear(); for (const item of parameters) if (Number.isFinite(value[item.id])) poses.set(item.id, value[item.id]); dirty = true; },
      resetPose() { for (const item of parameters) if (poses.has(item.id)) core.parameters.values[item.index] = core.parameters.defaultValues[item.index]; poses.clear(); dirty = true; },
    };
  };

  K.spineArtworkAperture = (layers, ns, aperture) => {
    if (!aperture) return null;
    if (!aperture.slot) return aperture.fallback ?? null;
    for (const { skeleton } of layers) {
      const slot = skeleton.findSlot(aperture.slot);
      const att = slot?.attachment;
      if (!att || slot.color.a < .2 || !slot.bone.active) continue;
      if (aperture.corners) {
        if (!(att instanceof ns.MeshAttachment)) continue;
        const vertices = new Float32Array(att.worldVerticesLength);
        K.computeMeshVertices(att, slot, vertices.length, vertices, 0, 2);
        const [tl, bl, br, tr] = aperture.corners.map(i => ({ x: vertices[2 * i], y: vertices[2 * i + 1] }));
        const minX = Math.max(tl.x, bl.x), maxX = Math.min(tr.x, br.x);
        const minY = Math.max(bl.y, br.y), maxY = Math.min(tl.y, tr.y);
        if (!(maxX - minX > 10 && maxY - minY > 10)) continue;
        const inset = Math.min(maxX - minX, maxY - minY) * (aperture.inset ?? .012);
        return { minX: minX + inset, minY: minY + inset, maxX: maxX - inset, maxY: maxY - inset };
      }
      let vertices;
      if (att instanceof ns.MeshAttachment) {
        vertices = new Float32Array(att.worldVerticesLength);
        K.computeMeshVertices(att, slot, vertices.length, vertices, 0, 2);
      } else if (att instanceof ns.RegionAttachment) {
        vertices = new Float32Array(8);
        K.computeRegionVertices(att, slot, vertices, 0, 2);
      } else continue;
      let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
      for (let i = 0; i < vertices.length; i += 2) {
        if (vertices[i] < minX) minX = vertices[i];
        if (vertices[i] > maxX) maxX = vertices[i];
        if (vertices[i + 1] < minY) minY = vertices[i + 1];
        if (vertices[i + 1] > maxY) maxY = vertices[i + 1];
      }
      if (!(maxX - minX > 10 && maxY - minY > 10)) continue;
      const inset = Math.min(maxX - minX, maxY - minY) * (aperture.inset ?? .004);
      return { minX: minX + inset, minY: minY + inset, maxX: maxX - inset, maxY: maxY - inset };
    }
    return aperture.fallback ?? null;
  };

  K.drawSpineArtwork = (layers, aperture, draw) => {
    const names = [];
    if (aperture?.hideMatte && aperture.slot) names.push(aperture.slot);
    if (aperture?.hideSlots?.length) names.push(...aperture.hideSlots);
    if (!names.length) return draw();
    const hidden = [];
    for (const { skeleton } of layers) {
      for (const name of names) {
        const slot = skeleton.findSlot(name);
        if (slot) {
          hidden.push([slot, slot.color.a]);
          slot.color.a = 0;
        }
      }
    }
    if (!hidden.length) return draw();
    try { return draw(); }
    finally { for (const [slot, alpha] of hidden) slot.color.a = alpha; }
  };

  // Reuse the current GL textures, but animate independent skeleton/state
  // objects. Export cannot trigger the portrait controller's events or phases.
  window.createInteractionSpineCapture = ({ layers, ns, canvas, renderer, gl, editor, animation, restore, drawScene, fixedFrame, artworkAperture, fromSetupPose = false, setupRotation = layer => layer.spec?.rotation, visible = () => true, extraBounds = () => [], measureLayer = layer => K.measureBounds(layer.skeleton, ns, false) }) => {
    const width = canvas.width, height = canvas.height, camera = renderer.camera;
    const saved = { up: camera.up && { ...camera.up }, width: camera.viewportWidth, height: camera.viewportHeight, zoom: camera.zoom, x: camera.position.x, y: camera.position.y, z: camera.position.z };
    const copies = layers.map((layer, index) => {
      const original = layer.skeleton, skeleton = new ns.Skeleton(original.data);
      const track = fromSetupPose && layer.spec?.freeze ? null : original.data.findAnimation(animation.name);
      const initialFromTrack = fromSetupPose && !!track;
      if (original.skin) skeleton.setSkin(original.skin);
      Object.assign(skeleton, { x: original.x, y: original.y, scaleX: original.scaleX, scaleY: original.scaleY });
      Object.assign(skeleton.color, original.color);
      if (initialFromTrack) {
        // The outgoing shot may leave a cover on a slot the chosen track never keys.
        skeleton.setToSetupPose();
        const root = skeleton.bones[0];
        if (root.pose) root.pose.rotation += setupRotation(layer) || 0;
        else root.rotation += setupRotation(layer) || 0;
      } else {
        original.bones.forEach((bone, i) => applyBonePose(skeleton.bones[i], poseOf(bone)));
        original.slots.forEach((slot, i) => writeSlotState(skeleton.slots[i], readSlotState(slot)));
        setDrawOrder(skeleton, getDrawOrder(original).map(slot => skeleton.slots[slot.data.index]));
      }
      const state = new ns.AnimationState(new ns.AnimationStateData(original.data));
      state.timeScale = Number.isFinite(layer.state.timeScale) ? layer.state.timeScale : 1;
      for (const entry of layer.state.tracks.filter(Boolean)) {
        if (!original.data.findAnimation(entry.animation.name)) continue;
        const copy = state.setAnimation(entry.trackIndex, entry.animation.name, entry.loop); copy.mixDuration = 0; copy.trackTime = entry.trackTime; copy.timeScale = Number.isFinite(entry.timeScale) ? entry.timeScale : 1;
      }
      if (track) { state.clearTracks(); state.setAnimation(0, track.name, !!animation.loop).mixDuration = 0; }
      const base = skeleton.bones.map(poseOf);
      const baseSlots = skeleton.slots.map(readSlotState);
      const baseOrder = getDrawOrder(skeleton).slice();
      return { ...layer, skeleton, state, index, base, baseSlots, baseOrder, initialFromTrack, lastTime: null, pma: layer.atlas?.pages?.[0]?.pma ?? true };
    });
    const pose = time => {
      for (const item of copies) {
        const sampleTime = time === null && item.initialFromTrack ? 0 : time;
        item.base.forEach((base, i) => applyBonePose(item.skeleton.bones[i], base));
        // Framing probes may seek forwards and then rewind. Restore slots as
        // well as bones: late attachments, opacity and draw order must not leak
        // into the first encoded frame or the frozen PNG pose.
        item.baseSlots.forEach((base, i) => writeSlotState(item.skeleton.slots[i], base));
        setDrawOrder(item.skeleton, item.baseOrder);
        if (sampleTime !== null && item.lastTime !== null && sampleTime < item.lastTime)
          for (const entry of item.state.tracks.filter(Boolean)) entry.resetRotationDirections?.();
        item.lastTime = sampleTime;
        if (sampleTime !== null) {
          const stateScale = Number.isFinite(item.state.timeScale) ? item.state.timeScale : 1;
          for (const entry of item.state.tracks.filter(Boolean)) {
            const scaled = sampleTime * (Number.isFinite(entry.timeScale) ? entry.timeScale : 1) * stateScale;
            entry.trackTime = scaled;
            entry.animationLast = entry.nextAnimationLast = scaled;
          }
          item.state.apply(item.skeleton);
        }
        for (const bone of item.skeleton.bones) { const edited = editor?.poses.get(`${item.index}:${bone.data.name}`); if (edited) applyBonePose(bone, edited); }
        for (const slot of item.skeleton.slots) if (editor?.hidden.has(`${item.index}:${slot.data.name}`)) hideSlotAlpha(slot);
        worldUpdate(item.skeleton, ns);
      }
    };
    // Lay out the selected action at time zero before measuring its picture.
    if (fromSetupPose) pose(null);
    const bounds = { minX: Infinity, minY: Infinity, maxX: -Infinity, maxY: -Infinity };
    const include = b => { if (b) for (const key of Object.keys(bounds)) bounds[key] = key.startsWith('min') ? Math.min(bounds[key], b[key]) : Math.max(bounds[key], b[key]); };
    copies.forEach((item, i) => {
      for (const slot of item.skeleton.slots) if (editor?.hidden.has(`${i}:${slot.data.name}`)) hideSlotAlpha(slot);
      worldUpdate(item.skeleton, ns);
      if (visible(layers[i], i)) include(measureLayer(item));
    });
    for (const b of extraBounds()) include(b);
    return {
      fixedFrame,
      pngSize(quality) { const frame = this.fixedFrame; return { ...K.exportDimensions(frame || bounds, quality, 'png', frame ? 0 : undefined), fullFrame: true }; },
      measure(time) {
        pose(time);
        const frame = { minX: Infinity, minY: Infinity, maxX: -Infinity, maxY: -Infinity };
        for (const b of [...copies.map((item, i) => visible(layers[i], i) ? measureLayer(item) : null), ...extraBounds()]) {
          if (b) for (const key of Object.keys(frame)) frame[key] = key.startsWith('min') ? Math.min(frame[key], b[key]) : Math.max(frame[key], b[key]);
        }
        return frame;
      },
      rewind() { pose(0); },
      draw(time, size, background) {
        if (size.fullFrame && !size.tile && size.tiled !== false) return K.renderTiledPNG(size, tile => this.draw(time, {
          ...size, width: tile.width, height: tile.height, tile: true,
          centerX: size.centerX + (tile.x + tile.width / 2 - size.width / 2) / size.scale,
          centerY: size.centerY + (size.height / 2 - tile.y - tile.height / 2) / size.scale,
        }, background));
        if (canvas.width !== size.width) canvas.width = size.width;
        if (canvas.height !== size.height) canvas.height = size.height;
        gl.viewport(0, 0, size.width, size.height);
        pose(time);
        const apertureFrame = K.spineArtworkAperture(copies, ns, artworkAperture);
        const shot = !size.customCrop && size.fullFrame && !size.tile && time !== null ? apertureFrame : null;
        camera.setViewport(size.width, size.height);
        camera.zoom = shot ? Math.min((shot.maxX - shot.minX) / size.width, (shot.maxY - shot.minY) / size.height)
          : size.fullFrame ? 1 / size.scale : saved.width * saved.zoom / size.width;
        const rotation = size.fullFrame ? this.fixedFrame?.rotation || 0 : 0;
        const cos = Math.cos(rotation), sin = Math.sin(rotation);
        if (camera.up && saved.up) camera.up.set(-sin, cos, saved.up.z);
        camera.position.set(shot ? (shot.minX + shot.maxX) / 2 : size.fullFrame ? size.centerX * cos - size.centerY * sin : saved.x,
          shot ? (shot.minY + shot.maxY) / 2 : size.fullFrame ? size.centerX * sin + size.centerY * cos : saved.y, saved.z); camera.update();
        const solidBackground = background && background !== 'checker';
        const color = K.parseColor(solidBackground ? background : '#000000', [0, 0, 0]);
        gl.clearColor(...color, solidBackground ? 1 : 0); gl.clear(gl.COLOR_BUFFER_BIT);
        K.drawSpineArtwork(copies, apertureFrame ? artworkAperture : null, () => {
          if (drawScene) drawScene(copies, size);
          else { renderer.begin(); for (const item of copies) renderer.drawSkeleton(item.skeleton, item.pma); renderer.end(); }
        });
        return canvas;
      },
      dispose() {
        canvas.width = width; canvas.height = height; gl.viewport(0, 0, width, height);
        if (camera.up && saved.up) camera.up.set(saved.up.x, saved.up.y, saved.up.z);
        camera.setViewport(saved.width, saved.height); camera.zoom = saved.zoom; camera.position.set(saved.x, saved.y, saved.z); camera.update(); restore();
      },
    };
  };

  // Install the same toolbar entries before kit.js builds its compact menu.
  const tools = [
    ['btnRetry', '重新加载当前资源'], ['btnRestoreParts', '恢复默认部件显示'], ['btnGlobalSearch', '全局搜索'],
    ['btnPartEdit', '部件编辑'], ...(poseTools ? [['btnBoneEdit', '骨骼编辑模式']] : []), ['btnDebug', '骨骼 / 网格 / 包围盒 调试视图'],
    ['btnPng', '导出 PNG 立绘'], ['btnGif', '导出动画'], ['btnBg', '画面'],
    ['btnVoiceSettings', '角色声音设置'], ['btnPresetImmersive', '沉浸模式 (I)'],
  ];
  const strip = $('toolStrip');
  const legacy = document.createElement('div'); legacy.hidden = true; document.body.append(legacy);
  for (const id of ['fit', 'reset']) if ($(id)) legacy.append($(id));
  for (const [id, title] of tools) {
    const button = document.createElement('button'); button.type = 'button'; button.id = id; button.title = title; button.setAttribute('aria-label', title); strip.append(button);
  }
  const tabs = document.querySelector('#floatPanel .rp-tabs');
  const extraTabs = [...tabs.children].filter(tab => tab.dataset.panelTab !== 'anim');
  for (const tab of extraTabs) tab.remove();
  for (const [name, label] of [['parts', '部件'], ...(poseTools ? [['pose', '姿势']] : [])]) {
    const tab = document.createElement('button'); tab.type = 'button'; tab.dataset.panelTab = name; tab.textContent = label; tab.setAttribute('aria-selected', 'false'); tabs.append(tab);
  }
  tabs.classList.add('viewer-editor-tabs');
  tabs.append(...extraTabs);
  $('floatPanel').insertAdjacentHTML('beforeend', `
    <div class="rp-page" data-panel-page="parts">
      <p id="partEditHint" class="muted">开启动画部件编辑后，点击画面可选择隐藏部件。</p>
      <button id="exitPartEdit" class="edit-btn" type="button">开启部件编辑</button>
      <div class="row"><input id="partFilter" class="text-input" type="search" placeholder="过滤部件名" aria-label="过滤部件名"></div>
      <div class="opt-row"><button id="partAll" type="button">全显</button><button id="partNone" type="button">全隐</button><button id="partInv" type="button">反选</button></div>
      <div id="slotList" class="viewer-part-list"></div>
    </div>
    <div class="rp-page" data-panel-page="pose">
      <p id="poseHint" class="muted"></p><button id="poseEditToggle" class="edit-btn" type="button">开启姿势编辑</button>
      <div class="opt-row"><input id="poseName" type="text" placeholder="姿势名称（可选）" aria-label="姿势名称"><button id="poseSave" type="button">保存姿势</button><button id="poseReset" type="button">恢复姿势</button><button id="poseLock" type="button" aria-pressed="false">锁定姿势</button></div>
      <input id="boneFilter" class="text-input" type="search" placeholder="过滤骨骼名 / 参数名" aria-label="过滤骨骼名或参数名">
      <select id="boneSelect" class="text-input" aria-label="选择骨骼或参数"></select>
      <div id="boneFields"></div><div id="poseList" class="anim-list"></div>
    </div>`);
  if (!poseTools) $('floatPanel').querySelector('[data-panel-page=pose]')?.remove();
  const editOverlay = document.createElement('canvas'); editOverlay.id = 'viewerEditOverlay'; editOverlay.setAttribute('aria-hidden', 'true'); $('stage').append(editOverlay);
  const exit = document.createElement('button'); exit.id = 'immersiveExit'; exit.type = 'button'; exit.textContent = '退出沉浸模式'; exit.hidden = true; document.body.append(exit);

  window.createInteractionViewerTools = (driver, ui) => {
    const cfg = driver.tools, storeKey = 'arthub:interaction-tools:' + location.pathname;
    let editor, identity, mode = '', lastRefresh = 0, selectedPart = null, dragBone = null, partPress = null, partTap = null, resumeEdit = false, poseLocked = false, popup = null, exporting = false;
    let background;
    const backgroundControl = K.createStageBackground({ stage: $('stage'),
      read: () => localStorage.getItem(storeKey + ':background'), write: value => localStorage.setItem(storeKey + ':background', value),
      onChange: value => { background = value; cfg.setBackground?.(value === 'checker' ? null : value); },
    });
    const debug = {}, paint = editOverlay.getContext('2d');
    const toast = (message, type = 'info') => K.toast(message, type);
    const report = error => { console.error(error); toast(error.message || String(error), 'err'); };
    const run = fn => { try { Promise.resolve(fn()).catch(report); } catch (error) { report(error); } };
    const requireEditor = () => { sync(); if (!editor || !driver.playback().ready) throw new Error('请先加载一个资源'); return editor; };
    const currentKey = () => cfg.identity();
    const poseKey = () => storeKey + ':poses:' + identity;
    const storedPoses = () => { try { return JSON.parse(localStorage.getItem(poseKey()) || '{}'); } catch (_) { return {}; } };
    function closePopup() {
      if (popup?._toolDismiss) { popup._toolDismiss(); return; }
      popup?.remove(); popup = null;
    }
    function showPopup(button, title, mount) {
      closePopup(); K.hideMenu();
      popup = document.createElement('div'); popup.className = 'stage-popup viewer-tools-popup'; popup.setAttribute('role', 'dialog'); popup.setAttribute('aria-label', title);
      document.body.append(popup); mount(popup);
      K.attachPopupChrome(popup, {button, title, close:closePopup});
      popup.addEventListener('click', event => event.stopPropagation());
    }
    document.addEventListener('pointerdown', event => { if (popup && !popup.hasAttribute('data-docked-tool') && !popup.contains(event.target) && !event.target.closest('.ctx-menu, .tool-strip')) closePopup(); });
    function openTab(name) {
      ui.showTab(name); cfg.openPanel(true); refresh();
    }
    function setMode(next) {
      if (next === 'pose' && !poseTools) return;
      if (next) requireEditor();
      if (poseTools && next === 'pose' && mode !== 'pose') { resumeEdit = driver.playback().playing; driver.setPlaying(false); cfg.stopAudio?.(); }
      if (poseTools && mode === 'pose' && next !== 'pose') { if (!poseLocked) { editor?.resetPose(); renderBoneFields(); } if (resumeEdit) { driver.setPlaying(true); resumeEdit = false; } }
      partsCtl.clearSelection();
      mode = next; dragBone = null; partPress = partTap = null; selectedPart = null;
      $('stage').dataset.clickMode = mode === 'parts' ? 'part-editing' : mode === 'pose' ? 'pose' : 'audio';
      const modeButtons = [['btnPartEdit', 'parts']];
      if (poseTools) modeButtons.push(['btnBoneEdit', 'pose']);
      for (const [id, value] of modeButtons) { const button = $(id); if (!button) continue; button.classList.toggle('on', mode === value); button.setAttribute('aria-pressed', String(mode === value)); }
      const picking = mode === 'parts';
      if (K.inWorkspace && document.body.classList.contains('pack-viewer-body')) {
        $('exitPartEdit').textContent = picking ? '结束' : '点选';
        $('exitPartEdit').setAttribute('aria-label', picking ? '结束点选' : '点选部件');
      } else {
        $('exitPartEdit').textContent = picking ? '结束点选' : '画面点选';
      }
      $('exitPartEdit').title = mode === 'parts' ? '结束部件点选，恢复拖动画面和点击互动' : '在画面中点选需要隐藏的部件';
      $('exitPartEdit').setAttribute('aria-pressed', String(mode === 'parts'));
      $('partEditHint').textContent = mode === 'parts' ? '部件编辑已开启：点击画面选择部件，确认后隐藏。' : '部件列表可切换显示；开启编辑后可在画面点选。';
      if (poseTools) $('poseEditToggle').textContent = mode === 'pose' ? '结束姿势编辑' : '开启姿势编辑';
      if (next === 'parts') {
        if (K.inWorkspace && K.workspacePhone?.matches) {
          ui.showTab('parts');
        }
        cfg.openPanel(true);
        K.toast('已开启画面点选，点击画面选择部件。', 'info', 2200);
      } else if (next === 'pose') {
        if ($('floatPanel').dataset.tab === 'pose') cfg.openPanel(true);
        else openTab('pose');
      }
    }
    function renderParts() {
      partsCtl.refresh();
    }
    const partsCtl = K.mountPartsPanel({ listEl: $('slotList'), filterEl: $('partFilter'), allEl: $('partAll'), noneEl: $('partNone'), invEl: $('partInv'), rowClass: 'viewer-part-row',
      getTargets: () => editor ? [{ key: editor, hidden: editor.hidden, parts: editor.parts() }] : [],
      onHover: id => { selectedPart = id == null ? null : editor?.parts().find(part => part.id === id) || null; },
      onRefresh: () => { $('btnRestoreParts').dataset.hiddenCount = String(editor?.hidden.size || 0); },
    });
    function renderBones() {
      const list = $('boneSelect'), query = $('boneFilter').value.toLocaleLowerCase(), old = list.value;
      const items = editor?.type === 'live2d' ? editor.parameters() : editor?.bones() || [];
      list.replaceChildren(...items.filter(item => !query || item.name.toLocaleLowerCase().includes(query)).map(item => new Option(item.name, item.id)));
      if ([...list.options].some(option => option.value === old)) list.value = old;
      renderBoneFields();
    }
    function renderBoneFields() {
      const box = $('boneFields'), id = $('boneSelect').value; box.replaceChildren(); if (!editor || !id) return;
      const live2d = editor.type === 'live2d', item = live2d && editor.parameters().find(item => item.id === id);
      const values = live2d ? { value: editor.parameter(item).value } : editor.pose(id);
      if (!values) return;
      for (const [key, label] of live2d ? [['value', '参数值']] : [['x', 'X'], ['y', 'Y'], ['rotation', '旋转'], ['scaleX', '缩放 X'], ['scaleY', '缩放 Y']]) {
        const row = document.createElement('label'); row.className = 'viewer-bone-field'; row.textContent = label;
        const input = document.createElement('input'); input.type = 'number'; input.step = key.startsWith('scale') || live2d ? '.01' : '.1'; input.value = Number(values[key].toFixed(3)); input.setAttribute('aria-label', label);
        if (live2d) { const bounds = editor.parameter(item); input.min = bounds.min; input.max = bounds.max; }
        input.oninput = () => run(() => { const value = input.valueAsNumber; if (!Number.isFinite(value)) return; if (mode !== 'pose') setMode('pose'); if (live2d) editor.setParameter(id, Math.max(Number(input.min), Math.min(Number(input.max), value))); else editor.setPose(id, { [key]: value }); });
        row.append(input); box.append(row);
      }
    }
    function renderPoses() {
      $('poseList').replaceChildren();
      for (const [name, value] of Object.entries(storedPoses())) {
        const row = document.createElement('div'); row.className = 'viewer-pose-row';
        const button = document.createElement('button'); button.type = 'button'; button.className = 'anim-row'; button.textContent = name; button.onclick = () => { setMode('pose'); editor.applyPose(value); renderBoneFields(); };
        const remove = document.createElement('button'); remove.type = 'button'; remove.className = 'edit-btn'; remove.textContent = '×'; remove.setAttribute('aria-label', '删除姿势 ' + name); remove.onclick = () => { const poses = storedPoses(); delete poses[name]; localStorage.setItem(poseKey(), JSON.stringify(poses)); renderPoses(); };
        row.append(button, remove); $('poseList').append(row);
      }
    }
    function refresh() {
      if (poseTools) {
        const type = editor?.type;
        $('poseHint').textContent = type === 'live2d' ? 'Live2D 使用参数变形，没有 Spine 骨骼。可在这里编辑参数并保存姿势。' : '开启编辑后可拖动画面中的骨骼，或输入位置、旋转和缩放。';
      }
      renderParts();
      if (poseTools) { renderBones(); renderPoses(); }
    }
    function sync() {
      const key = currentKey(); if (identity === key && editor === cfg.editor()) return;
      setMode(''); if (poseTools) { poseLocked = false; $('poseLock').setAttribute('aria-pressed', 'false'); $('poseLock').classList.remove('on'); } identity = key; editor = cfg.editor(); selectedPart = null; refresh();
    }
    K.crop.configure({
      allKeys: () => cfg.allKeys?.() || [],
      key: () => {
        const state=driver.playback();
        if (!cfg.editor()) return null;
        const params=new URLSearchParams(location.search);
        const resource=params.get('id') || params.get('model') || currentKey();
        return cfg.cropKey?.({resource,variant:params.get('v') || '',name:cfg.name(),animation:state.name})
          || [resource,params.get('v') || '',cfg.name(),state.name];
      },
      async capture() {
        const state=driver.playback(); requireEditor();
        cfg.setExporting(true);
        let capture;
        try {
          capture=await cfg.capture(state,'video','medium');
          const ref=capture.cropPreviewSize?.() || capture.pngSize('medium');
          const factor=Math.min(1,960/Math.max(ref.width,ref.height));
          const size={...ref,width:Math.max(1,Math.round(ref.width*factor)),height:Math.max(1,Math.round(ref.height*factor)),scale:ref.scale*factor,fullFrame:true,tiled:false,customCrop:true};
          const halfW=size.width/(2*size.scale),halfH=size.height/(2*size.scale);
          const bounds={rotation:capture.cropRotation ?? 0,minX:size.centerX-halfW,maxX:size.centerX+halfW,minY:size.centerY-halfH,maxY:size.centerY+halfH};
          return {frame(elapsed) {
            const time=state.duration>0 ? ((state.time || 0)+elapsed)%state.duration : 0;
            return {canvas:capture.draw(time,size,null),bounds,down:capture.pixelYUp===false};
          },dispose(){try{capture.dispose();}finally{cfg.setExporting(false);}}};
        } catch(error){try{capture?.dispose();}finally{cfg.setExporting(false);}throw error;}
      }
    });
    function dimensions(quality) { const session = cfg.capture(driver.playback(), 'png', quality); try { return K.illustrationExportSize(session, quality); } finally { session.dispose(); } }
    const exportDuration = (state, format) => format === 'video' ? cfg.videoDuration?.(state) ?? state.duration : state.duration;
    const animationBackground = (color, alpha) => alpha && color === 'checker' ? null : color;
    function animationCanvasLimit() {
      const gl = driver.canvas().getContext('webgl2') || driver.canvas().getContext('webgl');
      return K.videoCanvasLimit(gl);
    }
    function drawAnimationFrame(session, context, size, color, time, exact = false) {
      const source = session.draw(time, size, null);
      if (exact) {
        const gl = source.getContext('webgl2') || source.getContext('webgl');
        if (source.width !== size.width || source.height !== size.height ||
            (gl && (gl.isContextLost() || gl.drawingBufferWidth !== size.width || gl.drawingBufferHeight !== size.height))) {
          throw new Error('设备无法分配当前画幅，请降低尺寸');
        }
      }
      K.paintExportBackground(context, size.width, size.height, color);
      context.drawImage(source, 0, 0, size.width, size.height);
    }
    async function openVideoTrial(signal) {
      if (exporting) throw new Error('请等待当前导出结束。');
      const state = driver.playback(), selected = currentKey(), active = requireEditor();
      const duration = exportDuration(state, 'video');
      if (!Number.isFinite(duration) || duration <= 0) throw new Error('请先选择一个可以播放的动作。');
      const color = background, original = K.framing.original, cameraLevel = cfg.cameraLevel?.(), cameraAngle = cfg.cameraAngle?.();
      const valid = () => currentKey() === selected && cfg.editor() === active && driver.playback().name === state.name &&
        original === K.framing.original && cameraLevel === cfg.cameraLevel?.() && cameraAngle === cfg.cameraAngle?.() && color === background;
      let session, sessionFps, trialBackground;
      const check = () => {
        if (signal.aborted) throw new DOMException('已取消试导', 'AbortError');
        if (!valid()) throw new Error('当前动作或画幅已变更，请重新试导。');
      };
      const dispose = () => {
        try { session?.dispose(); }
        finally {
          exporting = false;
          delete document.body.dataset.viewerExporting;
          cfg.setExporting(false);
          ui.update(true);
        }
      };
      exporting = true;
      document.body.dataset.viewerExporting = 'true';
      try {
        cfg.setExporting(true);
        await cfg.beforeExport?.(signal);
        check();
        const limit = animationCanvasLimit();
        return {
          duration, valid, dispose, limit,
          async getSize(candidate, onProgress) {
            check();
            trialBackground = animationBackground(color, candidate.videoCodec === 'png');
            if (!session || sessionFps !== candidate.videoFps) {
              session?.dispose();
              session = null;
              session = await cfg.capture(state, 'video', candidate);
              sessionFps = candidate.videoFps;
              check();
            }
            const size = await K.animationExportSize({ session, duration, quality: candidate, kind: 'video', signal, onProgress });
            return { ...size, duration, deviceEdge:limit };
          },
          rewind: () => session.rewind(),
          draw(context, size, time) { check(); drawAnimationFrame(session, context, size, trialBackground, time, true); },
        };
      } catch (error) { dispose(); throw error; }
    }
    async function exportFile(quality, transparent, format = 'png', copy = false, skippedCodecs = []) {
      requireEditor(); if (exporting) return; closePopup();
      const state = driver.playback(), name = (cfg.name() + (format === 'png' ? '' : '_' + state.name)).replace(/[\\/:*?"<>|]+/g, '_');
      const exportBackground = background, duration = exportDuration(state, format);
      const lossless = format === 'video' && quality?.videoCodec === 'png';
      const job = K.exportProgress(format === 'png' ? 'png' : 'animation'); let session, output;
      exporting = true; document.body.dataset.viewerExporting = 'true'; cfg.setExporting(true); cfg.stopAudio?.();
      try {
        let fileHandle = quality?.videoFileHandle || null;
        if (lossless && !fileHandle && typeof window.showSaveFilePicker === 'function') {
          try {
            fileHandle = await window.showSaveFilePicker({ suggestedName: name + '.mov',
              types: [{ description: 'PNG 无损 MOV', accept: { 'video/quicktime': ['.mov'] } }] });
          } catch (error) {
            if (error.name !== 'SecurityError' && error.name !== 'NotAllowedError') throw error;
          }
        }
        job.check();
        await cfg.beforeExport?.(job.signal); job.check();
        session = await cfg.capture(state, format, quality);
        let size = format === 'png' ? K.illustrationExportSize(session, quality) : await K.animationExportSize({ session, duration, quality, kind: format,
          signal: job.signal, onProgress: value => job.update(.2 * value, '正在识别立绘范围…') });
        if (format !== 'png') K.requireVideoCanvasSize(size,animationCanvasLimit());
        output = format === 'png' ? null : document.createElement('canvas'); if (output) { output.width = size.width; output.height = size.height; }
        const ctx = output?.getContext('2d', { willReadFrequently: format === 'gif' });
        if (output && !ctx) throw new Error('设备无法分配导出画布');
        const color = animationBackground(exportBackground, format === 'gif' || lossless);
        const draw = time => drawAnimationFrame(session, ctx, size, color, time, !!quality?.videoAdvanced);
        let blob, rate, movie, extension = format;
        if (format === 'png') {
          const result = await K.encodePNGFrame({ size, request: quality, sourceDensity: session.pngPixelsPerUnit, background: transparent ? null : exportBackground, signal: job.signal, copy,
            onProgress: (value, frame) => job.update(value, `分块编码 PNG · ${frame.width}×${frame.height}${frame.adapted ? ' · 适配尺寸' : ''} · ${Math.round(value * 100)}%`),
            drawTile: (tile, frame) => session.draw(null, K.pngTileSize(frame, tile, session.pixelYUp !== false), null),
          });
          blob = result.blob; size = result.size;
          session.dispose(); session = null; cfg.setExporting(false);
          if (copy) await K.copyPNGBlob(blob, size);
        } else if (format === 'video') {
          const videoPlan = K.exportTimeline(duration, quality, 'video');
          const onProgress = value => job.update(.2 + .8 * value, `已编码 ${Math.round(value * videoPlan.frames)} / ${videoPlan.frames} 帧 · 成片 ${duration.toFixed(1)} 秒 · ${size.width}×${size.height}`);
          if (lossless) {
            const { encodePngMovie } = await import('./png-movie.mjs?v=20261226-audit1');
            job.check();
            const writable = fileHandle ? await fileHandle.createWritable() : null;
            movie = await encodePngMovie({ canvas: output, plan: videoPlan, draw, signal: job.signal, onProgress, writable });
            ({ blob, extension } = movie);
          } else ({ blob, extension, rate } = await K.encodeCanvasVideo({ canvas: output, duration, quality, skippedCodecs, draw, rewind: () => session.rewind(), signal: job.signal, onProgress }));
        } else {
          const codec = await import('./vendor/gifenc.esm.js'), gif = codec.GIFEncoder(), plan = K.exportTimeline(state.duration, quality, 'gif');
          for (let i = 0; i < plan.frames; i++) {
            job.check(); draw(plan.timeAt(i)); const rgba = ctx.getImageData(0, 0, size.width, size.height).data;
            const palette = codec.quantize(rgba, 255, { format: 'rgb565' }), indices = codec.applyPalette(rgba, palette, 'rgb565');
            for (let p = 0; p < indices.length; p++) indices[p] = rgba[p * 4 + 3] < 128 ? 0 : indices[p] + 1;
            gif.writeFrame(indices, size.width, size.height, { palette: [[0, 0, 0], ...palette], delay: plan.delayAt(i), transparent: true, transparentIndex: 0 });
            await job.update(.2 + .8 * (i + 1) / plan.frames, `导出 ${i + 1} / ${plan.frames} 帧 · ${size.width}×${size.height}`);
          }
          gif.finish(); blob = new Blob([gif.bytes()], { type: 'image/gif' });
        }
        job?.check();
        if (movie && !blob) {
          showPopup($('btnGif'), '导出完成', pop => {
            const result = document.createElement('p');
            result.className = 'export-result';
            result.textContent = `已保存 PNG 无损 MOV · ${size.width}×${size.height} · ${Number(movie.fps.toFixed(2))} 帧/秒 · ${(movie.size / 1048576).toFixed(2)} MiB`;
            pop.append(result);
          });
        } else if (!copy) K.finishMediaExport(blob, name + '.' + extension, size.width, size.height,
          movie ? { lossless: movie } : rate ? { rate, onRetry: skipped => exportFile(quality, transparent, 'video', false, skipped) } : null);
        toast((copy ? '已复制图片' : '已导出 ' + extension.toUpperCase()) + `：${size.width}×${size.height}${size.adapted ? '（适配尺寸）' : ''}`, 'ok');
      } catch (error) {
        if (error.name === 'AbortError') toast('已取消导出');
        else {
          report(error);
          if (copy) toast(error.message || '复制图片失败，请改用导出 PNG 保存', 'err');
          showPopup($(format === 'png' ? 'btnPng' : 'btnGif'), copy ? '无法复制图片' : '导出失败', pop => {
            const box = document.createElement('div'); box.className = 'col export-result';
            const text = document.createElement('p'); text.className = 'muted'; text.textContent = (copy ? '' : '导出失败：') + error.message;
            if (format === 'video' && quality?.videoCodec && quality.videoCodec !== 'auto' && !error.deviceEdge && !error.exportSize && !error.message.includes('更换编码格式')) {
              text.append('。可在「自定义」里更换编码格式或选择自动后重试。');
            }
            box.append(text);
            if (copy) {
              const saveBtn = document.createElement('button');
              saveBtn.type = 'button'; saveBtn.className = 'edit-btn'; saveBtn.textContent = '改用导出 PNG 保存';
              saveBtn.onclick = () => exportFile(quality, transparent, 'png', false);
              box.append(saveBtn);
            }
            const retryVideo=p=>exportFile(p,transparent,format);
            const hasRecovery=K.videoRecovery(error,retryVideo,box);
            const preset = format === 'video' && K.animationExportPreset(quality);
            if (preset && error.deviceEdge) {
              const edge=lossless?error.deviceEdge:error.deviceEdge-error.deviceEdge%2;
              const fit=document.createElement('button');
              fit.type='button';fit.className='edit-btn';fit.textContent='等比缩到 '+edge+' 像素重试';
              fit.onclick=()=>exportFile({...preset,id:'custom',videoAdvanced:true,videoSizeMode:'edge',videoEdge:edge,videoFramePlan:undefined},transparent,'video');
              box.append(fit);
            }
            if(preset && !hasRecovery)K.videoPresetRecovery(box,retryVideo);
            pop.append(box);
          });
        }
      }
      finally { try { if (output) output.width = output.height = 1; session?.dispose(); } finally { exporting = false; delete document.body.dataset.viewerExporting; cfg.setExporting(false); job?.close(); ui.update(true); } }
    }
    function exportPopup(button, animation) {
      let nativeSize, previousCrop;
      const previewSize = quality => {
        const crop = K.crop.saved();
        if (previousCrop !== crop) { nativeSize = null; previousCrop = crop; }
        nativeSize ||= dimensions('lossless');
        const edge = quality.pngEdge, requested = edge ? edge / Math.max(nativeSize.width, nativeSize.height) : 1;
        const factor = quality.id === 'high' && quality.pngMode !== 'custom' ? Math.min(1, requested) : requested;
        return { ...nativeSize, width: Math.max(1, Math.ceil(nativeSize.width * factor)), height: Math.max(1, Math.ceil(nativeSize.height * factor)), scale: nativeSize.scale * factor };
      };
      showPopup(button, animation ? '导出动画' : '导出 PNG', pop => K.mountExportOptions(pop, {
        prepareOriginals: async () => {
          const selected = currentKey(), active = requireEditor();
          await cfg.beforeExport?.();
          if (selected !== currentKey() || active !== cfg.editor()) throw new Error('资源已切换，请重新选择导出');
        },
        kind: animation ? 'animation' : 'png', quality: 'high', transparent: background === 'checker',
        cameraLevel: cfg.cameraLevel?.(), onCameraLevel: value => { cfg.setCameraLevel?.(value); nativeSize = null; },
        cameraAngle: cfg.cameraAngle?.(), onCameraAngle: value => { cfg.setCameraAngle?.(value); nativeSize = null; },
        ...(!animation ? { getSize: previewSize } : {
          getVideoAction: () => driver.playback().name,
          getVideoScene: cfg.videoScene,
          openVideoTrial,
          getVideoProbeSize: async (quality, signal) => {
            const state = driver.playback();
            const stamp=()=>JSON.stringify([currentKey(),driver.playback().name,cfg.cameraLevel?.(),cfg.cameraAngle?.(),cfg.name(),K.crop.saved(),[...(cfg.editor()?.hidden || [])]]);
            const identity=stamp();
            const session = await cfg.capture(state, 'video', quality);
            try {
              const duration=exportDuration(state,'video');
              const size=await K.animationExportSize({session,duration,quality,kind:'video',signal});
              return {...size,duration,deviceEdge:animationCanvasLimit(),valid:()=>stamp()===identity};
            }
            finally { session.dispose(); }
          },
        }),
        isPreparing: () => !!cfg.editor() && !driver.playback().ready,
        getDetail: (quality, format, structured = false) => {
          requireEditor(); const state = driver.playback();
          if (animation && !state.duration) throw new Error('请先选择一个有时长的动画');
          if (animation) {
            if(format==='video')return '按动作原速逐帧编码 · 无声';
            const preset=K.animationExportPreset(quality),duration=exportDuration(state,format);
            if (structured) return [
              ['目标长边', preset.gifEdge + ' px'], ['帧率', preset.fps + ' 帧/秒'],
              ['时长', duration.toFixed(2) + ' 秒'], ['背景', '跟随舞台'],
              ['每帧颜色', '最多 256 色'], ['声音', '无声'],
            ];
            return '自适应立绘比例 · 长边 '+preset.gifEdge+' 像素 · '+duration.toFixed(2)+' 秒 · 背景跟随舞台 · 无声';
          }
          requireEditor();
          const preset = K.exportPreset(quality);
          return `按立绘范围裁剪 · ${preset.pngEdge ? '长边 ' + preset.pngEdge + ' 像素' : '原始像素比例'} · 背景跟随舞台 · PNG 无损编码`;
        },
        onExport: (quality, transparent, format) => exportFile(quality, transparent, animation ? format : 'png'),
        ...(animation ? {} : { onCopy: (quality, transparent) => exportFile(quality, transparent, 'png', true) }),
      }));
    }
    const toolActions = [
      ['btnRetry', () => { setMode(''); return cfg.reload(); }],
      ['btnRestoreParts', () => { requireEditor(); partsCtl.restoreAll(); toast('已恢复默认部件显示', 'ok'); }],
      ['btnGlobalSearch', () => K.openSearchPalette?.()],
      ['btnPartEdit', () => setMode(mode === 'parts' ? '' : 'parts')],
      ['exitPartEdit', () => setMode(mode === 'parts' ? '' : 'parts')],
      ['btnPng', () => exportPopup($('btnPng'), false)], ['btnGif', () => exportPopup($('btnGif'), true)],
    ];
    if (poseTools) toolActions.push(
      ['btnBoneEdit', () => setMode(mode === 'pose' ? '' : 'pose')],
      ['poseEditToggle', () => setMode(mode === 'pose' ? '' : 'pose')],
      ['poseReset', () => { requireEditor().resetPose(); poseLocked = false; $('poseLock').setAttribute('aria-pressed', 'false'); $('poseLock').classList.remove('on'); renderBoneFields(); toast('已恢复姿势', 'ok'); }],
      ['poseLock', () => { requireEditor(); poseLocked = !poseLocked; $('poseLock').setAttribute('aria-pressed', String(poseLocked)); $('poseLock').classList.toggle('on', poseLocked); toast(poseLocked ? '姿势已锁定' : '已取消姿势锁定'); }],
      ['poseSave', () => { requireEditor(); const poses = storedPoses(), name = $('poseName').value.trim() || '姿势 ' + new Date().toLocaleTimeString('zh-CN', { hour12: false }); Object.defineProperty(poses, name, { value: editor.capturePose(), enumerable: true, configurable: true, writable: true }); localStorage.setItem(poseKey(), JSON.stringify(poses)); $('poseName').value = ''; renderPoses(); toast('姿势已保存到本机', 'ok'); }],
    );
    for (const [id, action] of toolActions) $(id)?.addEventListener('click', () => run(() => { closePopup(); return action(); }));
    if (poseTools) { $('poseName').addEventListener('keydown', event => { event.stopPropagation(); if (event.key === 'Enter') { event.preventDefault(); $('poseSave').click(); } }); $('boneFilter').oninput = renderBones; $('boneSelect').onchange = renderBoneFields; }
    document.querySelectorAll('[data-panel-tab]').forEach(button => button.addEventListener('click', () => { if (mode && button.dataset.panelTab !== (mode === 'parts' ? 'parts' : 'pose')) setMode(''); refresh(); }));
    $('panel-close').addEventListener('click', () => setMode(''));
    $('btnAnimTab').addEventListener('click', () => { closePopup(); if (mode) setMode(''); });
    $('btnBg').onclick = () => showPopup($('btnBg'), '画面', pop => backgroundControl.mount(pop));
    $('btnDebug').onclick = () => showPopup($('btnDebug'), '骨骼 / 网格 / 包围盒 调试视图', pop => {
      pop.innerHTML = '<div class="col"><div class="col-title">调试视图</div></div>';
      for (const [flag, label] of [['bones', '骨骼线'], ['regions', '区域框'], ['bounds', '包围盒'], ['meshHull', '网格轮廓'], ['meshTris', '网格三角面'], ['paths', '路径'], ['clipping', '裁剪形状']]) {
        const row = document.createElement('label'), input = document.createElement('input'); input.type = 'checkbox'; input.checked = !!debug[flag]; input.disabled = ['bones', 'paths', 'clipping'].includes(flag) && editor?.type === 'live2d'; input.onchange = () => { debug[flag] = input.checked; }; row.append(input, ' ' + label); pop.firstChild.append(row);
      }
      if (editor?.type === 'live2d') { const hint = document.createElement('p'); hint.className = 'muted'; hint.textContent = 'Live2D 没有 Spine 骨骼，使用网格与参数查看变形。'; pop.firstChild.append(hint); }
    });
    const voicePage = document.querySelector('[data-panel-page="voice"]');
    if (voicePage && $('sound')) {
      window.ArtHubAudio.mountVolume(voicePage);
      $('btnVoiceSettings').onclick = () => openTab('voice');
    } else $('btnVoiceSettings').onclick = () => showPopup($('btnVoiceSettings'), '角色声音设置', pop => {
      pop.innerHTML = '<div class="col"><div class="col-title">角色声音设置</div><label><input type="checkbox" id="viewerSoundEnabled"> 启用角色声音</label><button type="button">打开声音与互动</button></div>';
      const enabled = pop.querySelector('input[type=checkbox]');
      enabled.checked = cfg.soundEnabled();
      enabled.onchange = () => cfg.setSoundEnabled(enabled.checked);
      window.ArtHubAudio.mountVolume(pop.firstElementChild);
      pop.querySelector('button').onclick = () => { closePopup(); openTab(cfg.voiceTab || 'interaction'); };
    });
    // Dialogue in the voice panel can be a preview. Stage captions are only
    // driven by successfully started playback and its matching stop event.
    const captionToggle = $('stageSubtitleToggle') || $('chkStageSubtitle');
    const captionStage = $('stage');
    if (captionStage) {
      const key = 'arthub.stageSubtitles';
      const caption = $('stageSubtitle') || document.createElement('div');
      caption.id = 'stageSubtitle';
      caption.hidden = true;
      caption.setAttribute('role', 'status');
      caption.setAttribute('aria-atomic', 'true');
      captionStage.append(caption);
      let enabled = true;
      let activeText = '';
      try { enabled = localStorage.getItem(key) !== 'off'; } catch {}
      const refreshCaption = () => {
        if (captionToggle) captionToggle.checked = enabled;
        caption.textContent = enabled ? activeText : '';
        caption.hidden = !caption.textContent;
      };
      K.setStageSubtitle = text => {
        activeText = String(text || '').trim();
        refreshCaption();
      };
      refreshCaption();
      captionToggle?.addEventListener('change', () => {
        enabled = captionToggle.checked;
        refreshCaption();
        try { localStorage.setItem(key, enabled ? 'on' : 'off'); } catch {}
      });
      window.addEventListener('storage', event => {
        if (event.key === key || event.key === null) {
          enabled = event.newValue !== 'off';
          refreshCaption();
        }
      });
    }
    const modeToggle = document.createElement('button');
    modeToggle.type = 'button'; modeToggle.id = 'immersiveMode'; modeToggle.hidden = true;
    document.body.append(modeToggle);
    let previousPan = null;
    function updateImmersiveMode() {
      const pan = K.interactionPan;
      modeToggle.hidden = !pan || pan.button.hidden || pan.button.disabled || $('immersiveExit').hidden;
      if (modeToggle.hidden) return;
      const active = pan.stage.dataset.panMode === 'interact';
      modeToggle.textContent = active ? '切换到移图' : '切换到互动';
      modeToggle.title = active ? '正在互动，点击改为拖动画面' : '正在移图，点击改为拖动互动';
    }
    modeToggle.onclick = () => {
      const pan = K.interactionPan;
      if (!pan || pan.button.hidden || pan.button.disabled) return;
      pan.setMode(pan.stage.dataset.panMode === 'interact' ? 'pan' : 'interact');
      updateImmersiveMode();
    };
    let immersiveHideTimer = 0;
    let immersiveHover = false;
    const hideImmersiveExit = () => {
      clearTimeout(immersiveHideTimer);
      immersiveHideTimer = 0;
      if (immersiveHover) return;
      $('immersiveExit')?.classList.remove('is-visible');
    };
    const revealImmersiveExit = () => {
      const exit = $('immersiveExit');
      if (!exit || exit.hidden) return;
      exit.classList.add('is-visible');
      clearTimeout(immersiveHideTimer);
      immersiveHideTimer = setTimeout(hideImmersiveExit, 2000);
    };
    const bindImmersiveReveal = (on) => {
      const method = on ? 'addEventListener' : 'removeEventListener';
      document[method]('pointermove', revealImmersiveExit, { passive: true });
      document[method]('pointerdown', revealImmersiveExit, { passive: true });
      if (!on) { clearTimeout(immersiveHideTimer); immersiveHideTimer = 0; }
    };
    const exitElInit = $('immersiveExit');
    if (exitElInit) {
      exitElInit.addEventListener('pointerenter', () => { immersiveHover = true; clearTimeout(immersiveHideTimer); exitElInit.classList.add('is-visible'); });
      exitElInit.addEventListener('pointerleave', () => { immersiveHover = false; revealImmersiveExit(); });
    }
    function immersive(value) {
      document.body.classList.toggle('viewer-immersive', value);
      document.documentElement.classList.toggle('viewer-immersive', value);
      const exit = $('immersiveExit');
      if (exit) {
        exit.hidden = !value;
        exit.classList.remove('is-visible');
        if (value) {
          let fs = false;
          try {
            const d = window.parent && window.parent !== window && window.parent.document ? window.parent.document : document;
            fs = !!(d.fullscreenElement || d.webkitFullscreenElement);
          } catch {}
          exit.textContent = fs ? '退出全屏' : '退出沉浸';
          exit.setAttribute('aria-label', exit.textContent);
        }
      }
      bindImmersiveReveal(!!value);
      window.dispatchEvent(new CustomEvent('arthub:immersive-change', { detail: { immersive: !!value } }));
      const pan = K.interactionPan;
      if (value) {
        setMode(''); cfg.openPanel(false); closePopup();
        if (pan && !pan.button.hidden && !pan.button.disabled && !previousPan) {
          previousPan = { mode: pan.stage.dataset.panMode, key: currentKey() };
          if (previousPan.mode !== 'interact') pan.setMode('interact');
        }
      } else if (previousPan) {
        if (pan && previousPan.key === currentKey() && previousPan.mode !== pan.stage.dataset.panMode)
          pan.setMode(previousPan.mode);
        previousPan = null;
      }
      updateImmersiveMode();
    }
    $('btnPresetImmersive').onclick = () => immersive(true);
    $('immersiveExit').onclick = () => { immersive(false); K.exitImmersiveFullscreen?.(); };
    document.addEventListener('keydown', event => { if (!exporting && event.key === 'Escape') { setMode(''); immersive(false); K.exitImmersiveFullscreen?.(); closePopup(); } });

    // Capture phase takes precedence only while the user explicitly edits.
    // Normal touch/drag/long press handlers keep receiving their original events.
    $('stage').addEventListener('pointerdown', event => {
      if ((!mode && !exporting) || !event.target.matches('canvas, svg')) return;
      event.preventDefault(); event.stopImmediatePropagation(); if (exporting || event.button !== 0) return;
      const rect = $('stage').getBoundingClientRect(), x = event.clientX - rect.left, y = event.clientY - rect.top;
      if (mode === 'pose' && editor.type === 'spine') {
        let nearest = null, distance = 22;
        for (const item of editor.bones()) { const p = editor.bonePoint(item), d = Math.hypot(p.x - x, p.y - y); if (d < distance) { nearest = item; distance = d; } }
        if (nearest) { dragBone = { id: nearest.id, pointer: event.pointerId }; $('boneFilter').value = ''; renderBones(); $('boneSelect').value = nearest.id; renderBoneFields(); $('stage').setPointerCapture(event.pointerId); }
      } else if (mode === 'parts') { partTap = null; partPress = { id: event.pointerId, x: event.clientX, y: event.clientY, moved: false }; }
    }, true);
    $('stage').addEventListener('pointermove', event => {
      if (!mode && !exporting) return; if (!dragBone && !event.target.matches('canvas, svg')) return; event.stopImmediatePropagation();
      if (partPress?.id === event.pointerId && Math.hypot(event.clientX - partPress.x, event.clientY - partPress.y) >= 6) partPress.moved = true;
      if (dragBone?.pointer === event.pointerId) { const rect = $('stage').getBoundingClientRect(); editor.moveBone(dragBone.id, event.clientX - rect.left, event.clientY - rect.top); renderBoneFields(); }
    }, true);
    for (const type of ['pointerup', 'pointercancel']) $('stage').addEventListener(type, event => {
      if (mode || exporting) {
        if (event.target.matches('canvas, svg') || dragBone) event.stopImmediatePropagation();
        if (partPress?.id === event.pointerId) {
          partTap = type === 'pointerup' && !partPress.moved && Math.hypot(event.clientX - partPress.x, event.clientY - partPress.y) < 6 ? { x: event.clientX, y: event.clientY } : null;
          partPress = null;
          if (partTap && event.pointerType === 'touch') {
            const tap = partTap; partTap = null;
            partsCtl.pick(partAt(tap.x, tap.y), tap.x, tap.y);
          }
        }
        dragBone = null;
      }
    }, true);
    // Open after the completed click: a pointerdown menu is dismissed by that
    // same gesture's document click handler before the user can choose an item.
    $('stage').addEventListener('click', event => {
      const tap = partTap; partTap = null;
      if (mode !== 'parts' || exporting || !tap || !event.target.matches('canvas, svg')) return;
      event.preventDefault(); event.stopImmediatePropagation();
      partsCtl.pick(partAt(tap.x, tap.y), tap.x, tap.y);
    }, true);
    function partAt(clientX, clientY) {
      const rect = $('stage').getBoundingClientRect(), x = clientX - rect.left, y = clientY - rect.top;
      const candidates = editor.parts().slice().reverse();
      if (editor.type === 'live2d') candidates.sort((a, b) => cfg.drawableOrder(b) - cfg.drawableOrder(a));
      else if (editor.drawOrder) candidates.sort((a, b) => editor.drawOrder(b) - editor.drawOrder(a));
      const part = candidates.find(part => editor.pickable?.(part) !== false && K.partContains(editor.geometry(part), x, y));
      return part?.id;
    }
    partsCtl.trackPointer($('stage'), () => mode === 'parts' && !!editor && !exporting, partAt);
    function drawOverlay() {
      const width = $('stage').clientWidth, height = $('stage').clientHeight, dpr = Math.min(devicePixelRatio || 1, 2);
      if (editOverlay.width !== Math.round(width * dpr) || editOverlay.height !== Math.round(height * dpr)) { editOverlay.width = Math.round(width * dpr); editOverlay.height = Math.round(height * dpr); }
      paint.setTransform(dpr, 0, 0, dpr, 0, 0); paint.clearRect(0, 0, width, height); paint.lineWidth = 1; paint.strokeStyle = '#9ad7ff';
      if (!editor) return;
      if (selectedPart || Object.values(debug).some(Boolean)) for (const part of editor.parts()) {
        const selected = part.id === selectedPart?.id; if (!selected && !debug.regions && !debug.meshHull && !debug.meshTris && !debug.bounds && !debug.paths && !debug.clipping) continue;
        const g = editor.geometry(part); if (!g?.points.length) continue;
        paint.strokeStyle = selected ? '#f5cf80' : '#9ad7ff80';
        if (selected && g.triangles) {
          paint.fillStyle = '#ffbb304f'; paint.beginPath();
          for (let i = 0; i < g.triangles.length; i += 3) {
            const [a,b,c] = [g.points[g.triangles[i]], g.points[g.triangles[i+1]], g.points[g.triangles[i+2]]];
            paint.moveTo(...a); paint.lineTo(...b); paint.lineTo(...c); paint.closePath();
          }
          paint.fill();
        }
        if (selected && !g.hull && g.triangles) {
          paint.beginPath();
          for (const [a,b] of boundaryEdges(g.triangles)) { paint.moveTo(...g.points[a]); paint.lineTo(...g.points[b]); }
          paint.stroke();
        } else if (selected || debug.regions && !g.mesh || debug.meshHull && g.mesh || debug[g.kind]) {
          path(paint, g.hull || g.points, g.kind !== 'paths');
        }
        if (debug.meshTris && g.triangles) for (let i = 0; i < g.triangles.length; i += 3) path(paint, Array.from(g.triangles.slice(i, i + 3), index => g.points[index]));
        if (debug.bounds) { const xs = g.points.map(p => p[0]), ys = g.points.map(p => p[1]); paint.strokeRect(Math.min(...xs), Math.min(...ys), Math.max(...xs) - Math.min(...xs), Math.max(...ys) - Math.min(...ys)); }
      }
      if ((mode === 'pose' || debug.bones) && editor.type === 'spine') for (const item of editor.bones()) {
        const p = editor.bonePoint(item), q = editor.boneEnd(item), selected = poseTools && item.id === $('boneSelect').value;
        paint.strokeStyle = selected ? '#ffb76d' : '#adc4ed88'; path(paint, [[p.x, p.y], [q.x, q.y]], false);
        paint.fillStyle = paint.strokeStyle; paint.beginPath(); paint.arc(p.x, p.y, selected ? 4 : 2, 0, Math.PI * 2); paint.fill();
      }
    }
    K.initSearchPalette();
    return {
      sync, before: () => { sync(); editor?.before(); },
      exitEditing() { closePopup(); setMode(''); K.closeToolPopup?.(); },
      // Switching a scene can keep the same voice playing. Only the audio
      // owner knows when that line actually ends or is interrupted.
      prepareLoad() { setMode(''); editor = null; identity = null; selectedPart = null; },
      after: () => { editor?.after(); drawOverlay(); },
      update() { if (performance.now() - lastRefresh > 800) { lastRefresh = performance.now(); sync(); } },
      get exporting() { return exporting; }, get mode() { return mode; },
    };
  };
})();
