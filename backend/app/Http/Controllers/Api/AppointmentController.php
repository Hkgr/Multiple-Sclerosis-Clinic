<?php

namespace App\Http\Controllers\Api;

use App\Http\Controllers\Controller;
use App\Http\Requests\AppointmentRequest;
use App\Http\Requests\FormRules;
use App\Http\Resources\AppointmentResource;
use App\Models\Appointment;
use App\Models\Patient;
use App\Services\AlertService;
use App\Support\AppointmentSummary;
use App\Support\Clinic;
use App\Support\Idempotency;
use Illuminate\Http\Exceptions\HttpResponseException;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Http\Resources\Json\AnonymousResourceCollection;
use Illuminate\Support\Arr;
use Illuminate\Support\Carbon;
use Illuminate\Support\Facades\DB;
use Illuminate\Validation\Rule;
use Illuminate\Validation\ValidationException;

class AppointmentController extends Controller
{
    private const MAX_DAYS = 62;

    public function __construct(private AlertService $alerts) {}

    /** جدول المواعيد لفترة، أو كل مواعيد مريض. بلا فترة ولا مريض = اليوم. */
    public function index(Request $request): AnonymousResourceCollection
    {
        $filters = $request->validate([
            'patient_id' => ['nullable', 'integer'],
            'from' => ['nullable', 'date_format:Y-m-d'],
            'to' => ['nullable', 'date_format:Y-m-d', 'after_or_equal:from'],
            'type' => ['nullable', FormRules::lookup('appointment_type')],
            'status' => ['nullable', FormRules::lookup('appointment_status')],
        ]);
        $query = Appointment::query()->whereHas('patient');

        if ($patient = $filters['patient_id'] ?? null) {
            $query->where('patient_id', $patient);
        }

        if (! $patient || isset($filters['from']) || isset($filters['to'])) {
            $from = Carbon::parse($filters['from'] ?? $filters['to'] ?? Clinic::today()->toDateString());
            $to = Carbon::parse($filters['to'] ?? $from);

            if ($from->diffInDays($to) > self::MAX_DAYS) {
                throw ValidationException::withMessages(['to' => __('validation.period', ['days' => self::MAX_DAYS])]);
            }

            $query->whereBetween('appointment_date', [$from->toDateString(), $to->toDateString()]);
        }

        $query->when($filters['type'] ?? null, fn ($q, $value) => $q->where('appointment_type', $value))
            ->when($filters['status'] ?? null, fn ($q, $value) => $q->where('status', $value));

        // بلا وقت في آخر اليوم
        return AppointmentResource::collection(AppointmentSummary::attach(
            $query->orderBy('appointment_date')->orderByRaw('appointment_time IS NULL')->orderBy('appointment_time')->orderBy('id')->get()
        ));
    }

    /**
     * الحجز يقبل Idempotency-Key (كالتسجيل): إعادة المحاولة نفسها بعد انقطاع تعيد الموعد الذي حفظته
     * (Idempotent-Replayed: true) ولا تحجز ثانية. موعد حجزه غيرها في اليوم نفسه يُرفض كمكرر (422)، ولا يُعاد كأنه لها.
     */
    public function store(AppointmentRequest $request): JsonResponse
    {
        $data = $request->validated();

        return Idempotency::create($request, 'appointments', function () use ($data) {
            $this->lockPatient($data['patient_id']);
            $this->ensureNoClash('appointment_date', $data['patient_id'], $data['appointment_type'], $data['appointment_date']);
            $appointment = Appointment::create($data);
            // داخل المعاملة: الجواب يحمل تنبيهات التسريب بعد الحجز
            $this->alerts->refreshPatient($appointment->patient_id);

            return $appointment;
        });
    }

