import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { copyFile, mkdir } from 'node:fs/promises';
const require = createRequire(import.meta.url);
const tess = dirname(require.resolve('tesseract.js/package.json'));
const core = dirname(createRequire(join(tess, 'package.json')).resolve('tesseract.js-core/package.json'));
const eng = dirname(require.resolve('@tesseract.js-data/eng/package.json'));
const out = new URL('../public/static/referral-ocr/', import.meta.url);
await mkdir(out, { recursive: true });
const assets = [
    [join(tess, 'dist', 'worker.min.js'), 'worker.min.js'],
    [join(tess, 'dist', 'worker.min.js.LICENSE.txt'), 'worker.min.js.LICENSE.txt'],
    [join(core, 'tesseract-core-lstm.wasm.js'), 'tesseract-core-lstm.wasm.js'],
    [join(eng, '4.0.0_best_int', 'eng.traineddata.gz'), 'eng.traineddata.gz'],
];
await Promise.all(assets.map(([source, file]) => copyFile(source, new URL(file, out))));
