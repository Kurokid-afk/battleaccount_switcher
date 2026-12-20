const fs = require('fs');
const path = require('path');
const sharp = require(require.resolve('sharp', {
  paths: [__dirname, path.join(__dirname, '../KManager-UI')],
}));

async function run() {
  const source = fs.readFileSync(path.join(__dirname, 'logo.png'));
  const sizes = [16, 20, 24, 32, 40, 48, 64, 96, 128, 256];
  const header = Buffer.alloc(6 + 16 * sizes.length);
  header.writeUInt16LE(1, 2);
  header.writeUInt16LE(sizes.length, 4);
  const frames = [];
  let offset = header.length;
  for (const [i, size] of sizes.entries()) {
    const png = await sharp(source).ensureAlpha()
      .resize(size, size, { fit: 'contain', background: '#00000000' })
      .png().toBuffer();
    const pos = 6 + i * 16;
    header[pos] = header[pos + 1] = size === 256 ? 0 : size;
    header.writeUInt16LE(1, pos + 4);
    header.writeUInt16LE(32, pos + 6);
    header.writeUInt32LE(png.length, pos + 8);
    header.writeUInt32LE(offset, pos + 12);
    frames.push(png);
    offset += png.length;
  }
  fs.writeFileSync(path.join(__dirname, 'app.ico'), Buffer.concat([header, ...frames]));
}
run().catch(error => { console.error(error); process.exitCode = 1; });
