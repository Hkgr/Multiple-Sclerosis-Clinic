import { Navigate, useParams } from 'react-router-dom'

/** مقطع غير معروف بعد /patients/:id: يعود إلى النظرة العامة للمريض نفسه دون إضافة خطوة في السجل */
export default function UnknownTab() {
  const { patientId } = useParams()
  return <Navigate to={`/patients/${patientId ?? ''}`} replace />
}
