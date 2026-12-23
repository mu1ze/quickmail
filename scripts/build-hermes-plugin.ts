// Run from the repository root after installing the frozen lockfile.
import { mkdir, readFile, writeFile, copyFile, mkdtemp, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';

const output = process.argv[2] ?? 'build/quickmail';
await mkdir(output, { recursive: true });
const temporary = await mkdtemp(join(tmpdir(), 'quickmail-plugin-'));
try {
	const metafile = join(temporary, 'metafile.json');
	const build = Bun.spawnSync([
		process.execPath, 'build', 'cli/agent.ts', '--target=bun', '--minify',
		'--outfile=' + join(output, 'agent.mjs'), '--metafile=' + metafile
	], { stdout: 'inherit', stderr: 'inherit' });
	if (build.exitCode !== 0) throw new Error('QuickMail MCP bundle failed to build.');

	const { inputs } = JSON.parse(await readFile(metafile, 'utf8')) as { inputs: Record<string, unknown> };
	const packages = new Set<string>();
	for (const input of Object.keys(inputs)) {
		const packagePath = input.split('node_modules/').at(-1)!;
		if (packagePath === input) continue;
		packages.add(packagePath.split('/').slice(0, packagePath.startsWith('@') ? 2 : 1).join('/'));
	}
	const notices = [await readFile('LICENSE.md', 'utf8')];
	for (const name of [...packages].sort()) {
		const license = await readFile(join('node_modules', name, 'LICENSE'), 'utf8');
		notices.push(name + '\n\n' + license);
	}
	await writeFile(join(output, 'LICENSES.txt'), notices.join('\n\n'));
	if (output === 'plugins/quickmail') {
		for (const file of ['agent.mjs', 'LICENSES.txt']) {
			await copyFile(join(output, file), join('plugins/quickmail-codex', file));
		}
	} else {
		for (const file of ['plugin.json', 'mcp.json']) {
			await copyFile(join('plugins/quickmail', file), join(output, file));
		}
	}
} finally {
	await rm(temporary, { recursive: true, force: true });
}
