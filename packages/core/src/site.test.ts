import { describe, expect, it } from 'vitest';
import { DEFAULT_SITE, applySite, siteProblem } from './site';

describe('網站設定', () => {
  it('標題最多 40 字，前後空白去掉', () => {
    expect(siteProblem('site.title.set', { title: 'x'.repeat(41) })).toContain('40');
    expect(applySite(DEFAULT_SITE, 'site.title.set', { title: '  板中學聯會 ' }).title).toBe('板中學聯會');
  });
  it('開放功能只收認得的代號，順序照功能表', () => {
    expect(siteProblem('site.features.set', { open: ['nope'] })).toContain('nope');
    expect(siteProblem('site.features.set', { open: ['council'] })).toBeNull();
    expect(applySite(DEFAULT_SITE, 'site.features.set', { open: ['council', 'council'] }).open).toEqual(['council']);
  });
  it('學號格式要是有效的正規表示式', () => {
    expect(siteProblem('site.student.set', { studentFormat: { pattern: '(', grades: [] } })).toContain('正規表示式');
    const next = applySite(DEFAULT_SITE, 'site.student.set', { studentFormat: { pattern: '^[0-9]{6}$', grades: [{ prefix: '610', grade: '高一' }] } });
    expect(next.studentFormat.grades).toEqual([{ prefix: '610', grade: '高一' }]);
  });
});
