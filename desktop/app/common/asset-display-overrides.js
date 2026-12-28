/* Neutral offline display-override module (no third-party game character tables). */
(function (factory) {
  'use strict';
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (typeof window !== 'undefined') window.ArtHubDisplayOverrides = api;
})(function () {
  'use strict';
  const metadata = { schemaVersion: 1, overrides: {} };
  return Object.freeze({
    metadata,
    get: () => null,
    apply: (_source, entry) => entry,
    isCrossCoreInitial: () => false,
    crosscoreAnimations: (_skeletonPath, animations) => animations,
  });
});
