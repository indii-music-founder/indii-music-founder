/**
 * Headless FFmpeg Filtergraph Generator for Open-Source NLE Engine (Issue #413).
 *
 * Translates an immutable TimelineAST into a production-grade FFmpeg CLI command
 * for headless background render workers or native Electron environments.
 */

import path from 'node:path';
import { ptsToSeconds } from './nleTimelineMath.js';
import type { TimelineAST, VideoClip, AudioClip } from '@indii/shared';

export type VideoResolutionTier = '720p' | '1080p' | '4k' | '8k';
export type DownscaleAspectShape = '16:9' | '9:16' | '4:5' | '1:1';
export type FfmpegVideoCodec = 'libx264' | 'libx265';

export const H264_MAX_DIMENSION_PX = 4096;

export const RESOLUTION_TIER_BASE_16X9: Record<VideoResolutionTier, { width: number; height: number }> = {
  '720p': { width: 1280, height: 720 },
  '1080p': { width: 1920, height: 1080 },
  '4k': { width: 3840, height: 2160 },
  '8k': { width: 7680, height: 4320 },
};

function evenPx(value: number): number {
  const rounded = Math.max(2, Math.round(value));
  return rounded % 2 === 0 ? rounded : rounded + 1;
}

/**
 * POSIX single-quote shell escaping so paths containing spaces, `$`, `"`, `` ` ``,
 * or `\` cannot break quoting or trigger command expansion when `command` is passed
 * to `/bin/sh` (`execSync` / `exec`). Prefer passing `plan.args` directly to
 * `execFile('ffmpeg', plan.args)` / `spawn('ffmpeg', plan.args)` where possible.
 */
