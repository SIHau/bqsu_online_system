import { describe, expect, it } from 'vitest';
import { canonicalize } from './jcs';
import { generateKeyPair, signText, verifyText } from './keys';
import { eventId, signEvent, verifyEventSignature, verifyWitness, witnessEvent } from './event';
import type { SignedEvent } from './event';
import { orderEvents } from './order';

const sender = generateKeyPair();
const clerk = generateKeyPair();
const relay = generateKeyPair();

function sent(): SignedEvent {
  return signEvent(
    { type: 'doc.sent', subject: 'doc:test', actor: 'person:google:speaker', claimedAt: '2026-10-14T09:00:00+08:00', prev: [], body: {} },
    sender,
  );
}
describe('JCS（RFC 8785）', () => {
  it('matches the RFC example', () => {
    const input = JSON.parse('{"numbers":[333333333.33333329,1E30,4.50,2e-3,0.000000000000000000000000001],"string":"\\u20ac$\\u000F\\u000aA\'\\u0042\\u0022\\u005c\\\\\\"\\/","literals":[null,true,false]}');
    expect(canonicalize(input)).toBe('{"literals":[null,true,false],"numbers":[333333333.3333333,1e+30,4.5,0.002,1e-27],"string":"€$\\u000f\\nA\'B\\"\\\\\\\\\\"/"}');
  });
  it('sorts keys by UTF-16 code units and rejects non-JSON values', () => {
    expect(canonicalize({ b: 1, a: { d: [1, 'x'], c: null }, 中: true, A: undefined })).toBe('{"a":{"c":null,"d":[1,"x"]},"b":1,"中":true}');
    expect(() => canonicalize({ x: NaN })).toThrow();
    expect(() => canonicalize(new Date())).toThrow();
  });
});

describe('簽章', () => {
  it('verifies, rejects tampering and separates purposes', () => {
    const sig = signText('studentgov/event/v1', 'hello', sender);
    expect(verifyText('studentgov/event/v1', 'hello', sig, sender.id)).toBe(true);
    expect(verifyText('studentgov/event/v1', 'hello!', sig, sender.id)).toBe(false);
    expect(verifyText('studentgov/witness/v1', 'hello', sig, sender.id)).toBe(false);
    expect(verifyText('studentgov/event/v1', 'hello', sig, clerk.id)).toBe(false);
  });
  it('keeps event ids stable when a witness is added', () => {
    const e = sent();
    const w = witnessEvent(e, 'relay:studentgov', relay, '2026-10-14T01:00:05Z');
    expect(eventId(w)).toBe(eventId(e));
    expect(verifyEventSignature(w)).toBe(true);
    expect(verifyWitness(w)).toBe(true);
    expect(verifyWitness({ ...w, witness: { ...w.witness!, at: '2026-10-13T00:00:00Z' } })).toBe(false);
    expect(verifyEventSignature({ ...e, claimedAt: '2026-10-15T00:00:00Z' })).toBe(false);
  });
});


describe('事件排序', () => {
  it('依 prev 鏈結排序，到達順序不影響結果', () => {
    const a = sent();
    const b = signEvent({ type: 'doc.received', subject: 'doc:test', actor: 'person:google:clerk', claimedAt: '2026-10-14T01:00:00Z', prev: [eventId(a)], body: {} }, clerk);
    const forward = orderEvents(new Map([[eventId(a), a], [eventId(b), b]]));
    const backward = orderEvents(new Map([[eventId(b), b], [eventId(a), a]]));
    expect(forward).toEqual([eventId(a), eventId(b)]);
    expect(backward).toEqual(forward);
  });
});
