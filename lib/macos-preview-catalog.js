'use strict';

// Explicit offline profile choices, matching the existing launcher fallback.
// These are metadata for this guest preview; actual game launch is unavailable.
const PREVIEW_VERSIONS = [
  '1.16',
  '1.16.1',
  '1.16.2',
  '1.16.3',
  '1.16.4',
  '1.16.5',
  '1.17',
  '1.17.1',
  '1.18',
  '1.18.1',
  '1.18.2',
  '1.19',
  '1.19.1',
  '1.19.2',
  '1.19.3',
  '1.19.4',
  '1.20',
  '1.20.1',
  '1.20.2',
  '1.20.3',
  '1.20.4',
  '1.20.5',
  '1.20.6',
  '1.21',
  '1.21.1',
  '1.21.2'
];
function getPreviewVersionCatalog() {
  return {
    previewCatalog: true,
    offline: true,
    supportedVersions: [...PREVIEW_VERSIONS],
    snapshotVersions: [],
    supportedLoaders: ['fabric', 'forge', 'neoforge', 'quilt', 'vanilla'],
    rustVersions: []
  };
}
module.exports = { getPreviewVersionCatalog };
