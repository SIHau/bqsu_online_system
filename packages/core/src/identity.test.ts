import { beforeAll, describe, expect, it } from 'vitest';
import policyJson from '../../../templates/banqiao-2026-10.json';
import {
  appendGovEvent,
  addBinding,
  createBinding,
  createGenesis,
  deriveGovernance,
  deviceKeyNonce,
  generateKeyPair,
  googleActor,
  localActorOf,
  rolesAt,
} from './index';
import type { IdentityTrust, KeyPair, Ledger, Policy } from './index';
import { fakeGoogleIssuer } from './testing';

const CLIENT = 'test-client.apps.googleusercontent.com';
const policy: Policy = { ...(policyJson as Policy), identity: { google: { clientIds: [CLIENT], hostedDomains: ['school.example.edu.tw'] } } };
const T = (h: number) => `2026-10-14T${String(h).padStart(2, '0')}:00:00+08:00`;
const TERM = '2027-07-31T23:59:59+08:00';

let google: Awaited<ReturnType<typeof fakeGoogleIssuer>>;
let trust: IdentityTrust;

/** 模擬一位學生在一台裝置上用學校 Google 帳號登入 */
async function student(sub: string, claims: Record<string, unknown> = {}) {
  const key = generateKeyPair();
  const idToken = await google.sign({
    iss: 'https://accounts.google.com',
    aud: CLIENT,
    sub,
    email: `${sub}@school.example.edu.tw`,
    email_verified: true,
    hd: 'school.example.edu.tw',
    nonce: deviceKeyNonce(key.id),
    iat: 1791950000,
    exp: 1791953600,
    ...claims,
  });
  const actor = googleActor(sub);
  return { key, actor, bind: createBinding(idToken, actor, key, T(7)) };
}

beforeAll(async () => {
  google = await fakeGoogleIssuer();
  trust = { googleKeys: [google.jwk] };
});

function ledgerFor(people: Array<{ key: KeyPair; actor: string; bind: ReturnType<typeof createBinding> }>): Ledger {
  const [president, speaker, convener, chair] = people;
  let l = createGenesis(
    policy,
    [
      { office: 'student-union/president', person: president.actor, until: TERM },
      { office: 'council/speaker', person: speaker.actor, until: TERM },
      { office: 'tribunal/convener', person: convener.actor, until: TERM },
      { office: 'election-commission/chair', person: chair.actor, until: TERM },
    ],
    president.actor,
    president.key,
    T(8),
  );
  for (const p of people) l = addBinding(l, p.bind);
  for (const p of [speaker, convener, chair]) l = appendGovEvent(l, { type: 'gov.endorse', actor: p.actor, claimedAt: T(9) }, p.key);
  return l;
}

describe('學校 Google 帳號綁定', () => {
  it('Google 背書的裝置鑰可以代表學校帳號，帳本照常生效', async () => {
    const people = await Promise.all(['p1', 'p2', 'p3', 'p4'].map((s) => student(s)));
    const d = deriveGovernance(ledgerFor(people), trust);
    expect(d.events.filter((c) => !c.valid)).toEqual([]);
    expect(d.active).toBe(true);
    expect(d.bindings.get(people[0].actor)?.claims.email).toBe('p1@school.example.edu.tw');
    expect(rolesAt(d, people[0].actor, T(10)).map((r) => r.office)).toEqual(['student-union/president']);
  });

  it('沒有信任的 Google 公鑰時，學校帳號一律無法確認', async () => {
    const people = await Promise.all(['p1', 'p2', 'p3', 'p4'].map((s) => student(s)));
    const d = deriveGovernance(ledgerFor(people));
    expect(d.active).toBe(false);
    expect(d.events.find((c) => c.event.type === 'gov.bind')?.problem).toMatch('還沒確認過簽發這份 id_token 的 Google 金鑰');
  });

  it('自己簽的假 token、別的用戶端、非學校網域、nonce 不符都不接受', async () => {
    const cases: Array<[Record<string, unknown>, string]> = [
      [{ aud: 'other-app' }, 'aud 不符'],
      [{ hd: undefined, email: 'x@gmail.com' }, '不是學校網域的帳號'],
      [{ nonce: deviceKeyNonce(generateKeyPair().id) }, 'nonce 不符'],
      [{ iss: 'https://evil.example' }, '不是 Google 簽發的'],
    ];
    for (const [claims, problem] of cases) {
      const s = await student('px', claims);
      const d = deriveGovernance({ policy, events: [s.bind] }, trust);
      expect(d.events[0].problem).toMatch(problem);
    }
    const impostor = await fakeGoogleIssuer();
    const key = generateKeyPair();
    const forged = await impostor.sign(
      { iss: 'https://accounts.google.com', aud: CLIENT, sub: 'p1', hd: 'school.example.edu.tw', nonce: deviceKeyNonce(key.id) },
      { alg: 'RS256', kid: google.jwk.kid },
    );
    const d = deriveGovernance({ policy, events: [createBinding(forged, googleActor('p1'), key, T(7))] }, trust);
    expect(d.events[0].problem).toBe('id_token 的 Google 簽章無效');
  });

  it('設定了學校帳號登入的 Policy，職位不能由裝置身分碼擔任', async () => {
    const people = await Promise.all(['p1', 'p2', 'p3', 'p4'].map((s) => student(s)));
    const local = generateKeyPair();
    const localActor = localActorOf(local.id);
    let l = appendGovEvent(ledgerFor(people), { type: 'gov.appoint', actor: people[0].actor, claimedAt: T(10), body: { office: 'student-union/clerk', person: localActor } }, people[0].key);
    expect(deriveGovernance(l, trust).events.at(-1)?.problem).toBe('學生會收發文承辦人必須由學校 Google 帳號擔任，不能用裝置身分碼');
    l = createGenesis(policy, [{ office: 'student-union/president', person: localActor, until: TERM }], localActor, local, T(8));
    expect(deriveGovernance(l, trust).events[0].problem).toBe('學生會會長必須由學校 Google 帳號擔任，不能用裝置身分碼');
  });

  it('偷到別人的 id_token 也沒用：token 只綁原本那把裝置鑰', async () => {
    const victim = await student('victim');
    const thief = generateKeyPair();
    const stolen = createBinding(String(victim.bind.body.idToken), victim.actor, thief, T(7));
    const d = deriveGovernance({ policy, events: [stolen] }, trust);
    expect(d.events[0].problem).toMatch('nonce 不符');
  });

});