export function shellQuoteFfmpegArg(arg: string): string {
  if (/[\0\r\n]/.test(arg)) {
    throw new Error('FFmpeg argument must not contain NUL or newline control characters.');
  }
  return `'${arg.replace(/'/g, `'\\''`)}'`;
}

function validateFfmpegToken(value: string, label: string): string {
  if (!/^[a-zA-Z0-9_+-]+$/.test(value)) {
    throw new Error(`Invalid FFmpeg ${label}: ${value}`);
  }
  return value;
}

function validateFfmpegBitrate(value: string): string {
  if (!/^\d+[kKmM]$/.test(value)) {
    throw new Error(`Invalid FFmpeg audioBitrate: ${value}`);
  }
  return value;
}

function validateFfmpegCrf(value: number): number {
  if (!Number.isFinite(value) || value < 0 || value > 63) {
    throw new Error(`Invalid FFmpeg crf: ${value}`);
  }
  return value;
}

/**
 * Resolves exact even-pixel dimensions for any resolution tier (`720p` | `1080p` | `4k` | `8k`)
 * and delivery aspect shape (`16:9` | `9:16` | `4:5` | `1:1`).
 */
export function resolveTierDimensions(
  tier: VideoResolutionTier,
  shape: DownscaleAspectShape = '16:9'
): { width: number; height: number } {
  const base = RESOLUTION_TIER_BASE_16X9[tier];
  switch (shape) {
    case '16:9':
      return { width: base.width, height: base.height };
    case '9:16':
      return { width: base.height, height: base.width };
    case '1:1':
      return { width: base.height, height: base.height };
    case '4:5':
      return { width: base.height, height: evenPx(base.height * (5 / 4)) };
  }
}

/**
 * Automatically selects HEVC (`libx265` + `hvc1` tag) whenever either canvas
 * dimension exceeds H.264 Level 5.2's 4096px ceiling (e.g., 8K `7680x4320` or
 * vertical 8K `4320x7680`), and `libx264` for `<= 4096px` (`4K`, `1080p`, `720p`).
 */
export function resolveVideoCodecForDimensions(
  width: number,
  height: number,
  override?: FfmpegVideoCodec
): { codec: FfmpegVideoCodec; codecFlags: string } {
  const codec: FfmpegVideoCodec =
    override ?? (Math.max(width, height) > H264_MAX_DIMENSION_PX ? 'libx265' : 'libx264');
  return {
    codec,
    codecFlags: codec === 'libx265' ? '-c:v libx265 -tag:v hvc1' : '-c:v libx264',
  };
}

export interface FFmpegCompilerOptions {
  crf?: number;
  preset?: string;
  audioBitrate?: string;
  pixelFormat?: string;
  videoCodec?: FfmpegVideoCodec;
}

/**
 * Compiles a TimelineAST into a deterministic, headless FFmpeg CLI command string.
 */
export function compileFfmpegCommand(
  ast: TimelineAST,
  outputFilePath: string,
  options: FFmpegCompilerOptions = {}
): string {
  const crf = validateFfmpegCrf(options.crf ?? 18);
  const preset = validateFfmpegToken(options.preset ?? 'medium', 'preset');
  const audioBitrate = validateFfmpegBitrate(options.audioBitrate ?? '320k');
  const pixelFormat = validateFfmpegToken(options.pixelFormat ?? 'yuv420p', 'pixelFormat');

  const inputs: string[] = [];
  const filterChains: string[] = [];
  const inputIndices: Map<string, number> = new Map();

  let inputCounter = 0;

  // 1. Collect unique source media assets as -i CLI inputs
  for (const track of ast.tracks) {
    for (const clip of track.clips) {
      if (!inputIndices.has(clip.assetId)) {
        inputs.push(`-i ${shellQuoteFfmpegArg(clip.assetId)}`);
        inputIndices.set(clip.assetId, inputCounter);
        inputCounter++;
      }
    }
  }

  // Calculate total timeline duration in seconds to bound base canvas
  let maxEndSeconds = 0;
  for (const track of ast.tracks) {
    for (const clip of track.clips) {
      const endSeconds = ptsToSeconds(clip.timelineRange.start) + ptsToSeconds(clip.timelineRange.duration);
      if (endSeconds > maxEndSeconds) {
        maxEndSeconds = endSeconds;
      }
    }
  }
  const totalDurationSeconds = maxEndSeconds > 0 ? maxEndSeconds : 60;

  // 2. Base canvas setup
  const baseCanvas = `color=c=black:s=${ast.dimensions.width}x${ast.dimensions.height}:r=60:d=${totalDurationSeconds}[base]`;
  filterChains.push(baseCanvas);

  let currentVideoOutput = 'base';
  let vOverlayCount = 0;

  // 3. Process Video Tracks
  const videoTracks = ast.tracks.filter((t) => t.type === 'video' && !t.muted);
  for (const track of videoTracks) {
    for (const clip of track.clips as VideoClip[]) {
      const inIdx = inputIndices.get(clip.assetId);
      if (inIdx === undefined) continue;

      const trimStart = ptsToSeconds(clip.sourceRange.start);
      const trimDur = ptsToSeconds(clip.sourceRange.duration);
      const targetStart = ptsToSeconds(clip.timelineRange.start);
      const targetEnd = targetStart + ptsToSeconds(clip.timelineRange.duration);

      const clipLabel = `v_${clip.id}`;
      const scaledLabel = `scaled_${clip.id}`;
      const nextOutput = `canvas_pass_${vOverlayCount++}`;

      // Trim -> Scale -> Position Overlay
      filterChains.push(
        `[${inIdx}:v]trim=start=${trimStart}:duration=${trimDur},setpts=(PTS-STARTPTS)/${clip.speed}+${targetStart}/TB[${clipLabel}]`
      );
      filterChains.push(
        `[${clipLabel}]scale=${ast.dimensions.width}:-2:flags=lanczos[${scaledLabel}]`
      );
      filterChains.push(
        `[${currentVideoOutput}][${scaledLabel}]overlay=eof_action=pass:enable='between(t,${targetStart},${targetEnd})':x=0:y=0[${nextOutput}]`
      );

      currentVideoOutput = nextOutput;
    }
  }

  // 4. Process Audio Tracks
  const audioTracks = ast.tracks.filter((t) => t.type === 'audio' && !t.muted);
  const audioLabels: string[] = [];

  for (const track of audioTracks) {
    for (const clip of track.clips as AudioClip[]) {
      const inIdx = inputIndices.get(clip.assetId);
      if (inIdx === undefined) continue;

      const trimStart = ptsToSeconds(clip.sourceRange.start);
      const trimDur = ptsToSeconds(clip.sourceRange.duration);
      const delaySamples = Math.round(ptsToSeconds(clip.timelineRange.start) * 48000);
      const aLabel = `a_${clip.id}`;

      filterChains.push(
        `[${inIdx}:a]atrim=start=${trimStart}:duration=${trimDur},asetpts=PTS-STARTPTS,atempo=${Math.sqrt(clip.speed)},atempo=${Math.sqrt(clip.speed)},aresample=48000,adelay=${delaySamples}S:all=1,asetpts=N/SR/TB,volume=${clip.gain}[${aLabel}]`
      );
      audioLabels.push(`[${aLabel}]`);
    }
  }

  // Mix all audio streams
  const finalAudioOutput = 'out_a';
  if (audioLabels.length > 0) {
    filterChains.push(
      `${audioLabels.join('')}amix=inputs=${audioLabels.length}:normalize=0[${finalAudioOutput}]`
    );
  } else {
    filterChains.push(`anullsrc=channel_layout=stereo:sample_rate=48000[${finalAudioOutput}]`);
  }

  // 5. Final CLI assembly (auto-selects HEVC libx265 above 4096px for 8K, libx264 for <=4K)
  const { codecFlags } = resolveVideoCodecForDimensions(
    ast.dimensions.width,
    ast.dimensions.height,
    options.videoCodec
  );
  const filterGraph = filterChains.join('; ');
  return `ffmpeg -y ${inputs.join(' ')} -filter_complex ${shellQuoteFfmpegArg(filterGraph)} -map '[${currentVideoOutput}]' -map '[${finalAudioOutput}]' ${codecFlags} -pix_fmt ${pixelFormat} -preset ${preset} -crf ${crf} -c:a aac -b:a ${audioBitrate} -t ${totalDurationSeconds} ${shellQuoteFfmpegArg(outputFilePath)}`;
}

export interface DownscaleDerivativeOptions {
  targetTier: VideoResolutionTier;
  targetShape?: DownscaleAspectShape;
  focalPointX?: number;
  focalPointY?: number;
  crf?: number;
  preset?: string;
  pixelFormat?: string;
  videoCodec?: FfmpegVideoCodec;
}

export interface DownscaleDerivativePlan {
  targetTier: VideoResolutionTier;
  targetShape: DownscaleAspectShape;
  width: number;
  height: number;
  codec: FfmpegVideoCodec;
  outputFilePath: string;
  args: string[];
  command: string;
}

/**
 * Builds a single supersampled FFmpeg Lanczos downscale (and optional focal-point
 * aspect crop, e.g. slicing a true-4K `2160x3840` 9:16 vertical cut out of an
 * 8K `7680x4320` horizontal master) while copying the master audio bit-exact.
 */
export function compileDownscaleCommand(
  sourceMasterPath: string,
  outputFilePath: string,
  options: DownscaleDerivativeOptions
): DownscaleDerivativePlan {
  const targetShape = options.targetShape ?? '16:9';
  const { width, height } = resolveTierDimensions(options.targetTier, targetShape);
  const { codec, codecFlags } = resolveVideoCodecForDimensions(width, height, options.videoCodec);
  const crf = validateFfmpegCrf(options.crf ?? (codec === 'libx265' ? 20 : 18));
  const preset = validateFfmpegToken(options.preset ?? 'medium', 'preset');
  const pixelFormat = validateFfmpegToken(options.pixelFormat ?? 'yuv420p', 'pixelFormat');
  const fx = Math.max(0, Math.min(1, options.focalPointX ?? 0.5)).toFixed(4);
  const fy = Math.max(0, Math.min(1, options.focalPointY ?? 0.5)).toFixed(4);
  const ratio = (width / height).toFixed(6);

  // Aspect-safe center/focal crop before Lanczos downscale:
  // If input is wider than target ratio (e.g. 16:9 -> 9:16), crop width to ih*ratio panned by fx.
  // If input is taller than target ratio, crop height to iw/ratio panned by fy.
  const cropW = `if(gt(iw/ih\\,${ratio})\\,trunc(ih*${ratio}/2)*2\\,iw)`;
  const cropH = `if(gt(iw/ih\\,${ratio})\\,ih\\,trunc(iw/${ratio}/2)*2)`;
  const cropX = `(iw-${cropW})*${fx}`;
  const cropY = `(ih-${cropH})*${fy}`;
  const vf = `crop=${cropW}:${cropH}:${cropX}:${cropY},scale=${width}:${height}:flags=lanczos`;

  const codecArgTokens = codec === 'libx265'
    ? ['-c:v', 'libx265', '-tag:v', 'hvc1']
    : ['-c:v', 'libx264'];
  const args = [
    '-y',
    '-i',
    sourceMasterPath,
    '-vf',
    vf,
    ...codecArgTokens,
    '-pix_fmt',
    pixelFormat,
    '-preset',
    preset,
    '-crf',
    String(crf),
    '-movflags',
    '+faststart',
    '-c:a',
    'copy',
    outputFilePath,
  ];
  const command = `ffmpeg -y -i ${shellQuoteFfmpegArg(sourceMasterPath)} -vf ${shellQuoteFfmpegArg(vf)} ${codecFlags} -pix_fmt ${pixelFormat} -preset ${preset} -crf ${crf} -movflags +faststart -c:a copy ${shellQuoteFfmpegArg(outputFilePath)}`;

  return {
    targetTier: options.targetTier,
    targetShape,
    width,
    height,
    codec,
    outputFilePath,
    args,
    command,
  };
}

/**
 * Generates an entire `8K -> 4K -> 1080p -> 720p` (and optional multi-shape)
 * Lanczos delivery ladder from one high-resolution master video.
 */
export function compileDownscaleLadderCommands(
  sourceMasterPath: string,
  outputDir: string,
  options: {
    tiers?: VideoResolutionTier[];
    shapes?: DownscaleAspectShape[];
    focalPointX?: number;
    focalPointY?: number;
    crf?: number;
    preset?: string;
  } = {}
): DownscaleDerivativePlan[] {
  const tiers: VideoResolutionTier[] = options.tiers?.length ? options.tiers : ['4k', '1080p', '720p'];
  const shapes: DownscaleAspectShape[] = options.shapes?.length ? options.shapes : ['16:9'];
  const ext = path.extname(sourceMasterPath) || '.mp4';
  const stem = path.basename(sourceMasterPath, ext);
  const plans: DownscaleDerivativePlan[] = [];

  for (const tier of tiers) {
    for (const shape of shapes) {
      const shapeSlug = shape.replace(':', 'x');
      const fileName = shapes.length === 1 && shape === '16:9'
        ? `${stem}_${tier}.mp4`
        : `${stem}_${tier}_${shapeSlug}.mp4`;
      plans.push(
        compileDownscaleCommand(sourceMasterPath, path.join(outputDir, fileName), {
          targetTier: tier,
          targetShape: shape,
          focalPointX: options.focalPointX,
          focalPointY: options.focalPointY,
          crf: options.crf,
          preset: options.preset,
        })
      );
    }
  }
  return plans;
}
