// The code lives in ./image_generation/ (split by scripts/codemods/split-module.mjs to keep
// files under the line budget). This file keeps the module's public API.
export {
    GeminiImageService,
    assertOwnedLegacyEditInputs,
} from './image_generation/part1';
export {
    generateImageV3Fn,
    editImageFn,
} from './image_generation/part2';
