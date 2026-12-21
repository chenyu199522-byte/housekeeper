// Rebuild the shipped Windows and web artwork after editing assets/yu/home.svg.
// Uses the same Playwright + Microsoft Edge renderer as the Windows UI checks.
const fs = require('node:fs');
const path = require('node:path');
const { chromium } = require('playwright');

const root = path.resolve(__dirname, '..');
const assets = path.join(root, 'assets','yu');
const buildResources = path.join(root, 'build-resources','yu');
fs.mkdirSync(buildResources, {recursive:true});

function makeIco(frames) {
  const header = Buffer.alloc(6 + 16 * frames.length);
  header.writeUInt16LE(1, 2);
  header.writeUInt16LE(frames.length, 4);
  let offset = header.length;
  frames.forEach(({size, bytes}, index) => {
    const entry = 6 + 16 * index;
    header[entry] = header[entry + 1] = size === 256 ? 0 : size;
    header.writeUInt16LE(1, entry + 4);
    header.writeUInt16LE(32, entry + 6);
    header.writeUInt32LE(bytes.length, entry + 8);
    header.writeUInt32LE(offset, entry + 12);
    offset += bytes.length;
  });
  return Buffer.concat([header, ...frames.map(frame => frame.bytes)]);
}

async function build() {
  const source = fs.readFileSync(path.join(assets, 'home.svg'));
  const browser = await chromium.launch({channel: 'msedge', headless: true});
  try {
    const page = await browser.newPage();
    await page.evaluate(async url => {
      const image = new Image();
      image.src = url;
      await image.decode();
      window.brandImage = image;
    }, 'data:image/svg+xml;base64,' + source.toString('base64'));

    const cache = new Map();
    async function render(width, height = width, badge = false, format = 'png') {
      const key = [width, height, badge, format].join('/');
      if (cache.has(key)) return cache.get(key);
      const data = await page.evaluate(({width, height, badge, format}) => {
        const canvas = document.createElement('canvas');
        canvas.width = width;
        canvas.height = height;
        const ctx = canvas.getContext('2d');
        const size = Math.min(width, height);
        ctx.drawImage(window.brandImage, (width - size) / 2, (height - size) / 2, size, size);
        if (badge) {
          // Windows badges use a white silhouette with transparent surroundings.
          ctx.globalCompositeOperation = 'source-in';
          ctx.fillStyle = 'white';
          ctx.fillRect(0, 0, width, height);
        }
        return canvas.toDataURL('image/' + format, 1).split(',')[1];
      }, {width, height, badge, format});
      const bytes = Buffer.from(data, 'base64');
      cache.set(key, bytes);
      return bytes;
    }

    const frames = [];
    for (const size of [16, 20, 24, 32, 40, 48, 64, 128, 256]) {
      frames.push({size, bytes: await render(size)});
    }
    const ico = makeIco(frames);
    const master = await render(1024);
    const webp = await render(256, 256, false, 'webp');
    for (const dest of [assets, buildResources]) {
      fs.writeFileSync(path.join(dest, 'icon.png'), master);
      fs.writeFileSync(path.join(dest, 'icon.ico'), ico);
    }
    fs.writeFileSync(path.join(buildResources, 'icon.svg'), source);
    fs.writeFileSync(path.join(root, 'electron', 'housekeeper.webp'), webp);
  } finally {
    await browser.close();
  }
}

build().catch(error => { console.error(error); process.exitCode = 1; });
