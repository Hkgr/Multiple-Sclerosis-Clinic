<?php

namespace App\Http\Controllers\Api;

use App\Http\Controllers\Controller;
use App\Http\Requests\VaccinesRequest;
use App\Models\IdempotencyKey;
use App\Models\Patient;
use App\Models\PatientVaccine;
use App\Support\Idempotency;
use Illuminate\Http\Exceptions\HttpResponseException;
use Illuminate\Http\JsonResponse;
use Illuminate\Support\Arr;
use Illuminate\Support\Collection;
use Illuminate\Support\Facades\DB;
use Illuminate\Validation\ValidationException;

/**
 * 2.2 اللقاحات: قائمة واحدة للمريض تُحفظ كاملة، على البصمة التي رآها المستخدم (PatientVaccine::revision).
 * بصمة قديمة = 409 vaccines_changed دون كتابة، دائماً: تطابق المحفوظ مع المطلوب لا يثبت أن الطلب نُفّذ بمقصده
 * (الاسم نفسه بقرارين مختلفين للتفاصيل مثلاً). إعادة المحاولة نفسها بعد انقطاع تُعرف بمفتاحها (Idempotency-Key)
 * المحفوظ مع الكتابة في المعاملة نفسها: إن نُفّذت يُعاد الجواب (Idempotent-Replayed) دون كتابة ثانية.
 * التفاصيل التاريخية (تاريخ آخر جرعة ورقمها والملاحظات) لا تضيع ولا تنتقل إلى لقاح آخر دون قرار صريح.
 */
class VaccineController extends Controller
{
    private const SCOPE = 'vaccines';

    public function index(Patient $patient): JsonResponse
    {
        $vaccines = $patient->vaccines()->get();

        return response()->json([
            'data' => $vaccines->map(fn (PatientVaccine $vaccine) => Arr::except($vaccine->attributesToArray(), 'patient_id')),
            'revision' => PatientVaccine::revision($vaccines),
        ]);
    }

    public function update(VaccinesRequest $request, Patient $patient): JsonResponse
    {
        $key = $request->header(Idempotency::HEADER);
        if ($key !== null && ! preg_match('/^[A-Za-z0-9_-]{16,100}$/', $key)) {
            throw ValidationException::withMessages(['idempotency_key' => __('validation.idempotency_key')]);
        }
        // بصمة المحاولة كما أُرسلت: المفتاح نفسه لجسم آخر لا يُعدّ إعادة لها
        $hash = hash('sha256', json_encode(Arr::sortRecursive($request->all()), JSON_UNESCAPED_UNICODE));

        $replayed = DB::transaction(function () use ($request, $patient, $key, $hash) {
            Patient::lockForUpdate()->findOrFail($patient->id); // حفظان معاً لا يتداخلان

            if ($key !== null && $this->alreadyDone($request, $patient, $key, $hash)) {
                return true;
            }

            // القائمة كما هي بعد القفل، لا كما قُرئت قبله
            $stored = $patient->vaccines()->get()->keyBy('vaccine');
            if (! hash_equals(PatientVaccine::revision($stored), $request->validated('revision'))) {
                throw new HttpResponseException(response()->json(['message' => __('validation.vaccines_changed'), 'reason' => 'vaccines_changed'], 409));
            }

            $requested = $request->validated('vaccines');
            $this->checkDecisions($requested, $stored, $request->validated('confirm_removals') ?? []);
            // القيم السابقة كلها تبقى في سجل التدقيق (Audited::replaceList)
            $patient->replaceList('vaccines', $this->keepDetails($requested, $stored));

            if ($key !== null) {
                IdempotencyKey::create([
                    'user_id' => $request->user()->id, 'scope' => self::SCOPE.':'.$patient->id, 'idempotency_key' => $key,
                    'request_hash' => $hash, 'resource_type' => self::SCOPE, 'resource_id' => $patient->id,
                ]);
            }

            return false;
        });

        $response = $this->index($patient);

        return $replayed ? $response->header(Idempotency::REPLAYED_HEADER, 'true') : $response;
    }

