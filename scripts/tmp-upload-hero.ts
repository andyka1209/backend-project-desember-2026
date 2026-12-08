import 'dotenv/config';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { v2 as cloudinary } from 'cloudinary';

cloudinary.config({
  cloud_name: process.env.CLOUDINARY_CLOUD_NAME,
  api_key: process.env.CLOUDINARY_API_KEY,
  api_secret: process.env.CLOUDINARY_API_SECRET,
  secure: true,
});

async function main() {
  const urls: string[] = [];
  for (const n of [1, 2, 3]) {
    const file = path.resolve('scripts/tmp-hero', `hero${n}.jpg`);
    const buffer = readFileSync(file);
    const result = await new Promise<any>((resolve, reject) => {
      const stream = cloudinary.uploader.upload_stream(
        {
          folder: 'swimease/hero',
          public_id: `kolam${n}`,
          resource_type: 'image',
          overwrite: true,
          transformation: [{ width: 1400, crop: 'limit' }, { quality: 'auto' }],
        },
        (error, uploaded) => (error || !uploaded ? reject(error) : resolve(uploaded)),
      );
      stream.end(buffer);
    });
    console.log(`hero${n}: ${result.secure_url}`);
    urls.push(result.secure_url);
  }
  console.log('\nHERO_IMAGE_URLS=' + urls.join(','));
}

main().catch((e) => {
  console.error('GAGAL:', e?.error?.message ?? e?.message ?? e);
  process.exitCode = 1;
});
