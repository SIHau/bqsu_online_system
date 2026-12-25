import { describe, expect, it } from 'vitest';
import { PUBLIC_ACCESS, accessOf } from '../access/access';
import { gateOf, hrefOf, matchRoute, navItems } from './routes';
import type { RouteDef } from './routes';

const routes: RouteDef[] = [
  { id: 'home', path: '', title: '首頁', nav: { label: '首頁', icon: 'home' }, audience: 'public' },
  { id: 'notices', path: 'notices', title: '公告', nav: { label: '公告', icon: 'doc' }, audience: 'public', feature: 'notices' },
  { id: 'laws', path: 'laws', title: '法規查詢', nav: { label: '法規查詢', icon: 'doc' }, audience: 'public' },
  { id: 'docs', path: 'docs', title: '公文', nav: { label: '公文', icon: 'doc' }, audience: 'member', feature: 'docs' },
  { id: 'council', path: 'council', title: '議事', nav: { label: '議事', icon: 'doc' }, audience: 'member' },
  { id: 'election', path: 'election', title: '選舉', nav: { label: '選舉', icon: 'doc' }, audience: 'public' },
  { id: 'admin', path: 'admin', title: '中央管理', nav: { label: '中央管理', icon: 'gear' }, audience: 'staff' },
  { id: 'vote', path: 'vote', title: '投票', audience: 'member', chrome: 'bare' },
];
const me = { actor: 'person:google:1' };
const member = accessOf(me, { active: true, offices: [], tester: false, admin: false });
const officer = accessOf(me, { active: true, offices: [{ id: 'o', label: '秘書長', organ: 'council', caretaker: false, powers: [] }], tester: false, admin: false });
const tester = accessOf(me, { active: true, offices: [], tester: true, admin: false });

describe('路由表', () => {
  it('依網址第一段找頁面，其餘段落交給頁面', () => {
    expect(matchRoute('/', routes).route?.id).toBe('home');
    expect(matchRoute('/vote/AB12', routes)).toMatchObject({ route: { id: 'vote' }, rest: ['AB12'] });
    expect(matchRoute('/docs/%E5%87%BD', routes).rest).toEqual(['函']);
    expect(matchRoute('/nope', routes).route).toBeNull();
    expect(hrefOf(routes[3], ['函 1'])).toBe('/docs/%E5%87%BD%201');
    expect(hrefOf(routes[0])).toBe('/');
  });
  it('沒登入要登入；幹部頁不給一般會員', () => {
    expect(gateOf(routes[4], PUBLIC_ACCESS, [])).toBe('login');
    expect(gateOf(routes[6], member, [])).toBe('forbidden');
    expect(gateOf(routes[6], officer, [])).toBe('ok');
  });
  it('還沒開放的功能：對所有人（含幹部）當作沒有，只有測試人員能用', () => {
    expect(gateOf(routes[1], PUBLIC_ACCESS, [])).toBe('hidden');
    expect(gateOf(routes[3], officer, [])).toBe('hidden');
    expect(gateOf(routes[3], tester, [])).toBe('ok');
    expect(gateOf(routes[1], PUBLIC_ACCESS, ['notices'])).toBe('ok');
  });
  it('選單：預設主選單是首頁、公告、陳情、法規查詢，沒有的略過；其他放更多；看不到的不出現', () => {
    const items = navItems(member, ['notices'], 'home', undefined, routes);
    expect(items.map((i) => [i.id, i.place])).toEqual([
      ['home', 'main'],
      ['notices', 'main'],
      ['laws', 'main'],
      ['council', 'more'],
      ['election', 'more'],
    ]);
    expect(navItems(PUBLIC_ACCESS, [], 'home', undefined, routes).map((i) => i.id)).toEqual(['home', 'laws', 'council', 'election']);
    const t = navItems(tester, [], 'home', undefined, routes);
    expect(t.find((i) => i.id === 'docs')).toMatchObject({ testing: true });
  });
  it('自訂主選單：照使用者的順序，最多 4 個', () => {
    const items = navItems(member, ['notices'], undefined, ['election', 'council', 'home', 'laws', 'notices'], routes);
    expect(items.filter((i) => i.place === 'main').map((i) => i.id)).toEqual(['election', 'council', 'home', 'laws']);
    expect(items.filter((i) => i.place === 'more').map((i) => i.id)).toEqual(['notices']);
  });
});
