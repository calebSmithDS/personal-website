import { mkdir, readdir, readFile, rename, stat, unlink, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parse as parseYaml } from 'yaml';

const COVER_EXTENSIONS = ['.jpg', '.jpeg', '.png', '.webp', '.avif'];
const VALID_STATUSES = new Set(['reading', 'finished', 'dnf']);
const ARRAY_KEYS = ['author', 'genres', 'tags'];

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, '..');
const TARGET_DIR = path.join(REPO_ROOT, 'src', 'content', 'books');
const TARGET_COVERS_DIR = path.join(TARGET_DIR, 'covers');

function printHelp() {
  console.log(`Usage: node --env-file-if-exists=.env scripts/sync-books.mjs [options]

Syncs book notes with \`share: true\` and their matching cover images from an
Obsidian folder into src/content/books/ (one-way mirror, read-only on vault).

Options:
  --source <path>  Path to the Obsidian books folder (overrides OBSIDIAN_BOOKS_DIR)
  --dry-run        Preview changes without writing or deleting any files
  -h, --help       Show this help message`);
}

function parseArgs(argv) {
  let source = process.env.OBSIDIAN_BOOKS_DIR ?? '';
  let dryRun = false;

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--dry-run') {
      dryRun = true;
    } else if (arg === '-h' || arg === '--help') {
      printHelp();
      process.exit(0);
    } else if (arg === '--source') {
      const next = argv[i + 1];
      if (!next || next.startsWith('-')) {
        throw new Error('Missing path value after --source.');
      }
      source = next;
      i += 1;
    } else if (arg.startsWith('--source=')) {
      source = arg.slice('--source='.length);
    } else {
      throw new Error(`Unknown argument: ${arg}`);
    }
  }

  return { source: source.trim(), dryRun };
}

