import { describe, expect, it } from 'vitest';
import { BANQIAO_STUDENT_FORMAT, studentFormatProblem, studentOf } from './student';

describe('學生帳號判斷', () => {
  it('學號格式符合就是學生，依開頭算年級', () => {
    expect(studentOf('310001@school.edu.tw', BANQIAO_STUDENT_FORMAT)).toEqual({ studentId: '310001', grade: '高三' });
    expect(studentOf('510123@school.edu.tw', BANQIAO_STUDENT_FORMAT)).toEqual({ studentId: '510123', grade: '高一' });
  });
  it('格式符合但開頭沒有規則：仍是學生，沒有年級', () => {
    expect(studentOf('210001@school.edu.tw', BANQIAO_STUDENT_FORMAT)).toEqual({ studentId: '210001' });
  });
  it('不是學號格式（老師、行政帳號）不是學生', () => {
    expect(studentOf('teacher.wang@school.edu.tw', BANQIAO_STUDENT_FORMAT)).toBeNull();
    expect(studentOf('3100011@school.edu.tw', BANQIAO_STUDENT_FORMAT)).toBeNull();
    expect(studentOf(undefined, BANQIAO_STUDENT_FORMAT)).toBeNull();
  });
  it('規則寫錯時一律不符合，存進設定前會被擋', () => {
    expect(studentOf('310001@x', { pattern: '([', grades: [] })).toBeNull();
    expect(studentFormatProblem({ pattern: '([', grades: [] })).toMatch(/正規表示式/);
    expect(studentFormatProblem({ pattern: '^[0-9]{6}$', grades: [{ prefix: '3-1', grade: '高三' }] })).toMatch(/英數字/);
    expect(studentFormatProblem(BANQIAO_STUDENT_FORMAT)).toBeNull();
  });
});
