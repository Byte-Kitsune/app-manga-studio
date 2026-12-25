import JSZip from 'jszip';
import type { Project } from '../src/types.ts';
import { migrateProject } from '../src/lib/migrate.ts';
import { HttpError } from './errors.ts';
import { assertImageId, getProject, putImageFile, readImageFile, replaceProject } from './storage.ts';

function imageIds(p: Project): string[] {
  const ids: string[] = [];
  p.characters.forEach((c) => c.sheets.forEach((s) => ids.push(s.id)));
  [...p.characters, ...p.world].forEach((x) => x.variants.forEach((v) => v.images.forEach((s) => ids.push(s.id))));
  p.story.styleRefs?.forEach((s) => ids.push(s.id));
  p.world.forEach((w) => w.images.forEach((s) => ids.push(s.id)));
  p.chapters.forEach((c) => c.pages.forEach((pg) => pg.panels.forEach((pn) => [...pn.images, ...(pn.sketch ? [pn.sketch] : [])].forEach((s) => ids.push(s.id)))));
  return [...new Set(ids)];
}

/** ZIP with `project.json` and `images/<id>.png` (same format as the browser-only version). */
export async function exportBackup(): Promise<{ zip: Buffer; fileName: string }> {
  const { project } = await getProject();
  if (!project) throw new HttpError(404, 'No project yet.');
  const zip = new JSZip();
  zip.file('project.json', JSON.stringify(project, null, 2));
  const folder = zip.folder('images')!;
  for (const id of imageIds(project)) {
    const bytes = await readImageFile(id);
    if (bytes) folder.file(`${id}.png`, bytes);
  }
  const safe = project.story.title.replace(/[^\p{L}\p{N} _-]/gu, '').trim() || 'manga';
  return {
    zip: await zip.generateAsync({ type: 'nodebuffer' }),
    fileName: `${safe} Backup ${new Date().toISOString().slice(0, 10)}.zip`,
  };
}

export async function importBackup(data: Buffer, source: string): Promise<number> {
  const zip = await JSZip.loadAsync(data);
  const json = await zip.file('project.json')?.async('string');
  if (!json) throw new HttpError(400, 'No project.json found in the backup.');
  const project = migrateProject(JSON.parse(json));
  const files: JSZip.JSZipObject[] = [];
  zip.folder('images')?.forEach((_, f) => {
    if (!f.dir) files.push(f);
  });
  for (const f of files) {
    const id = f.name.split('/').pop()!.replace(/\.(png|jpe?g|webp)$/i, '');
    assertImageId(id);
    await putImageFile(id, await f.async('uint8array'));
  }
  return replaceProject(project, source);
}
