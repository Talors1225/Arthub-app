/* Local offline runtime loads textures directly from user-imported packs. */
(() => {
  'use strict';
  if (typeof document === 'undefined' && typeof module !== 'undefined' && module.exports) {
    module.exports = { mapName: () => '' };
    return;
  }
  const K = window.SpineKit;
  if (K) K.texturePreviewFor = async () => null;
})();