    /** المحاولة نفسها (المستخدم والمريض والمفتاح) نُفّذت من قبل. المفتاح نفسه لجسم مختلف خطأ لا يُعاد كأنه نجح */
    private function alreadyDone(VaccinesRequest $request, Patient $patient, string $key, string $hash): bool
    {
        $done = IdempotencyKey::where(['user_id' => $request->user()->id, 'scope' => self::SCOPE.':'.$patient->id, 'idempotency_key' => $key])->first();
        if ($done && ! hash_equals($done->request_hash, $hash)) {
            throw ValidationException::withMessages(['idempotency_key' => __('validation.idempotency_mismatch')]);
        }

        return $done !== null;
    }

    /**
     * لقاح باقٍ في القائمة لا تضيع تفاصيله المحفوظة: ما لم يرسله الطلب يبقى كما حُفظ، والإرسال الصريح (ولو null) وحده يغيّره.
     * «أخرى» باسم جديد: rename يبقي تفاصيلها، وreplace يزيلها (لقاح مختلف لا يرث تفاصيل سابقه). دون قرار تبقى، والحفظ
     * يُرفض في checkDecisions إن كانت لها تفاصيل.
     *
     * @param  list<array<string, mixed>>  $rows
     * @param  Collection<string, PatientVaccine>  $stored
     * @return list<array<string, mixed>>
     */
    private function keepDetails(array $rows, Collection $stored): array
    {
        return array_map(function (array $row) use ($stored) {
            $saved = $stored->get($row['vaccine']);
            $replaced = $saved !== null && $this->renamed($row, $saved) && ($row['other_change'] ?? null) === 'replace';
            foreach (PatientVaccine::DETAILS as $column) {
                if (! array_key_exists($column, $row)) {
                    $row[$column] = $saved && ! $replaced ? $saved->getAttribute($column) : null;
                }
            }

            return Arr::except($row, 'other_change');
        }, $rows);
    }

    /**
     * القرارات الصريحة، على القائمة المحفوظة بعد القفل:
     * - «أخرى» المحفوظة بتفاصيل وتغيّر اسمها: other_change (rename أو replace) إلزامي، إلا إن أُرسلت تفاصيلها كلها صراحة
     *   (قرار من مراجعة التعارض تُحفظ فيه التفاصيل كما عُرضت).
     * - لقاح له تفاصيل ويُزال من القائمة: رمزه في confirm_removals.
     *
     * @param  list<array<string, mixed>>  $rows
     * @param  Collection<string, PatientVaccine>  $stored
     * @param  list<string>  $confirmed
     */
    private function checkDecisions(array $rows, Collection $stored, array $confirmed): void
    {
        $errors = [];
        foreach ($rows as $index => $row) {
            $saved = $stored->get($row['vaccine']);
            $explicit = collect(PatientVaccine::DETAILS)->every(fn ($column) => array_key_exists($column, $row));
            if ($saved?->hasDetails() && $this->renamed($row, $saved) && ! $explicit && ! in_array($row['other_change'] ?? null, PatientVaccine::OTHER_CHANGES, true)) {
                $errors["vaccines.$index.other_change"] = __('validation.vaccine_other_renamed');
            }
        }

        $kept = array_column($rows, 'vaccine');
        $unconfirmed = $stored->filter(fn (PatientVaccine $saved, string $code) => $saved->hasDetails() && ! in_array($code, $kept, true) && ! in_array($code, $confirmed, true));
        if ($unconfirmed->isNotEmpty()) {
            $names = DB::table('lookup_options')->where('category', 'vaccine')->whereIn('code', $unconfirmed->keys())->orderBy('sort_order')->pluck('label_ar');
            $errors['confirm_removals'] = __('validation.vaccine_removal_unconfirmed', ['vaccines' => $names->implode('، ')]);
        }

        if ($errors !== []) {
            throw ValidationException::withMessages($errors);
        }
    }

    private function renamed(array $row, PatientVaccine $saved): bool
    {
        return $row['vaccine'] === 'other' && ($row['vaccine_other'] ?? null) !== $saved->vaccine_other;
    }
}
