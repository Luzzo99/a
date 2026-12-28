import { statfs } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import type { ComputerRequestOutput } from '@jarvis/types';
import type { Folders } from './folders';
import { WINDOWS } from './places';

const gigabytes = (bytes: number) => Math.round((bytes / 1024 ** 3) * 10) / 10;

export async function describeSystem(folders: Folders): Promise<ComputerRequestOutput<'system'>> {
  const roots = new Set([
    ...(WINDOWS ? [`${process.env.SystemDrive ?? 'C:'}\\`] : ['/']),
    ...(WINDOWS ? folders.all().map((folder) => path.parse(folder.path).root.toUpperCase()) : []),
  ]);
  const disks = [];
  for (const name of roots) {
    const space = await statfs(name).catch(() => null);
    if (!space) continue;
    disks.push({
      name,
      totalGb: gigabytes(space.blocks * space.bsize),
      freeGb: gigabytes(space.bavail * space.bsize),
    });
  }
  return {
    uptimeHours: Math.round(os.uptime() / 360) / 10,
    processor: os.cpus()[0]?.model.trim() ?? 'sconosciuto',
    memory: { totalGb: gigabytes(os.totalmem()), freeGb: gigabytes(os.freemem()) },
    disks,
  };
}
