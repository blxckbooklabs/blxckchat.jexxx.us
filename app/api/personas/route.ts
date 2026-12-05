import fs from 'fs/promises';
import path from 'path';
import matter from 'gray-matter';
import { NextResponse } from 'next/server';

export const runtime = 'nodejs';

interface PersonaFileRef {
  fullPath: string;
  relativePath: string;
}

function personaIdFromPath(relativePath: string): string {
  return relativePath.replace(/\.md$/i, '').replace(/\//g, '__');
}

function inferGroup(relativePath: string, fmGroup?: string): string {
  if (fmGroup) return fmGroup;
  if (relativePath.startsWith('Agents/')) return 'Agents';
  if (relativePath.startsWith('Biblical/')) return 'Biblical';
  return 'Other';
}

function inferFolder(
  relativePath: string,
  fmFolder?: string,
  gender?: string,
): string {
  if (fmFolder) return fmFolder;
  if (relativePath.startsWith('Biblical/')) {
    const g = (gender || '').toLowerCase();
    if (g === 'male') return 'Biblical/Male';
    if (g === 'female') return 'Biblical/Female';
  }
  const parts = relativePath.replace(/\.md$/i, '').split('/');
  if (parts.length <= 1) return '';
  return parts.slice(0, -1).join('/');
}

/** Map display names → VEIL / public avatar slugs (Biblical portraits). */
const AVATAR_SLUG_OVERRIDES: Record<string, string> = {
  "potiphar's wife": 'potiphar-s-wife',
  'anna the prophetess': 'anna-the-prophetess',
  'woman caught in adultery': 'woman-caught-in-adultery',
  'woman clothed with the sun': 'woman-clothed-with-the-sun',
  'whore of babylon': 'whore-of-babylon',
  'john the baptist': 'john-the-baptist',
  'samaritan woman': 'samaritan-woman',
  'queen of sheba': 'queen-of-sheba',
  'mary magdalene': 'mary-magdalene',
};

function slugifyPersonaName(name: string): string {
  const key = name.trim().toLowerCase();
  if (AVATAR_SLUG_OVERRIDES[key]) return AVATAR_SLUG_OVERRIDES[key];
  return key.replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
}

function inferAvatar(
  fmAvatar: unknown,
  name: string,
  relativePath: string,
): string | undefined {
  if (typeof fmAvatar === 'string' && fmAvatar.trim()) return fmAvatar.trim();
  // Biblical presets: self-hosted portraits under /public/avatars
  if (relativePath.startsWith('Biblical/')) {
    return `/avatars/${slugifyPersonaName(name)}.jpg`;
  }
  return undefined;
}

async function walkPersonaMarkdown(
  dir: string,
  prefix = '',
): Promise<PersonaFileRef[]> {
  const entries = await fs.readdir(dir, { withFileTypes: true });
  const files: PersonaFileRef[] = [];

  for (const entry of entries) {
    if (entry.name.startsWith('.')) continue;
    const fullPath = path.join(dir, entry.name);
    const relativePath = prefix ? `${prefix}/${entry.name}` : entry.name;

    if (entry.isDirectory()) {
      files.push(...(await walkPersonaMarkdown(fullPath, relativePath)));
    } else if (entry.isFile() && entry.name.endsWith('.md')) {
      files.push({ fullPath, relativePath });
    }
  }

  return files;
}

export async function GET() {
  try {
    const personasDir = path.join(process.cwd(), 'personas');

    try {
      await fs.access(personasDir);
    } catch {
      return NextResponse.json({ personas: [] });
    }

    const refs = await walkPersonaMarkdown(personasDir);

    const presets = await Promise.all(
      refs.map(async ({ fullPath, relativePath }) => {
        const rawContent = await fs.readFile(fullPath, 'utf-8');
        const { data: fm, content } = matter(rawContent);
        const fileBase = path.basename(relativePath, '.md');

        const name: string = fm.name || fileBase;
        const tagline: string = fm.tagline || 'The Anointed Counsel';
        const icon: string = fm.icon || '🪽';
        const avatar = inferAvatar(fm.avatar, name, relativePath);
        const gender =
          typeof fm.gender === 'string' ? fm.gender : undefined;
        const group = inferGroup(relativePath, fm.group);
        const folder = inferFolder(relativePath, fm.folder, gender);

        const safeContent: string = `name: ${name}\n\n${content || ''}`;
        const spicyContent: string = `name: ${name} (🌶️ SPICY)\n\n${content || ''}`;
        const safeExcerpt: string = fm.safe_excerpt || tagline;
        const spicyExcerpt: string = fm.spicy_excerpt || '';

        return {
          id: personaIdFromPath(relativePath),
          name,
          tagline,
          icon,
          avatar,
          gender,
          group,
          folder,
          relativePath,
          safe_content: safeContent,
          spicy_content: spicyContent,
          safe_excerpt: safeExcerpt,
          spicy_excerpt: spicyExcerpt,
        };
      }),
    );

    presets.sort((a, b) => {
      const ga = a.group.localeCompare(b.group);
      if (ga !== 0) return ga;
      const fa = (a.folder || '').localeCompare(b.folder || '');
      if (fa !== 0) return fa;
      return a.name.localeCompare(b.name);
    });

    return NextResponse.json({ personas: presets });
  } catch (error) {
    console.error('Failed to parse personas:', error);
    return NextResponse.json({ error: 'Failed to load persona pantheon' }, { status: 500 });
  }
}