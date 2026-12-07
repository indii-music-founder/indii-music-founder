// Pull-request packaging check (.github/workflows/build.yml): CI packs the desktop app while the
// renderer is still building, so this leaves out dist/renderer, which that build is writing at the
// same time. Every other setting is electron-builder.json's. Releases use electron-builder.json.
const base = require('./electron-builder.json');

module.exports = { ...base, files: [...base.files, '!dist/renderer/**'] };
