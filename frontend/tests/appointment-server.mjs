// خادم مواعيد مُحاكى بقواعد الخادم الحقيقي (AppointmentController و AppointmentRequest):
// بلا فلاتر = اليوم، حد 62 يوماً، الترتيب بالتاريخ ثم الوقت (بلا وقت آخراً)، رفض الموعد النشط المكرر،
// 409 للموعد الذي تم بزيارة أو تسريبة، والموعد القادم مجدول أو ملغى فقط. كل البيانات اصطناعية.

export const ACTIVE = ['scheduled', 'waiting', 'with_doctor']

export const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Damascus', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date())

export function addDays(iso, days) {
  const date = new Date(`${iso}T00:00:00Z`)
  date.setUTCDate(date.getUTCDate() + days)
  return date.toISOString().slice(0, 10)
}

const diffDays = (from, to) => Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000)

/** مرضى اصطناعيون كما يظهرون في AppointmentResource (الهاتف يصل ولا يُعرض) */
export const PATIENTS = {
  11: { id: 11, code: 'MS-0011', full_name: 'سلمى اختبار', sex: 'female', birth_year: 1990, phone: '0933000011', diagnosis: { diagnosis: 'ms', diagnosis_other: null, phenotype: 'rrms' }, edss: 0, edss_change: null, treatment: 'Fingolimod' },
  12: { id: 12, code: 'MS-0012', full_name: 'باسل اختبار', sex: 'male', birth_year: 1985, phone: '0933000012', diagnosis: { diagnosis: 'ms', diagnosis_other: null, phenotype: 'spms' }, edss: 3.5, edss_change: 0.5, treatment: 'Ocrelizumab + Vitamin D' },
  13: { id: 13, code: 'MS-0013', full_name: 'هالة اختبار', sex: 'female', birth_year: 1979, phone: '0933000013', diagnosis: { diagnosis: 'nmosd', diagnosis_other: null, phenotype: null }, edss: 4, edss_change: 0, treatment: 'Rituximab' },
  14: { id: 14, code: 'MS-0014', full_name: 'رامي اختبار', sex: 'male', birth_year: 2001, phone: '0933000014', diagnosis: null, edss: null, edss_change: null, treatment: null },
  141: { id: 141, code: 'MS-0141', full_name: 'سارة الاصطناعية', sex: 'female', birth_year: 1993, phone: '0933000141', diagnosis: { diagnosis: 'ms', diagnosis_other: null, phenotype: 'rrms' }, edss: 2, edss_change: null, treatment: null },
  142: { id: 142, code: 'MS-0142', full_name: 'مريضة اختبار اصطناعية', sex: 'female', birth_year: 1990, phone: '0933111222', diagnosis: { diagnosis: 'ms', diagnosis_other: null, phenotype: 'rrms' }, edss: 3.5, edss_change: 0.5, treatment: 'Ocrelizumab' },
  15: { id: 15, code: 'MS-0015', full_name: 'نور اختبار', sex: 'female', birth_year: 1995, phone: '0933000015', diagnosis: { diagnosis: 'cis', diagnosis_other: null, phenotype: null }, edss: 1.5, edss_change: -0.5, treatment: null },
}

/** سجل المرضى كما يرجعه GET /patients (للبحث عن مريض) */
export const listRow = (patient) => ({
  id: patient.id, code: patient.code, full_name: patient.full_name, national_id_tail: '678', sex: patient.sex, birth_year: patient.birth_year,
  hospital_id: 1, follow_up_status: 'active', registration_date: '2024-01-01', registration_date_precision: 'day', diagnosis: patient.diagnosis, is_deleted: false,
})

export function row(id, values) {
  const { patient = 11, date = today, time = null, type = 'follow_up', visit = null, status = 'scheduled', ...rest } = values
  return {
    id,
    appointment_date: date,
    appointment_time: time,
    appointment_type: type,
    visit_type: type === 'follow_up' ? visit : null,
    status,
    visit_id: status === 'completed' && type === 'follow_up' ? 900 + id : null,
    infusion_id: status === 'completed' && type === 'infusion' ? 900 + id : null,
    notes: null,
    infusion: type === 'infusion' ? { last_date: null, last_cycle: null, last_dose_mg: null, alerts: [] } : null,
    patient: PATIENTS[patient],
    ...rest,
  }
}

/** يوم اليوم: مجدول، في الانتظار، عند الطبيب، تم، لم يحضر، ملغى، وبلا وقت، وتسريب بتنبيهات */
export function receptionDay() {
  return [
    row(1, { patient: 11, time: '09:00', status: 'completed' }),
    row(2, { patient: 12, time: '09:30', visit: 'urgent', status: 'waiting' }),
    row(3, {
      patient: 13, time: '10:00', type: 'infusion', status: 'with_doctor',
      infusion: { last_date: '2026-06-20', last_cycle: 3, last_dose_mg: 1000, alerts: ['infusion_labs_missing'] },
    }),
    row(4, { patient: 14, time: '10:30', status: 'scheduled', visit: 'first' }),
    row(5, { patient: 15, time: '11:00', status: 'missed' }),
    row(6, { patient: 11, time: '11:30', type: 'infusion', status: 'cancelled' }),
    row(7, { patient: 15, time: null, type: 'infusion', status: 'scheduled', infusion: { last_date: null, last_cycle: null, last_dose_mg: null, alerts: ['infusion_stopped'] } }),
  ]
}

