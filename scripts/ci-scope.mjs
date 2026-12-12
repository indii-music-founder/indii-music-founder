import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

export function scope(files, packages) {
    const workspaces = packages[''].workspaces;
    const affected = new Set();
    let all = files === null;
    let browser = false;
    for (const file of files ?? []) {
        if (/\.md$|^\.gitignore$|^(docs|artifacts|\.agent)\/|^deep-test-[^/]*\.png$/.test(file)) continue;
        if (file.startsWith('e2e/')) {
            browser = true;
            continue;
        }
        const workspace = workspaces.find(path => file.startsWith(path + '/'));
        if (workspace) affected.add(workspace);
        else all = true;
    }
    // Set iteration includes newly discovered transitive consumers.
    for (const path of affected) {
        const name = packages[path].name ?? path.split('/').at(-1);
        for (const candidate of workspaces) {
            const manifest = packages[candidate];
            if (['dependencies', 'devDependencies', 'peerDependencies', 'optionalDependencies']
                .some(field => manifest[field]?.[name])) affected.add(candidate);
        }
    }
    const touches = (...names) => all || names.some(name => affected.has('packages/' + name));
    return {
        code: all || browser || affected.size > 0,
        desktop: touches('main', 'renderer', 'mcp-server-local', 'mcp-server-harness'),
        browser: browser || touches('renderer', 'firebase', 'landing', 'main'),
        shared: touches('shared'),
        workspaces: all ? [] : [...affected].sort(),
    };
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
    const { packages } = JSON.parse(readFileSync('package-lock.json', 'utf8'));
    const files = JSON.parse(readFileSync(0, 'utf8'));
    for (const [key, value] of Object.entries(scope(files, packages))) {
        console.log(`${key}=${JSON.stringify(value)}`);
    }
}
