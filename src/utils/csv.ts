const DANGEROUS_START = /^[=+\-@\t\r]/;
const PLAIN_NUMBER = /^-?\d+(\.\d+)?$/;

/** Kutip sel CSV dan netralkan awalan rumus (=, +, -, @) agar tidak jalan sebagai formula di Excel. */
export function csvTextCell(value: string): string {
  const safe = DANGEROUS_START.test(value) && !PLAIN_NUMBER.test(value) ? `'${value}` : value;
  return `"${safe.replace(/"/g, '""')}"`;
}