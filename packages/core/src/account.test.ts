import { beforeAll, describe, expect, it } from 'vitest';
import policyJson from '../../../templates/banqiao-2026-10.json';
import { appendGovEvent, createBinding, createGenesis, deriveGovernance, rolesAt } from './governance';
import { generateKeyPair } from './keys';
import type { KeyPair } from './keys';
import { deviceKeyNonce, googleActor } from './identity';
import { TESTER_OFFICE, policyProblems, withTesting } from './policy';
import type { Office, Policy } from './policy';
import type { RsaJwk } from './rsa';
import { fakeGoogleIssuer } from './testing';

const CLIENT = 'test-client.apps.googleusercontent.com';
const DOMAIN = 'school.example.edu.tw';
const ACCOUNT = 'council.example@gmail.com';
const base: Policy = withTesting({ ...(policyJson as Policy), identity: { google: { clientIds: [CLIENT], hostedDomains: [DOMAIN] } } }, '2026-12-31T00:00:00+08:00');
const accountOffice: Office = { id: 'council/account', organ: 'council', name: '機關帳號', powers: ['doc.send', 'doc.receive'], appointBy: [], account: ACCOUNT };
const T = (m: number) => new Date(Date.parse('2026-10-16T10:00:00+08:00') + m * 60_000).toISOString();

let google: Awaited<ReturnType<typeof fakeGoogleIssuer>>;
let keys: RsaJwk[];
type Person = { key: KeyPair; actor: string; bind: ReturnType<typeof createBinding> };

async function person(sub: string, email: string, hd?: string): Promise<Person> {
  const key = generateKeyPair();
  const idToken = await google.sign({ iss: 'https://accounts.google.com', aud: CLIENT, sub, email, email_verified: true, ...(hd ? { hd } : {}), nonce: deviceKeyNonce(key.id) });
  const actor = googleActor(sub);
  return { key, actor, bind: createBinding(idToken, actor, key, T(0)) };
}

let tester: Person;
let organ: Person;
let outsider: Person;
beforeAll(async () => {
  google = await fakeGoogleIssuer();
  keys = [google.jwk];
  tester = await person('tester', `tester@${DOMAIN}`, DOMAIN);
  organ = await person('organ', ACCOUNT);
  outsider = await person('outsider', 'someone@gmail.com');
});

const ledgerWith = (policy: Policy) => {
  const l = createGenesis(policy, [{ office: TESTER_OFFICE, person: tester.actor }], tester.actor, tester.key, T(1));
  return { ...l, events: [tester.bind, organ.bind, outsider.bind, ...l.events] };
};

describe('機關帳號', () => {
  it('Policy 裡的機關帳號登入就擔任，不用任命；其他學校網域以外的帳號仍不收', () => {
    const d = deriveGovernance(ledgerWith({ ...base, offices: [...base.offices, accountOffice] }), { googleKeys: keys });
    expect(d.bindings.has(organ.actor)).toBe(true);
    expect(d.bindings.has(outsider.actor)).toBe(false);
    expect(rolesAt(d, organ.actor, T(5)).map((r) => r.office)).toEqual(['council/account']);
  });

  it('啟用後用職務更動新增、換掉機關帳號', () => {
    let l = ledgerWith(base);
    l = appendGovEvent(l, { type: 'gov.amend', actor: tester.actor, claimedAt: T(2), body: { op: 'office', office: accountOffice as never } }, tester.key);
    let d = deriveGovernance(l, { googleKeys: keys });
    expect(d.events.at(-1)?.valid).toBe(true);
    expect(rolesAt(d, organ.actor, T(5)).map((r) => r.office)).toEqual(['council/account']);
    // 不能用任命的
    const bad = appendGovEvent(l, { type: 'gov.appoint', actor: tester.actor, claimedAt: T(3), body: { office: 'council/account', person: tester.actor } }, tester.key);
    expect(deriveGovernance(bad, { googleKeys: keys }).events.at(-1)?.problem).toMatch('機關帳號');
    // 換成別的 email：原本的帳號卸任
    l = appendGovEvent(l, { type: 'gov.amend', actor: tester.actor, claimedAt: T(4), body: { op: 'office', office: { ...accountOffice, account: 'new@gmail.com' } as never } }, tester.key);
    d = deriveGovernance(l, { googleKeys: keys });
    expect(rolesAt(d, organ.actor, T(5))).toEqual([]);
  });

  it('Policy 檢查', () => {
    expect(policyProblems({ ...base, offices: [...base.offices, { ...accountOffice, account: 'Bad' }] })).toContainEqual(expect.stringContaining('email'));
    expect(policyProblems({ ...base, offices: [...base.offices, accountOffice, { ...accountOffice, id: 'council/account2' }] })).toContainEqual(expect.stringContaining('重複'));
  });
});