const sorted = (rows) =>
  [...rows].sort((a, b) =>
    a.appointment_date.localeCompare(b.appointment_date) ||
    (a.appointment_time === null) - (b.appointment_time === null) ||
    (a.appointment_time ?? '').localeCompare(b.appointment_time ?? '') ||
    a.id - b.id)

const invalid = (field, message) => ({ status: 422, json: { message, errors: { [field]: [message] } } })
const SAME = 'للمريض موعد من النوع نفسه في هذا اليوم.'
const clash = (rows, patientId, type, date, except) =>
  rows.some((item) => item.patient.id === patientId && item.appointment_type === type && item.appointment_date === date && ACTIVE.includes(item.status) && item.id !== except)

export function appointmentServer(initial = receptionDay()) {
  const state = { rows: initial.map((item) => ({ ...item })), next: 100, gets: 0 }
  const find = (route) => state.rows.find((item) => item.id === Number(new URL(route.request().url()).pathname.split('/')[3]))
  const done = (item) => Boolean(item.visit_id || item.infusion_id)

  return {
    state,
    /** «محطة أخرى» تغيّر الخادم مباشرة */
    set: (id, change) => {
      state.rows = state.rows.map((item) => (item.id === id ? { ...item, ...change } : item))
    },
    api: {
      appointments: (route) => {
        state.gets++
        const params = new URL(route.request().url()).searchParams
        let from = params.get('from')
        let to = params.get('to')
        const patient = params.get('patient_id')
        let rows = state.rows
        if (patient) rows = rows.filter((item) => item.patient.id === Number(patient))
        if (!patient || from || to) {
          from = from ?? to ?? today
          to = to ?? from
          if (diffDays(from, to) > 62) return invalid('to', 'الفترة طويلة. الحد الأقصى 62 يوماً.')
          rows = rows.filter((item) => item.appointment_date >= from && item.appointment_date <= to)
        }
        if (params.get('type')) rows = rows.filter((item) => item.appointment_type === params.get('type'))
        if (params.get('status')) rows = rows.filter((item) => item.status === params.get('status'))
        return { status: 200, json: { data: sorted(rows) } }
      },
      createAppointment: (route) => {
        const body = route.request().postDataJSON()
        if (!body.appointment_type) return invalid('appointment_type', 'حقل نوع الموعد مطلوب.')
        if (clash(state.rows, body.patient_id, body.appointment_type, body.appointment_date)) return invalid('appointment_date', SAME)
        const created = row(state.next++, {
          patient: body.patient_id, date: body.appointment_date, time: body.appointment_time ?? null, type: body.appointment_type,
          visit: body.visit_type ?? null, notes: body.notes ?? null,
        })
        state.rows.push(created)
        return { status: 201, json: { data: created } }
      },
      updateAppointment: (route) => {
        const item = find(route)
        if (!item) return { status: 404, json: {} }
        if (done(item)) return { status: 409, json: { message: 'سُجّلت زيارة أو تسريبة لهذا الموعد، فلا يمكن تغييره.' } }
        const body = route.request().postDataJSON()
        const moved = body.appointment_date !== item.appointment_date
        const status = moved ? 'scheduled' : item.status
        if (ACTIVE.includes(status) && clash(state.rows, item.patient.id, body.appointment_type, body.appointment_date, item.id)) return invalid('appointment_date', SAME)
        Object.assign(item, {
          appointment_type: body.appointment_type, appointment_date: body.appointment_date, appointment_time: body.appointment_time,
          visit_type: body.visit_type, notes: body.notes, status,
        })
        return { status: 200, json: { data: item } }
      },
      appointmentStatus: (route) => {
        const item = find(route)
        if (!item) return { status: 404, json: {} }
        if (done(item)) return { status: 409, json: { message: 'سُجّلت زيارة أو تسريبة لهذا الموعد، فلا يمكن تغييره.' } }
        const { status } = route.request().postDataJSON()
        if (item.appointment_date > today && !['scheduled', 'cancelled'].includes(status)) return invalid('status', 'هذه الحالة لا تنطبق على موعد لم يحن يومه.')
        if (ACTIVE.includes(status) && !ACTIVE.includes(item.status) && clash(state.rows, item.patient.id, item.appointment_type, item.appointment_date, item.id)) return invalid('status', SAME)
        item.status = status
        return { status: 200, json: { data: item } }
      },
      patients: (route) => {
        const search = new URL(route.request().url()).searchParams.get('search') ?? ''
        const rows = Object.values(PATIENTS).filter((patient) => !search || patient.full_name.includes(search) || patient.code.includes(search)).map(listRow)
        return { status: 200, json: { data: rows, links: {}, meta: { current_page: 1, last_page: 1, per_page: 8, total: rows.length } } }
      },
    },
  }
}
