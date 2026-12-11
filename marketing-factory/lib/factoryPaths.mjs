import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

export const factoryDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export const repoRoot = path.resolve(factoryDir, '..');
export const gsapSidecarPath = path.join(
    repoRoot,
    'packages',
    'video-compiler',
    'src',
    '__fixtures__',
    'gsap.min.js',
);

export function resolveBriefMediaUrl(rawUrl) {
    if (!rawUrl || typeof rawUrl !== 'string') return rawUrl;
    if (/^(https?:|gs:|file:|data:|blob:)/i.test(rawUrl)) return rawUrl;
    const candidate = path.resolve(repoRoot, rawUrl);
    return fs.existsSync(candidate) ? pathToFileURL(candidate).href : rawUrl;
}

export function hydrateBriefMediaUrls(rawBrief) {
    return {
        ...rawBrief,
        verticalFootageUrl: resolveBriefMediaUrl(rawBrief.verticalFootageUrl),
        ...(rawBrief.landscapeFootageUrl
            ? { landscapeFootageUrl: resolveBriefMediaUrl(rawBrief.landscapeFootageUrl) }
            : {}),
        ...(rawBrief.audioHookUrl
            ? { audioHookUrl: resolveBriefMediaUrl(rawBrief.audioHookUrl) }
            : {}),
    };
}

export function copyGsapSidecar(targetHtmlPath) {
    if (fs.existsSync(gsapSidecarPath)) {
        fs.copyFileSync(gsapSidecarPath, path.join(path.dirname(targetHtmlPath), 'gsap.min.js'));
    }
}
