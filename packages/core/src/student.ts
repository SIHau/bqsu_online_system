/**
 * 學生帳號的判斷：只看學校帳號 @ 前面的學號格式。
 *
 * 板中帳號 @ 前面是學號，前三碼代表入學年（例：310xxx 高三、410xxx 高二、510xxx 高一），每學年要更新一次。
 * 規則放在網站設定，不寫死在程式裡。只有符合學號格式的學校帳號（或登記的機關帳號）能登入。
 */

export interface GradeRule {
  /** 學號開頭，例：310 */
  prefix: string;
  /** 顯示的年級，例：高三 */
  grade: string;
}

export interface StudentFormat {
  /** 學號的格式（正規表示式，比對 @ 前面整段，不分大小寫），例：^[0-9]{6}$ */
  pattern: string;
  /** 依學號開頭算年級；沒有符合的就沒有年級（例：畢業生、轉學生），仍算學生帳號 */
  grades: GradeRule[];
}

/** 板中的預設規則；正式規則在網站設定裡改 */
export const BANQIAO_STUDENT_FORMAT: StudentFormat = {
  pattern: '^[0-9]{6}$',
  grades: [
    { prefix: '310', grade: '高三' },
    { prefix: '410', grade: '高二' },
    { prefix: '510', grade: '高一' },
  ],
};

export interface StudentInfo {
  /** 學號（@ 前面，小寫） */
  studentId: string;
  grade?: string;
}

/** email 是學生帳號就回傳學號與年級，不是就回傳 null。格式寫錯（不是正規表示式）一律當作不符合 */
export function studentOf(email: string | undefined, format: StudentFormat): StudentInfo | null {
  if (!email) return null;
  const local = email.toLowerCase().split('@')[0] ?? '';
  let re: RegExp;
  try {
    re = new RegExp(format.pattern, 'i');
  } catch {
    return null;
  }
  if (!local || !re.test(local)) return null;
  const rule = format.grades.find((g) => g.prefix && local.startsWith(g.prefix.toLowerCase()));
  return rule ? { studentId: local, grade: rule.grade } : { studentId: local };
}

/** 網站設定存進來前的檢查；回傳問題說明，沒問題回傳 null */
export function studentFormatProblem(f: unknown): string | null {
  if (!f || typeof f !== 'object') return '格式不正確';
  const { pattern, grades } = f as Partial<StudentFormat>;
  if (typeof pattern !== 'string' || !pattern.trim() || pattern.length > 200) return '學號格式不能空白';
  try {
    new RegExp(pattern);
  } catch {
    return '學號格式不是有效的正規表示式';
  }
  if (!Array.isArray(grades) || grades.length > 20) return '年級規則不正確';
  for (const g of grades) {
    if (!g || typeof g.prefix !== 'string' || !/^[0-9A-Za-z]{1,10}$/.test(g.prefix)) return '學號開頭只能是英數字';
    if (typeof g.grade !== 'string' || !g.grade.trim() || g.grade.length > 20) return '年級名稱不能空白';
  }
  return null;
}
