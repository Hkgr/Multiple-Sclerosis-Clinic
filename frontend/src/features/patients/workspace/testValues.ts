import { z } from 'zod'
import type { DiagnosticTestRule } from '../../lookups/api'
import { emptyTestValues, testIssues, type DiagnosticTestValues } from '../registration/patientValues'
import type { DiagnosticTestRecord } from './api'

/** نموذج فحص واحد في تبويب الفحوص: نوع الفحص، وقيمه بالمسار نفسه الذي تستخدمه بطاقة التسجيل (tests.<code>.*) */
export type TestFormValues = { test_type: string; tests: Record<string, DiagnosticTestValues> }

const text = (value: string | number | null | undefined) => (value === null || value === undefined ? '' : String(value))

/** سجل محفوظ ← قيم النموذج كما هي، دون تحويل أو تقريب */
export function valuesFromTest(record: DiagnosticTestRecord): DiagnosticTestValues {
  return {
    result: text(record.result),
    method: text(record.method),
    test_date: text(record.test_date),
    kflc_index: text(record.kflc_index),
    rnfl_right_um: text(record.rnfl_right_um),
    rnfl_left_um: text(record.rnfl_left_um),
    notes: text(record.notes),
  }
}

export function emptyTestForm(rules: DiagnosticTestRule[], testType = ''): TestFormValues {
  return { test_type: testType, tests: Object.fromEntries(rules.map((rule) => [rule.code, emptyTestValues()])) }
}

/** قواعد التسجيل نفسها، والنتيجة أو القيمة مطلوبة لأن السجل يُحفظ وحده */
export function testFormSchema(rules: DiagnosticTestRule[]) {
  return z.custom<TestFormValues>().superRefine((values, context) => {
    const rule = rules.find((candidate) => candidate.code === values.test_type)
    if (!rule) {
      context.addIssue({ code: 'custom', path: ['test_type'], message: 'اختر الفحص.' })
      return
    }
    for (const issue of testIssues(values.tests[rule.code] ?? emptyTestValues(), rule, true)) {
      context.addIssue({ code: 'custom', path: ['tests', rule.code, issue.field], message: issue.message })
    }
  })
}

/**
 * سجل سابق لهذا الفحص نتيجته من النتائج التي تمنع إعادته (قاعدة الخادم no_repeat_when)، إن وُجد.
 * except: السجل الذي يُصحَّح الآن لا يُحسب.
 */
export function blockingResult(tests: DiagnosticTestRecord[], rule: DiagnosticTestRule, except?: number): DiagnosticTestRecord | null {
  return tests.find((test) => test.id !== except && test.test_type === rule.code && test.result !== null && test.result !== undefined && rule.no_repeat_when.includes(test.result)) ?? null
}
