import { pool } from '../src/config/db';
import 'dotenv/config';

async function tesKoneksi() {
  console.log('1. Skrip dimulai. Mencoba menghubungi Database...');
  console.log('URL yang dipakai:', process.env.DATABASE_URL ? 'Sudah terisi (disensor)' : 'KOSONG');

  try {
    const res = await pool.query('SELECT 1 as connected');
    console.log('2. BERHASIL! Database terhubung.');
  } catch (error: any) {
    console.error('\n=== GAGAL TERHUBUNG ===');
    console.error('Pesan Error Asli:', error.message);
    if (error.code) console.error('Kode Error:', error.code);
    console.error('========================\n');
  } finally {
    await pool.end();
    process.exit(0);
  }
}

tesKoneksi();
