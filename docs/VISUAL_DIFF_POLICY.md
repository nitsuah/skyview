# Visual diff and generated-asset acceptance policy

The visual-docs workflow emits a per-run HTML gallery and JSON report. The comparator produces evidence for images in `docs/screenshots/` and `docs/diagrams/` (raster/vector). For each image the report includes: before/after renders (where available), a red pixel heatmap, an annotated overlay with connected-region bounding boxes, SHA-256 hashes, dimensions and changed-pixel counts/ratios. The report records source SHA, baseline SHA, workflow ref, browser and viewport provenance.

## Evidence coverage

- **Changed images** (same dimensions, pixel differences): full gallery — before, after, diff heatmap, annotated overlay with bounding boxes; hashes, dimensions, pixel counts.
- **New images** (no baseline): after render only; hashes, dimensions. No heatmap or annotated overlay (no baseline to compare against).
- **Missing images** (baseline present, regenerated absent): no renders; flagged RED.
- **Dimension-changed images**: before and after renders; hashes, before/after dimensions. No heatmap or annotated overlay (dimensions incompatible for pixel-level comparison).
- **Byte-identical images**: before and after renders; hashes, dimensions. No heatmap or annotated overlay (no pixel changes).

Malformed-image validation (decode failure) and expected-inventory validation (e.g., "every feature in promo/spots.json has a screenshot") are not implemented in the comparator; they are external concerns. A decode failure produces RED. An empty input directory with no images produces GREEN (no changes detected) — this does not mean the expected inventory is complete.

## Decisions

- GREEN: byte-identical image output only (decoder succeeded, hashes match).
- AMBER: valid visual change requiring human review — new image, changed dimensions, or pixel differences with successful decode.
- RED: missing expected image, malformed/undecodable image, failed capture/journey, unexpected path/mode, invalid provenance, or failed CI/security check.

Pixel metrics and bounding boxes are review evidence, not semantic approval. No small-diff threshold may auto-approve text, data, control, component or layout changes. A per-repo rendering-noise budget may be considered only after repeated identical captures in a pinned Docker environment and stable DOM/journey assertions.

## Security

Capture runs repository code with contents:read only and checkout persist-credentials:false. It uploads the generated patch and visual evidence as artifacts. A separate trusted job validates and applies only the generated-output allowlist. It does not execute repository code or artifact content. Validate both old and new file modes, patch size, and paths before opening the PR.

Only GREEN generated-only PRs may enable GitHub auto-merge after required branch protection, CI, risk-guard and security checks pass. Never bypass branch protection.