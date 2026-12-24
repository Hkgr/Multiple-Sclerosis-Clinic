import { z } from 'zod'
import { getParsed } from '../../lib/request'

/* الأشكال كما في docs/api: نتحقق فقط من الحقول التي تعرضها اللوحة. */

const appointmentSchema = z.object({
  id: z.number(),
  appointment_date: z.string(),
  appointment_time: z.string().nullable(),
  appointment_type: z.string(),
  visit_type: z.string().nullable(),
  status: z.string(),
  patient: z.object({
    id: z.number(),
    code: z.string(),
    full_name: z.string(),
    diagnosis: z
      .object({ diagnosis: z.string(), diagnosis_other: z.string().nullable(), phenotype: z.string().nullable() })
      .nullable(),
    edss: z.number().nullable(),
    edss_change: z.number().nullable(),
    treatment: z.string().nullable(),
  }),
})

const appointmentsSchema = z.object({ data: z.array(appointmentSchema) })

export const ALERT_LEVELS = ['critical', 'warning', 'info'] as const
export type AlertLevel = (typeof ALERT_LEVELS)[number]

const alertsSummarySchema = z.object({
  data: z.object({
    open: z.number(),
    unread: z.number(),
    levels: z.object({ critical: z.number(), warning: z.number(), info: z.number() }),
    rules: z.array(z.object({ rule: z.string(), level: z.enum(ALERT_LEVELS), count: z.number() })),
  }),
})

const patientsPageSchema = z.object({ meta: z.object({ total: z.number() }) })

export type Appointment = z.infer<typeof appointmentSchema>
export type AlertsSummary = z.infer<typeof alertsSummarySchema>['data']

/** بلا فلاتر = مواعيد اليوم بتوقيت دمشق، مرتبة بالوقت. */
export async function fetchTodayAppointments(): Promise<Appointment[]> {
  return (await getParsed('/appointments', appointmentsSchema)).data
}

export async function fetchAlertsSummary(): Promise<AlertsSummary> {
  return (await getParsed('/alerts/summary', alertsSummarySchema)).data
}

/** العدد الكلي فقط: صفحة من سجل واحد تكفي لقراءة meta.total. */
export async function fetchPatientsTotal(): Promise<number> {
  return (await getParsed('/patients', patientsPageSchema, { params: { per_page: 1 } })).meta.total
}
