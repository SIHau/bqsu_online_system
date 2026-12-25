import { describe, expect, it } from 'vitest';
import { accessOf } from './access';
import type { RolesSummary } from './access';

const me = { actor: 'person:google:1', email: 'a@school.edu.tw', name: '王小明' };
const roles = (over: Partial<RolesSummary> = {}): RolesSummary => ({ active: true, offices: [], tester: false, admin: false, ...over });
const clerk = { id: 'student-union/clerk', label: '學生會收發文承辦人', organ: 'student-union', caretaker: false, powers: ['doc.send' as const, 'doc.receive' as const] };

describe('我的身分與權限', () => {
  it('沒登入是訪客，什麼都不能做', () => {
    const a = accessOf(undefined, roles());
    expect(a.standing).toBe('public');
    expect(a.can('doc.send')).toBe(false);
    expect(a.staff).toBe(false);
  });
  it('還沒啟用時，登入的人都能進中央管理', () => {
    const a = accessOf(me, undefined);
    expect(a).toMatchObject({ standing: 'member', active: false, staff: true });
  });
  it('啟用後沒有職位是會員', () => {
    const a = accessOf(me, roles());
    expect(a).toMatchObject({ standing: 'member', staff: false });
    expect(a.can('doc.send')).toBe(false);
  });
  it('有職位是幹部，權限依職位與機關', () => {
    const a = accessOf(me, roles({ offices: [clerk] }));
    expect(a.standing).toBe('staff');
    expect(a.can('doc.send')).toBe(true);
    expect(a.can('doc.send', 'student-union')).toBe(true);
    expect(a.can('doc.send', 'council')).toBe(false);
    expect(a.can('personnel.manage')).toBe(false);
  });
  it('看守中的職位只剩看守權限', () => {
    const a = accessOf(me, roles({ offices: [{ ...clerk, caretaker: true, powers: [] }] }));
    expect(a.can('doc.send')).toBe(false);
  });
  it('測試人員、管理員有所有權限', () => {
    expect(accessOf(me, roles({ tester: true })).can('personnel.manage', 'council')).toBe(true);
    expect(accessOf(me, roles({ admin: true })).standing).toBe('admin');
  });
});
