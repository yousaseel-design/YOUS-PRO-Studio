import { copyFileSync, cpSync, existsSync, mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const dest = join(root, 'dist', 'web', 'renderer');
mkdirSync(dest, { recursive: true });
for (const f of ['index.html', 'styles.css']) {
  copyFileSync(join(root, 'src', 'renderer', f), join(dest, f));
}
// Bundled assets: user-supplied shape stickers (137 PNG) + OFL Arabic fonts.
const assetsSrc = join(root, 'assets');
if (existsSync(assetsSrc)) {
  cpSync(assetsSrc, join(root, 'dist', 'web', 'assets'), { recursive: true });
}
console.log('copied renderer static files + assets');
