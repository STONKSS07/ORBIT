import { buildExport } from '../data/schema';
import type { AppData } from '../data/types';
import { todayKey } from './date';

export function downloadExport(data: AppData) {
  const file = buildExport(data);
  const blob = new Blob([JSON.stringify(file, null, 2)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `orbit-export-${todayKey()}.json`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export const MAX_IMPORT_BYTES = 20 * 1024 * 1024;

export function readTextFile(file: File): Promise<string> {
  if (file.size > MAX_IMPORT_BYTES) return Promise.reject(new Error('File is larger than 20 MB.'));
  return file.text();
}
