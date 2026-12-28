import { BANQIAO_STUDENT_FORMAT, studentFormatProblem } from './student';
import type { StudentFormat } from './student';

/**
 * 網站設定：網站標題、開放功能、學號格式。存在伺服器，由中央管理改（使用者 2026-12-25：網站設定暫不需要首長背書）。
 * 誰能改：網站啟用後是管理員與測試人員；還沒啟用時是部署設定指定、可以發起啟用的帳號。每次修改都寫進紀錄。
 * 服務網址不在這裡：只從部署設定來，不能從網頁改（使用者 2026-12-24）。
 */

/** 要等「開放功能」打開的系統。之後搬過來的系統各加一筆 */
export const FEATURES: ReadonlyArray<{ id: string; label: string; hint: string }> = [
  { id: 'people', label: '人事', hint: '名冊、任免、機關與職位、人事紀錄' },
  { id: 'council', label: '議事', hint: '議員名單、會議、手機投票與投影畫面' },
];

export const DEFAULT_SITE_TITLE = '板橋高中學聯會數位系統';

export interface SiteSettings {
  /** 空白表示用部署設定的標題（沒有部署設定時是預設標題） */
  title: string;
  /** 打開的功能代號 */
  open: string[];
  studentFormat: StudentFormat;
}

export const DEFAULT_SITE: SiteSettings = { title: '', open: [], studentFormat: BANQIAO_STUDENT_FORMAT };

export const SITE_RECORD_TYPES = ['site.title.set', 'site.features.set', 'site.student.set'] as const;
export type SiteRecordType = (typeof SITE_RECORD_TYPES)[number];

export const SITE_RECORD_LABELS: Record<SiteRecordType, string> = {
  'site.title.set': '改網站標題',
  'site.features.set': '改開放功能',
  'site.student.set': '改學號格式',
};

/** 修改內容有沒有問題；沒問題回傳 null */
export function siteProblem(type: SiteRecordType, body: Record<string, unknown>): string | null {
  switch (type) {
    case 'site.title.set': {
      if (typeof body.title !== 'string') return '格式不正確';
      return body.title.trim().length > 40 ? '網站標題最多 40 字' : null;
    }
    case 'site.features.set': {
      if (!Array.isArray(body.open) || body.open.some((f) => typeof f !== 'string')) return '格式不正確';
      const unknown = (body.open as string[]).find((f) => !FEATURES.some((x) => x.id === f));
      return unknown ? `不認得的功能：${unknown}` : null;
    }
    case 'site.student.set':
      return studentFormatProblem(body.studentFormat);
  }
}

export function applySite(s: SiteSettings, type: SiteRecordType, body: Record<string, unknown>): SiteSettings {
  switch (type) {
    case 'site.title.set':
      return { ...s, title: String(body.title).trim() };
    case 'site.features.set':
      return { ...s, open: FEATURES.map((f) => f.id).filter((id) => (body.open as string[]).includes(id)) };
    case 'site.student.set': {
      const f = body.studentFormat as StudentFormat;
      return { ...s, studentFormat: { pattern: f.pattern.trim(), grades: f.grades.map((g) => ({ prefix: g.prefix.trim(), grade: g.grade.trim() })) } };
    }
  }
}
