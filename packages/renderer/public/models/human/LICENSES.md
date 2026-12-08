# Human Face Models — License Record

Vendored for `@vladmandic/human` (MIT).

- **Library code license:** MIT — © Vladimir Mandic (`node_modules/@vladmandic/human/LICENSE`).
- **Models (blazeface, faceres, facemesh):** distributed with `@vladmandic/human` under
  MIT. Face detection (blazeface), face mesh (facemesh), and face descriptor
  embedding (faceres) — all open source, compliant with the founder's
  2026-08-31 open-source-only policy.
- **Source:** `node_modules/@vladmandic/human/models/` (bundled with the npm package;
  no CDN fetch at runtime).

## Selfie segmentation (ISSUE-1842)

- **Files:** `selfie.json`, `selfie.bin` — MediaPipe Selfie Segmentation converted for TFJS.
- **Source:** npm `@vladmandic/human-models` 3.0.4 (`package/models/selfie.*`), MIT © Vladimir Mandic; the underlying MediaPipe model is Apache-2.0.
- **Use:** on-device camera background remove/blur/replace in the Video Studio. Loaded from `/models/human/` only; no CDN fetch.
