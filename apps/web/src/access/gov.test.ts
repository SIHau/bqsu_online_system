import { describe, expect, it } from 'vitest';
import { fetchRoles } from './gov';

describe('向伺服器問職位', () => {
  it('把伺服器的職位轉成外殼用的格式', async () => {
    const fake = (async () =>
      new Response(JSON.stringify({ roles: { active: true, tester: false, admin: false, offices: [{ office: 'council/speaker', label: '學生議會議長', organ: 'council', powers: ['meeting.convene'] }] } }))) as unknown as typeof fetch;
    expect(await fetchRoles('t', fake)).toEqual({ active: true, tester: false, admin: false, offices: [{ id: 'council/speaker', label: '學生議會議長', organ: 'council', caretaker: false, powers: ['meeting.convene'] }] });
  });
  it('問不到時回 undefined（外殼當作還沒啟用）', async () => {
    expect(await fetchRoles('t', (async () => new Response('{}', { status: 401 })) as unknown as typeof fetch)).toBeUndefined();
    expect(await fetchRoles('t', (async () => { throw new Error('offline'); }) as unknown as typeof fetch)).toBeUndefined();
  });
});
