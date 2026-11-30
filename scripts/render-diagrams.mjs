import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, extname, join, resolve } from 'node:path';

const root = resolve(import.meta.dirname, '..');
const srcDir = join(root, 'diagrams', 'src');
const svgDir = join(root, 'diagrams', 'svg');
const pngDir = join(root, 'diagrams', 'png');

mkdirSync(svgDir, { recursive: true });
mkdirSync(pngDir, { recursive: true });

function findBrowserExecutable() {
  if (process.env.PUPPETEER_EXECUTABLE_PATH && existsSync(process.env.PUPPETEER_EXECUTABLE_PATH)) {
    return process.env.PUPPETEER_EXECUTABLE_PATH;
  }
  const candidates = [
    'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
    'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
    'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
    'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe',
    '/usr/bin/google-chrome',
    '/usr/bin/chromium-browser',
    '/usr/bin/chromium',
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  ];
  return candidates.find((p) => existsSync(p)) ?? null;
}

const executablePath = findBrowserExecutable();
const pptrConfigPath = join(tmpdir(), `pptr-mermaid-${process.pid}.json`);
const pptrConfig = {
  args: ['--no-sandbox', '--disable-setuid-sandbox'],
  ...(executablePath ? { executablePath } : {}),
};
writeFileSync(pptrConfigPath, JSON.stringify(pptrConfig, null, 2), 'utf-8');

const files = readdirSync(srcDir)
  .filter((f) => extname(f) === '.mmd')
  .sort();

function runMmdc(args) {
  if (process.platform === 'win32') {
    execFileSync('cmd.exe', ['/d', '/s', '/c', 'npx', '--yes', '@mermaid-js/mermaid-cli', ...args], {
      stdio: 'inherit',
    });
  } else {
    execFileSync('npx', ['--yes', '@mermaid-js/mermaid-cli', ...args], {
      stdio: 'inherit',
    });
  }
}

try {
  for (const file of files) {
    const name = basename(file, '.mmd');
    const input = join(srcDir, file);
    const svgOut = join(svgDir, `${name}.svg`);
    const pngOut = join(pngDir, `${name}.png`);

    console.log(`Rendering ${file} -> SVG & PNG...`);
    runMmdc(['-i', input, '-o', svgOut, '-b', 'white', '-p', pptrConfigPath]);
    runMmdc(['-i', input, '-o', pngOut, '-b', 'white', '-s', '3', '-p', pptrConfigPath]);
  }
  console.log(`Successfully rendered ${files.length} diagrams.`);
} finally {
  rmSync(pptrConfigPath, { force: true });
}