function slugify(value) {
  return value
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/['’]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

function splitFrontmatter(rawText) {
  const normalized = rawText.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n');
  const match = normalized.match(/^---[ \t]*\n([\s\S]*?)\n---[ \t]*(?:\n|$)/);
  if (!match) {
    return null;
  }

  return {
    frontmatter: match[1],
    body: normalized.slice(match[0].length),
  };
}

function setScalarFrontmatterField(frontmatter, key, formattedValue) {
  const lineValue = formattedValue === '' ? `${key}:` : `${key}: ${formattedValue}`;
  const pattern = new RegExp(`^(${key}:)[ \\t]*(?:[^\\n]*)$`, 'm');
  if (pattern.test(frontmatter)) {
    return frontmatter.replace(pattern, lineValue);
  }
  return `${frontmatter}\n${lineValue}`;
}

function coalesceNullArrayField(frontmatter, key) {
  const pattern = new RegExp(`^(${key}:)[ \\t]*(?:null|~)?[ \\t]*$`, 'm');
  return frontmatter.replace(pattern, `$1 []`);
}

function stripNotesSection(body) {
  const lines = body.split('\n');
  const kept = [];
  let skippingNotes = false;
  let activeFence = null;

  for (const line of lines) {
    const fenceMatch = line.match(/^ {0,3}(`{3,}|~{3,})/);
    if (fenceMatch) {
      const marker = fenceMatch[1];
      if (!activeFence) {
        activeFence = { char: marker[0], length: marker.length };
      } else if (
        marker[0] === activeFence.char &&
        marker.length >= activeFence.length &&
        line.slice(fenceMatch[0].length).trim() === ''
      ) {
        activeFence = null;
      }
    } else if (!activeFence) {
      if (!skippingNotes && /^ {0,3}##[ \t]+notes(?:[ \t]+#+)?[ \t]*$/i.test(line)) {
        skippingNotes = true;
        continue;
      }
      if (skippingNotes && /^ {0,3}#{1,2}[ \t]+\S/.test(line)) {
        skippingNotes = false;
      }
    }

    if (!skippingNotes) {
      kept.push(line);
    }
  }

  return kept.join('\n').trim();
}

async function findCoversDir(sourceDir, entries) {
  const dirs = entries.filter((entry) => entry.isDirectory() && entry.name.toLowerCase() === 'covers');
  const match = dirs.find((entry) => entry.name === 'Covers')
    ?? dirs.find((entry) => entry.name === 'covers')
    ?? dirs[0];

  if (!match) {
    return { dirPath: null, files: new Map() };
  }

  const dirPath = path.join(sourceDir, match.name);
  const coverEntries = await readdir(dirPath, { withFileTypes: true });
  const files = new Map();

  for (const entry of coverEntries) {
    if (!entry.isFile()) continue;
    const ext = path.extname(entry.name).toLowerCase();
    if (!COVER_EXTENSIONS.includes(ext)) continue;
    files.set(entry.name.toLowerCase(), entry.name);
  }

  return { dirPath, files };
}

function resolveCoverFile(rawCover, baseName, slug, coverFiles) {
  if (typeof rawCover === 'string' && rawCover.trim() !== '') {
    const candidateName = path.posix.basename(rawCover.trim().replace(/\\/g, '/'));
    const exactMatch = coverFiles.get(candidateName.toLowerCase());
    if (exactMatch) {
      return exactMatch;
    }
  }

  const candidateStems = baseName.toLowerCase() === slug
    ? [slug]
    : [baseName.toLowerCase(), slug];

  for (const stem of candidateStems) {
    for (const ext of COVER_EXTENSIONS) {
      const match = coverFiles.get(`${stem}${ext}`);
      if (match) {
        return match;
      }
    }
  }

  return null;
}

async function readDirMap(dirPath) {
  try {
    const entries = await readdir(dirPath, { withFileTypes: true });
    const files = new Map();
    for (const entry of entries) {
      if (entry.isFile()) {
        files.set(entry.name.toLowerCase(), entry.name);
      }
    }
    return files;
  } catch (error) {
    if (error && typeof error === 'object' && 'code' in error && error.code === 'ENOENT') {
      return new Map();
    }
    throw error;
  }
}

async function syncFileMap(dirPath, expectedFiles, shouldPrune, labelPrefix, dryRun) {
  const existingFiles = await readDirMap(dirPath);
  const expectedLower = new Set();
  const counts = { added: 0, updated: 0, unchanged: 0, removed: 0 };

  for (const [fileName, nextBuffer] of [...expectedFiles.entries()].sort(([a], [b]) => a.localeCompare(b))) {
    const lower = fileName.toLowerCase();
    expectedLower.add(lower);

    const existingName = existingFiles.get(lower);
    const targetPath = path.join(dirPath, fileName);

    if (!existingName) {
      counts.added += 1;
      console.log(`  + ${labelPrefix}${fileName}`);
      if (!dryRun) {
        await writeFile(targetPath, nextBuffer);
      }
      continue;
    }

    const existingPath = path.join(dirPath, existingName);
    const currentBuffer = await readFile(existingPath);
    const caseChanged = existingName !== fileName;
    const contentChanged = !currentBuffer.equals(nextBuffer);

    if (!caseChanged && !contentChanged) {
      counts.unchanged += 1;
      continue;
    }

    counts.updated += 1;
    console.log(`  ~ ${labelPrefix}${fileName}${caseChanged ? ` (renamed from ${existingName})` : ''}`);
    if (!dryRun) {
      if (caseChanged) {
        await rename(existingPath, targetPath);
      }
      if (contentChanged) {
        await writeFile(targetPath, nextBuffer);
      }
    }
  }

  for (const [lower, existingName] of [...existingFiles.entries()].sort(([a], [b]) => a.localeCompare(b))) {
    if (expectedLower.has(lower) || !shouldPrune(existingName)) {
      continue;
    }

    counts.removed += 1;
    console.log(`  - ${labelPrefix}${existingName}`);
    if (!dryRun) {
      await unlink(path.join(dirPath, existingName));
    }
  }

  return counts;
}

async function main() {
  const { source, dryRun } = parseArgs(process.argv.slice(2));

  if (!source) {
    console.error(
      'Error: OBSIDIAN_BOOKS_DIR is not set. Add it to .env (see .env.example) or pass --source <path>.'
    );
    process.exit(1);
  }

  const sourceDir = path.resolve(source);
  let sourceStat;
  try {
    sourceStat = await stat(sourceDir);
  } catch {
    console.error(`Error: Source folder does not exist: ${sourceDir}`);
    process.exit(1);
  }

  if (!sourceStat.isDirectory()) {
    console.error(`Error: Source path is not a directory: ${sourceDir}`);
    process.exit(1);
  }

  const entries = await readdir(sourceDir, { withFileTypes: true });
  const { dirPath: sourceCoversDir, files: coverFiles } = await findCoversDir(sourceDir, entries);

  const expectedNotes = new Map();
  const expectedCovers = new Map();
  const slugSources = new Map();
  const warnings = [];
  const fatalErrors = [];
  let skippedCount = 0;

  if (!sourceCoversDir) {
    warnings.push(`No Covers folder found inside ${sourceDir}.`);
  }

  const markdownEntries = entries
    .filter((entry) => entry.isFile() && entry.name.toLowerCase().endsWith('.md'))
    .sort((a, b) => a.name.localeCompare(b.name));

  for (const entry of markdownEntries) {
    const filePath = path.join(sourceDir, entry.name);
    const rawText = await readFile(filePath, 'utf8');

    if (rawText.replace(/^\uFEFF/, '').trimStart().startsWith('<%')) {
      skippedCount += 1;
      continue;
    }

    const parts = splitFrontmatter(rawText);
    if (!parts) {
      skippedCount += 1;
      continue;
    }

    let data;
    try {
      data = parseYaml(parts.frontmatter);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      if (/^share:[ \t]*true(?:[ \t]|#|$)/m.test(parts.frontmatter)) {
        fatalErrors.push(`${entry.name}: invalid YAML in shared note (${message})`);
      } else {
        warnings.push(`${entry.name}: skipped due to invalid YAML (${message})`);
        skippedCount += 1;
      }
      continue;
    }

    if (!data || typeof data !== 'object' || data.share !== true) {
      skippedCount += 1;
      continue;
    }

    const baseName = path.basename(entry.name, path.extname(entry.name));
    const slug = slugify(baseName);
    if (!slug) {
      fatalErrors.push(`${entry.name}: could not derive a valid slug from filename.`);
      continue;
    }

    if (slugSources.has(slug)) {
      fatalErrors.push(
        `Duplicate slug "${slug}" from "${slugSources.get(slug)}" and "${entry.name}".`
      );
      continue;
    }
    slugSources.set(slug, entry.name);

    if (typeof data.title !== 'string' || data.title.trim() === '') {
      warnings.push(`${entry.name}: missing or empty "title" in frontmatter.`);
    }

    if (data.status !== undefined && !VALID_STATUSES.has(data.status)) {
      warnings.push(
        `${entry.name}: invalid status ${JSON.stringify(data.status)} (expected reading, finished, or dnf).`
      );
    }

    let nextFrontmatter = parts.frontmatter;
    for (const key of ARRAY_KEYS) {
      if (Object.hasOwn(data, key) && data[key] === null) {
        nextFrontmatter = coalesceNullArrayField(nextFrontmatter, key);
      }
    }

    const matchedCover = sourceCoversDir
      ? resolveCoverFile(data.cover, baseName, slug, coverFiles)
      : null;

    if (matchedCover && sourceCoversDir) {
      const targetCoverName = `${slug}${path.extname(matchedCover).toLowerCase()}`;
      const expectedCoverValue = `./covers/${targetCoverName}`;
      if (data.cover !== expectedCoverValue) {
        nextFrontmatter = setScalarFrontmatterField(
          nextFrontmatter,
          'cover',
          JSON.stringify(expectedCoverValue)
        );
      }
      const coverBuffer = await readFile(path.join(sourceCoversDir, matchedCover));
      expectedCovers.set(targetCoverName, coverBuffer);
    } else {
      warnings.push(`${entry.name}: no matching cover image found; clearing "cover" in synced copy.`);
      if (data.cover !== null && data.cover !== undefined) {
        nextFrontmatter = setScalarFrontmatterField(nextFrontmatter, 'cover', '');
      }
    }

    const cleanedBody = stripNotesSection(parts.body);
    const output = cleanedBody
      ? `---\n${nextFrontmatter}\n---\n\n${cleanedBody}\n`
      : `---\n${nextFrontmatter}\n---\n`;

    expectedNotes.set(`${slug}.md`, Buffer.from(output, 'utf8'));
  }

  if (fatalErrors.length > 0) {
    console.error('Sync aborted (no files were modified):');
    for (const err of fatalErrors) {
      console.error(`  ! ${err}`);
    }
    process.exit(1);
  }

  console.log(`${dryRun ? '[dry-run] ' : ''}Syncing books from ${sourceDir}`);

  if (!dryRun) {
    await mkdir(TARGET_COVERS_DIR, { recursive: true });
  }

  const noteCounts = await syncFileMap(
    TARGET_DIR,
    expectedNotes,
    (name) => name.toLowerCase().endsWith('.md'),
    '',
    dryRun
  );

  const coverCounts = await syncFileMap(
    TARGET_COVERS_DIR,
    expectedCovers,
    (name) => COVER_EXTENSIONS.includes(path.extname(name).toLowerCase()),
    'covers/',
    dryRun
  );

  if (
    noteCounts.added + noteCounts.updated + noteCounts.removed +
    coverCounts.added + coverCounts.updated + coverCounts.removed === 0
  ) {
    console.log('  Already up to date.');
  }

  console.log(
    `\nNotes:  ${noteCounts.added} added, ${noteCounts.updated} updated, ${noteCounts.unchanged} unchanged, ${noteCounts.removed} removed (${skippedCount} skipped)`
  );
  console.log(
    `Covers: ${coverCounts.added} added, ${coverCounts.updated} updated, ${coverCounts.unchanged} unchanged, ${coverCounts.removed} removed`
  );

  if (warnings.length > 0) {
    console.log('\nWarnings:');
    for (const warning of warnings) {
      console.log(`  ! ${warning}`);
    }
  }
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : String(error));
  process.exit(1);
});
