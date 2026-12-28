/* Workspace pagination and selection adapters for the deployed asset loader. */
(() => {
  'use strict';
  const K = window.SpineKit;
  K.contentKey = async file => {
    const bytes = await file.arrayBuffer();
    if (globalThis.crypto?.subtle) {
      const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes));
      return Array.from(digest.slice(0, 12), value => value.toString(16).padStart(2, '0')).join('');
    }
    // This key only identifies saved model settings on HTTP previews.
    let hash = 2166136261;
    for (const value of new Uint8Array(bytes)) hash = Math.imul(hash ^ value, 16777619);
    return 'fnv-' + bytes.byteLength.toString(16) + '-' + (hash >>> 0).toString(16);
  };

  const nativePageSize = K.libraryPageSize;
  const nativePaginationHosts = K.paginationHosts;
  const compactViewport = () => window.matchMedia('(max-width: 720px) and (orientation: portrait), (max-width: 520px)').matches;
  let workspacePageSize;
  const defaultWorkspacePageSize = () => workspacePageSize || (compactViewport() ? 6 : 15);
  K.libraryPageSize = () => K.inWorkspace ? defaultWorkspacePageSize() : nativePageSize();

  // Some players update their URL only after media is decoded. Navigation can
  // switch games while that work is pending, so publish the selection immediately.
  K.setWorkspaceSelection = id => {
    if (!K.inWorkspace) return;
    K.workspaceSelection = id == null ? '' : String(id);
    window.dispatchEvent(new Event('arthub-resource-selected'));
  };

  // Each game owns the filtered collection and the renderer. The grid and
  // the stage picker ask the same renderer to change page or reveal an item.
  K.registerLibraryPage = (items, current, size, renderAt) => {
    if (!K.inWorkspace) return;
    const total = Math.max(1, Math.ceil(items.length / size));
    const first = (current - 1) * size;
    const matches = (item, id) => String(item.id) === String(id);
    const visible = new Map(items.slice(first, first + size).map(item => [String(item.id), item]));
    const sequence = items.filter(row => row.available !== false && !row.auxiliary);
    const positions = new Map(sequence.map((row,i) => [String(row.id), i]));
    K.catalogPage = {
      neighbor(id, direction) {
        const index = positions.get(String(id));
        return index === undefined ? null : sequence[index + direction] ?? null;
      },
      items, current, total, size, count: items.length, anchor: items[first]?.id,
      item: id => visible.get(String(id)),
      jump(number) {
        if (!Number.isFinite(number)) return;
        const next = Math.max(1, Math.min(total, Math.trunc(number)));
        if (next !== current) renderAt(next, size);
      },
      reveal(id) {
        const index = items.findIndex(item => matches(item, id));
        if (index < 0) return false;
        this.jump(Math.floor(index / size) + 1);
        return true;
      },
      resize(nextSize, anchor) {
        if (nextSize === size) return;
        const index = anchor == null ? -1 : items.findIndex(item => matches(item, anchor));
        workspacePageSize = nextSize;
        renderAt(Math.floor((index < 0 ? first : index) / nextSize) + 1, nextSize);
      },
    };
    window.dispatchEvent(new Event('arthub-catalog-page'));
  };
  K.paginationHosts = grid => K.inWorkspace ? [] : nativePaginationHosts(grid);
})();