    public function update(AppointmentRequest $request, Appointment $appointment): AppointmentResource
    {
        $data = $request->validated();

        $appointment = DB::transaction(function () use ($data, $appointment) {
            $appointment = $this->lockAppointment($appointment, $data['revision']);
            $appointment->fill(Arr::except($data, 'revision'));

            // موعد فائت أو ملغى نُقل إلى يوم آخر يعود مجدولاً
            if ($appointment->isDirty('appointment_date')) {
                $appointment->status = 'scheduled';
            }

            if (in_array($appointment->status, Appointment::ACTIVE)) {
                $this->ensureNoClash('appointment_date', $appointment->patient_id, $appointment->appointment_type, $appointment->appointment_date->toDateString(), $appointment->id);
            }

            $appointment->save();

            return $appointment;
        });

        return $this->saved($appointment);
    }

    /** «تم» لا يُضبط هنا: يكتمل الموعد بزيارة أو تسريبة فقط (AppointmentPlanner) */
    public function updateStatus(Request $request, Appointment $appointment): AppointmentResource
    {
        $data = $request->validate([
            'status' => ['required', FormRules::lookup('appointment_status'), Rule::notIn(['completed'])],
            'revision' => ['required', 'string', 'size:64'],
        ], ['status.not_in' => __('validation.completed_status')]);

        $appointment = DB::transaction(function () use ($data, $appointment) {
            $appointment = $this->lockAppointment($appointment, $data['revision']);
            $date = $appointment->appointment_date->toDateString();

            if ($date > Clinic::today()->toDateString() && ! in_array($data['status'], ['scheduled', 'cancelled'])) {
                throw ValidationException::withMessages(['status' => __('validation.future_status')]);
            }

            // إعادة موعد ملغى أو فائت إلى الجدول لا تُنشئ موعداً نشطاً ثانياً في اليوم نفسه
            if (in_array($data['status'], Appointment::ACTIVE) && ! in_array($appointment->status, Appointment::ACTIVE)) {
                $this->ensureNoClash('status', $appointment->patient_id, $appointment->appointment_type, $date, $appointment->id);
            }

            $appointment->update(['status' => $data['status']]);

            return $appointment;
        });

        return $this->saved($appointment);
    }

    /**
     * قفل المريض أولاً (كما في التشخيص)، فتتتابع كتابات مواعيد المريض الواحد: حجزان متزامنان
     * لا يمرّان معاً من فحص التكرار.
     */
    private function lockPatient(int $patientId): void
    {
        abort_unless(Patient::lockForUpdate()->find($patientId), 404); // مريض محذوف
    }

    /**
     * ثم الموعد نفسه كما هو الآن، لا كما قُرئ قبل القفل:
     * - أكملته زيارة أو تسريبة: 409 appointment_done، ولا يُكتب فوق إكمالها.
     * - تغيّر منذ أن رآه المستخدم (بصمة مختلفة): 409 appointment_changed، ولا يُكتب شيء.
     * المعاملة تُلغى بالاستثناء، فالرفض لا يغيّر أي بيانات.
     */
    private function lockAppointment(Appointment $appointment, string $revision): Appointment
    {
        $this->lockPatient($appointment->patient_id);
        $locked = Appointment::lockForUpdate()->findOrFail($appointment->id);

        if ($locked->visit_id || $locked->infusion_id) {
            throw new HttpResponseException(response()->json(['message' => __('visits.appointment_done'), 'reason' => 'appointment_done'], 409));
        }

        if (! hash_equals($locked->revision(), $revision)) {
            throw new HttpResponseException(response()->json(['message' => __('validation.appointment_changed'), 'reason' => 'appointment_changed'], 409));
        }

        return $locked;
    }

    private function ensureNoClash(string $field, int $patientId, string $type, string $date, ?int $except = null): void
    {
        if (Appointment::clashes($patientId, $type, $date, $except)) {
            throw ValidationException::withMessages([$field => __('validation.same_appointment')]);
        }
    }

    private function saved(Appointment $appointment): AppointmentResource
    {
        $this->alerts->refreshPatient($appointment->patient_id);

        return new AppointmentResource(AppointmentSummary::one($appointment) ?? abort(404));
    }
}
