import { describe, expect, it } from 'vitest';
import { applyMissingTrailers, areaFor, classifyCommit, countBlame, isCounted, type AiAuthor } from './ai-stats';

const authors: AiAuthor[] = [
  {
    id: 'claude-opus-5-5',
    name: 'Claude Opus 5.5',
    vendor: 'Anthropic',
    tool: 'Claude Code',
    trailer: 'Claude Opus 5.5 <noreply@anthropic.com>',
  },
];

describe('classifyCommit', () => {
  it('recognizes a listed AI co-author, ignoring case and spacing', () => {
    const msg = 'Add viewer\n\nco-authored-by:   claude opus 5.5   <noreply@anthropic.com>\n';
    expect(classifyCommit(msg, authors)).toMatchObject({ kind: 'ai', id: 'claude-opus-5-5' });
  });

  it('flags an AI that is not in the list as unlisted', () => {
    const msg = 'Fix\n\nCo-Authored-By: Claude Sonnet 5.5 <noreply@anthropic.com>';
    expect(classifyCommit(msg, authors)).toMatchObject({ kind: 'ai', id: 'unlisted' });
  });

  it('treats human co-authors as human', () => {
    const msg = 'Pair work\n\nCo-Authored-By: Alex Example <alex@example.com>';
    expect(classifyCommit(msg, authors)).toEqual({ kind: 'human' });
  });

  it('recognizes the template commit', () => {
    expect(classifyCommit('Starter\n\nTemplate: create-tauri-app 4.7.5', authors)).toEqual({ kind: 'template' });
  });

  it('plain commits are human', () => {
    expect(classifyCommit('Tweak colours', authors)).toEqual({ kind: 'human' });
  });
});

describe('countBlame', () => {
  it('counts non-blank lines per commit', () => {
    const a = 'a'.repeat(40);
    const b = 'b'.repeat(40);
    const porcelain = [
      `${a} 1 1 2`, 'author X', '\tline one',
      `${a} 2 2`, 'author X', '\t   ',
      `${b} 1 3 1`, 'author Y', '\tline three',
      '',
    ].join('\n');
    expect(countBlame(porcelain)).toEqual(new Map([[a, 1], [b, 1]]));
  });
});

describe('isCounted / areaFor', () => {
  it('excludes lockfiles, generated files and binaries', () => {
    expect(isCounted('package-lock.json')).toBe(false);
    expect(isCounted('src-tauri/Cargo.lock')).toBe(false);
    expect(isCounted('src-tauri/icons/icon.png')).toBe(false);
    expect(isCounted('src/lib/about/stats.json')).toBe(false);
    expect(isCounted('static/favicon.png')).toBe(false);
  });

  it('counts hand-written source and docs', () => {
    expect(isCounted('src/lib/Viewer.svelte')).toBe(true);
    expect(isCounted('src-tauri/src/lib.rs')).toBe(true);
    expect(isCounted('PLAN.md')).toBe(true);
  });

  it('groups files into areas', () => {
    expect(areaFor('src/lib/pdf/engine.ts')).toBe('PDF engine');
    expect(areaFor('src/lib/pdf/coords.test.ts')).toBe('Tests');
    expect(areaFor('src-tauri/src/lib.rs')).toBe('Rust shell');
    expect(areaFor('README.md')).toBe('Docs');
    expect(areaFor('src/routes/+page.svelte')).toBe('Interface');
  });
});

describe('applyMissingTrailers', () => {
  const sha = (c: string) => c.repeat(40);
  const owners = () =>
    new Map<string, ReturnType<typeof classifyCommit>>([
      [sha('a'), { kind: 'human' }],
      [sha('b'), { kind: 'template' }],
      [sha('c'), { kind: 'ai', id: 'unlisted', trailer: 'Some AI <x@openai.com>' }],
    ]);

  it('gives a listed commit without a trailer to its AI', () => {
    const o = owners();
    expect(applyMissingTrailers(o, [{ commit: sha('a'), author: 'claude-opus-5-5' }], authors)).toEqual([]);
    expect(o.get(sha('a'))).toEqual({ kind: 'ai', id: 'claude-opus-5-5' });
  });

  it('never overrides a real trailer or the template', () => {
    const o = owners();
    applyMissingTrailers(o, [{ commit: sha('b'), author: 'claude-opus-5-5' }, { commit: sha('c'), author: 'claude-opus-5-5' }], authors);
    expect(o.get(sha('b'))).toEqual({ kind: 'template' });
    expect(o.get(sha('c'))?.kind).toBe('ai');
    expect((o.get(sha('c')) as { id: string }).id).toBe('unlisted');
  });

  it('reports short SHAs and unknown authors instead of applying them', () => {
    const o = owners();
    const problems = applyMissingTrailers(o, [{ commit: 'aaaaaaa', author: 'claude-opus-5-5' }, { commit: sha('a'), author: 'nobody' }], authors);
    expect(problems).toHaveLength(2);
    expect(o.get(sha('a'))).toEqual({ kind: 'human' });
  });
});
