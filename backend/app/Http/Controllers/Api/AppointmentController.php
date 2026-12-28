<?php

namespace App\Http\Controllers\Api;

use App\Http\Controllers\Controller;
use App\Http\Requests\AppointmentRequest;
use App\Http\Requests\FormRules;
use App\Http\Resources\AppointmentResource;
use App\Models\Alert;
use App\Models\Appointment;
use App\Models\Infusion;
use App\Models\Patient;
use App\Services\AlertService;
use App\Support\Clinic;
use Illuminate\Database\Eloquent\Collection as EloquentCollection;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Http\Resources\Json\AnonymousResourceCollection;
use Illuminate\Support\Carbon;
use Illuminate\Support\Collection;
use Illuminate\Support\Facades\DB;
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
        return AppointmentResource::collection($this->withSummary(
            $query->orderBy('appointment_date')->orderByRaw('appointment_time IS NULL')->orderBy('appointment_time')->orderBy('id')->get()
        ));
    }

    public function store(AppointmentRequest $request): JsonResponse
    {
        $data = $request->validated();
        $appointment = DB::transaction(function () use ($data) {
            $this->lockPatient($data['patient_id']);
            $this->ensureNoClash('appointment_date', $data['patient_id'], $data['appointment_type'], $data['appointment_date']);

            return Appointment::create($data);
        });

        return $this->saved($appointment)->response()->setStatusCode(201);
    }

    public function update(AppointmentRequest $request, Appointment $appointment): AppointmentResource
    {
        $appointment = DB::transaction(function () use ($request, $appointment) {
            $appointment = $this->lockAppointment($appointment);
            $appointment->fill($request->validated());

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

    public function updateStatus(Request $request, Appointment $appointment): AppointmentResource
    {
        $data = $request->validate(['status' => ['required', FormRules::lookup('appointment_status')]]);

        $appointment = DB::transaction(function () use ($data, $appointment) {
            $appointment = $this->lockAppointment($appointment);
            $date = $appointment->appointment_date->toDateString();

            if ($date > Clinic::today()->toDateString() && ! in_array($data['status'], ['scheduled', 'cancelled'])) {
                throw ValidationException::withMessages(['status' => __('validation.future_status')]);
            }

            // إعادة موعد ملغى أو فائت إلى الجدول لا تُنشئ موعداً نشطاً ثانياً في اليوم نفسه
            if (in_array($data['status'], Appointment::ACTIVE) && ! in_array($appointment->status, Appointment::ACTIVE)) {
                $this->ensureNoClash('status', $appointment->patient_id, $appointment->appointment_type, $date, $appointment->id);
            }

            $appointment->update($data);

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
     * ثم الموعد نفسه كما هو الآن، لا كما قُرئ قبل القفل: زيارة أو تسريبة أكملته للتو تُرجع 409،
     * ولا يُكتب فوق إكمالها.
     */
    private function lockAppointment(Appointment $appointment): Appointment
    {
        $this->lockPatient($appointment->patient_id);
        $locked = Appointment::lockForUpdate()->findOrFail($appointment->id);
        abort_if($locked->visit_id || $locked->infusion_id, 409, __('visits.appointment_done'));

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

        return new AppointmentResource($this->withSummary(collect([$appointment->fresh()]))[0]);
    }

    /** آخر EDSS وتغيّره والعلاج الحالي، بطلب واحد لكل المرضى. */
    private function withSummary(Collection $appointments): Collection
    {
        (new EloquentCollection($appointments))->loadMissing('patient.currentDiagnosis');
        $ids = $appointments->pluck('patient_id')->unique();

        $edss = DB::table('v_edss_history')->whereIn('patient_id', $ids)->where('recency', '<=', 2)
            ->orderBy('recency')->get()->groupBy('patient_id');
        $treatments = DB::table('treatments as t')->join('medications as m', 'm.id', 't.medication_id')
            ->whereIn('t.patient_id', $ids)->where('t.is_current', true)->whereNull('t.deleted_at')
            ->orderBy('t.id')->get(['t.patient_id', DB::raw('COALESCE(t.medication_other, m.name_en) as name')])->groupBy('patient_id');

        $infusionPatients = $appointments->where('appointment_type', 'infusion')->pluck('patient_id')->unique();
        $infusions = Infusion::whereIn('patient_id', $infusionPatients)->orderByDesc('infusion_date')->orderByDesc('id')->get()->unique('patient_id')->keyBy('patient_id');
        $alerts = Alert::whereNull('resolved_at')->whereIn('rule', ['infusion_stopped', 'infusion_labs_missing'])
            ->whereIn('patient_id', $infusionPatients)->get()->groupBy('subject');

        return $appointments->each(function (Appointment $appointment) use ($edss, $treatments, $infusions, $alerts) {
            if ($appointment->appointment_type === 'infusion') {
                $last = $infusions->get($appointment->patient_id);
                $appointment->infusion = [
                    'last_date' => $last?->infusion_date->toDateString(),
                    'last_cycle' => $last?->cycle_number,
                    'last_dose_mg' => $last?->dose_mg,
                    'alerts' => $alerts->get((string) $appointment->id, collect())->pluck('rule')->values(),
                ];
            }

            $values = $edss->get($appointment->patient_id, collect())->pluck('edss')->map(floatval(...));
            $appointment->edss = $values->get(0);
            $appointment->edss_change = $values->count() === 2 ? $values[0] - $values[1] : null;
            $appointment->treatment = $treatments->get($appointment->patient_id)?->pluck('name')->implode(' + ');
        });
    }
}
