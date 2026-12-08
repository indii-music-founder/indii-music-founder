/** Teleprompter scripts: one scene per paragraph (ISSUE-1837). */
export interface ScriptScene { title: string; text: string }

/** Split a script into scenes at blank lines; a first line ending in ":" names the scene. */
export function scriptScenes(script: string): ScriptScene[] {
    return script
        .split(/\n\s*\n/)
        .map(block => block.trim())
        .filter(Boolean)
        .map((block, index) => {
            const [first, ...rest] = block.split('\n');
            const named = first!.trim().endsWith(':');
            return {
                title: named ? first!.trim().slice(0, -1).trim() || `Scene ${index + 1}` : `Scene ${index + 1}`,
                text: (named ? rest.join('\n') : block).trim(),
            };
        });
}
