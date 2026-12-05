import { uploadImageBuffer } from '../src/config/cloudinary';

// PNG 1x1 piksel, hanya untuk uji upload.
const PNG_1X1 = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==',
  'base64',
);

async function main(): Promise<void> {
  console.log('Mengunggah gambar uji 1x1 ke folder swimease/test ...');
  try {
    const result = await uploadImageBuffer(PNG_1X1, 'swimease/test');
    console.log('BERHASIL. URL:', result.url);
  } catch {
    console.log('GAGAL. Penyebab asli ada di baris "[cloudinary] upload gagal" di atas.');
    process.exitCode = 1;
  }
}

void main();