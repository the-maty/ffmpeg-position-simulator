# Object concealment

Open `index.html`, select a region covering the entire object throughout the video, and run the generated command locally. The app always uses automatic background reconstruction; there is no blur mode or strength setting. The browser shows the selection, not the reconstructed result. No JavaScript video processing, added packages, external masks, models, or non-FFmpeg filters are required.

## Approach

The graph uses `crop`, `avgblur`, `geq`, `gblur`, `maskedmerge`, and `overlay`:

- Expand the selection by 25% on each side, with a minimum relative margin and four extra pixels. Calculate the crop from the decoded frame dimensions, independent of preview dimensions.
- Reconstruct the patch using inverse-distance interpolation of its surrounding boundary pixels. A finite 3×3 average reduces boundary noise. Unavailable sides at frame edges are excluded; they never supply object pixels. With no safe boundary, use neutral dark YUV instead of the original object.
- Smooth the reconstructed surface with a small Gaussian (`sigma=0.6`). This does not blur the original object into the repair.
- Merge using a smoothstep feather mask. The core is completely opaque, including a conservative rounding guard; feathering only blends outside the selection. Cache the static mask on the first frame and repeat it using FFmpeg framesync.
- Keep the existing `hevc_videotoolbox` encoder, bitrate calculation, audio/subtitle mapping, chapter handling, filename encryption, and metadata policy.

The crop uses 4:4:4 internally to avoid chroma alignment shifts. The existing final `yuv420p` output remains. Source timestamps are retained, including nonzero starts and variable frame intervals. Expensive interpolation runs only inside the expanded region.

## Filter evaluation

`delogo` is a good and fast baseline for interior rectangles with clean surrounding pixels. It interpolates from neighboring pixels rather than preserving the object through blur. Its rectangle requires a surrounding border, however, and its coordinate expressions do not expose decoded width/height. The implementation uses analogous boundary reconstruction through `geq` to retain resolution-independent selections and handle frame edges without sampling the object.

Gaussian blur alone retains object color and silhouette. It is therefore not offered as a concealment mode. Applying Gaussian blur after `delogo` can reduce fine artifacts but does not fix missing edge context. Feathering must leave the entire selected region opaque; feathering across the object would reveal it again.

The regression fixture compares Gaussian blur, `delogo`, `delogo` plus Gaussian, and the implemented reconstruction against a known clean linear gradient. Mean absolute YUV errors on the 0–255 scale were approximately 1.3308, 0, 0, and 0.0473 respectively. This is a controlled smooth-background case, not a claim about arbitrary footage. The reconstruction also passed byte-identical output comparisons when every object pixel was changed, including its chroma components, corners, edge-touching regions, tiny selections, and a full-frame fallback.

## Validation and limits

Run with Node and FFmpeg/ffprobe on PATH:

```sh
node tests/concealment-regression.cjs
node tests/boxblur-regression.cjs
node tests/metadata-regression.cjs
node tests/bitrate-regression.cjs
node tests/filename-crypto-regression.cjs
```

Tests cover randomized subpixel placements, actual dimensions differing from preview dimensions, 8/10-bit source formats, object independence, flat backgrounds, pixels outside the patch, temporal consistency, VFR timestamps, and existing command behavior. An additional local check confirmed unchanged pixels outside the patch for a YUV420 test source. A synthetic object on `template.png` was inspected visually.

A local filter-only 1080p/30-frame run with a 20% × 15% selection took roughly 0.8 seconds. Reconstruction costs more CPU than blur; larger regions cost more. The static mask avoids repeated per-frame expression work. Timing is illustrative and excludes encoding. Hardware encoding could not be exercised in this environment: VideoToolbox returned `-12908` both with the graph and without any filter. Integration tests use a software encoder while asserting that generated commands retain VideoToolbox.

This reconstructs colors and gradients, not hidden scene detail. Trees, text, fences, or moving textured backgrounds can produce smearing or streaks. The fixed, content-independent mask prevents object-driven flicker and mask changes; changing boundary scenery can still change the interpolated result. There is no motion tracking or temporal scene reconstruction. Select the object's complete motion path, shadow, and glow, leaving clean context around it. Inspect the encoded result on representative footage before relying on its visual quality.

References: [FFmpeg filter documentation](https://ffmpeg.org/ffmpeg-filters.html), [native delogo implementation](https://github.com/FFmpeg/FFmpeg/blob/master/libavfilter/vf_delogo.c).
