import * as fs from 'fs';
import * as path from 'path';

const DATA_DIR = path.resolve(__dirname, '..', '.data');

function ensureDataDir() {
  if (!fs.existsSync(DATA_DIR)) {
    fs.mkdirSync(DATA_DIR, { recursive: true });
  }
}

function filePath(name: string): string {
  return path.join(DATA_DIR, `${name}.json`);
}

export function loadStore<T>(name: string, fallback: T): T {
  ensureDataDir();
  const fp = filePath(name);
  if (!fs.existsSync(fp)) return fallback;
  try {
    const raw = fs.readFileSync(fp, 'utf-8');
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

export function saveStore(name: string, data: unknown): void {
  ensureDataDir();
  const fp = filePath(name);
  fs.writeFileSync(fp, JSON.stringify(data, null, 2));
}

/** Helper to serialize a Map as an array of [key, value] entries */
export function serializeMap<K, V>(map: Map<K, V>): [K, V][] {
  return Array.from(map.entries());
}

/** Helper to deserialize [key, value] entries back into a Map */
export function deserializeMap<K, V>(entries: [K, V][]): Map<K, V> {
  return new Map(entries);
}
