import { spawnSync } from 'node:child_process';

const command = process.platform === 'win32' ? 'npx.cmd' : 'npx';
const result = spawnSync(command, ['tsc', '--noEmit', '--pretty', 'false'], {
  encoding: 'utf8',
  shell: process.platform === 'win32',
});

if (result.error) {
  console.error(result.error);
  process.exit(1);
}

const output = `${result.stdout || ''}\n${result.stderr || ''}`;
const diagnostics = output.split(/\r?\n/).filter(line => line.includes('error TS'));
const scoped = diagnostics.filter(line =>
  line.includes('src/modules/volatility-prophet/') ||
  line.includes('src/services/hybrid-prediction-engine.ts') ||
  line.includes('src/pages/free-bots/') ||
  line.includes('src/pages/main/main.tsx') ||
  line.includes('src/pages/assassin-super-bots/')
);

if (scoped.length) {
  console.error('Volatility Prophet type-check failed:');
  console.error(scoped.join('\n'));
  process.exit(1);
}

console.log(`Volatility Prophet scoped type-check passed. ${diagnostics.length} diagnostics remain in unrelated existing project files.`);
