import fs from 'fs';
import path from 'path';
import { Snapshot } from './types.js';

function dir(domain: string): string {
  return path.join(process.cwd(), '.seo-monitor', domain.replace(/[^a-z0-9.-]/gi, '_'));
}

export function loadSnapshot(domain: string): Snapshot | null {
  const file = path.join(dir(domain), 'last-run.json');
  if (!fs.existsSync(file)) return null;
  return JSON.parse(fs.readFileSync(file, 'utf-8')) as Snapshot;
}

export function saveSnapshot(snapshot: Snapshot): void {
  const d = dir(snapshot.domain);
  fs.mkdirSync(d, { recursive: true });
  fs.writeFileSync(path.join(d, 'last-run.json'), JSON.stringify(snapshot, null, 2));
  const ts = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
  fs.writeFileSync(path.join(d, `${ts}.json`), JSON.stringify(snapshot, null, 2));
}
