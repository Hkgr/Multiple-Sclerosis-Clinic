<?php

namespace App\Http\Controllers\Api;

use App\Http\Controllers\Controller;
use App\Http\Requests\VaccinesRequest;
use App\Models\Patient;
use App\Models\PatientVaccine;
use Illuminate\Http\Exceptions\HttpResponseException;
use Illuminate\Http\JsonResponse;
use Illuminate\Support\Arr;
use Illuminate\Support\Collection;
use Illuminate\Support\Facades\DB;

/**
 * 2.2 اللقاحات: قائمة واحدة للمريض تُحفظ كاملة، على البصمة التي رآها المستخدم (PatientVaccine::revision).
 * قائمة تغيّرت بعدها تُرفض 409 vaccines_changed دون كتابة، إلا إن كان المحفوظ هو المطلوب نفسه (إعادة حفظ نجح).
 */
class VaccineController extends Controller
{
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
        DB::transaction(function () use ($request, $patient) {
            Patient::lockForUpdate()->findOrFail($patient->id); // حفظان معاً لا يتداخلان
            // القائمة كما هي بعد القفل، لا كما قُرئت قبله
            $stored = $patient->vaccines()->get();
            $rows = $this->keepDetails($request->validated('vaccines'), $stored->keyBy('vaccine'));

            if (! hash_equals(PatientVaccine::revision($stored), $request->validated('revision'))
                && PatientVaccine::revision($stored) !== PatientVaccine::revision($rows)) {
                throw new HttpResponseException(response()->json(['message' => __('validation.vaccines_changed'), 'reason' => 'vaccines_changed'], 409));
            }

            $patient->replaceList('vaccines', $rows);
        });

        return $this->index($patient);
    }

    /**
     * لقاح باقٍ في القائمة لا تضيع تفاصيله المحفوظة (تاريخ آخر جرعة ورقمها والملاحظات): ما لم يرسله الطلب يبقى كما حُفظ.
     * إرسال الحقل صراحة (ولو null) هو وحده ما يغيّره. اللقاح الذي يُزال من القائمة يُزال سطره بتفاصيله، ويبقى في سجل التدقيق.
     *
     * @param  list<array<string, mixed>>  $rows
     * @param  Collection<string, PatientVaccine>  $stored
     * @return list<array<string, mixed>>
     */
    private function keepDetails(array $rows, Collection $stored): array
    {
        return array_map(function (array $row) use ($stored) {
            $saved = $stored->get($row['vaccine']);
            foreach (PatientVaccine::DETAILS as $column) {
                if ($saved && ! array_key_exists($column, $row)) {
                    $row[$column] = $saved->getAttribute($column);
                }
            }

            return $row;
        }, $rows);
    }
}
