<?php

namespace App\Http\Controllers\Api;

use App\Http\Controllers\Controller;
use App\Models\Attachment;
use App\Models\DiagnosticTest;
use App\Models\LabTest;
use App\Models\User;
use Illuminate\Http\JsonResponse;
use Illuminate\Support\Facades\DB;

/** كل القوائم اللازمة للنماذج بطلب واحد، لتحفظها الواجهة. */
class LookupController extends Controller
{
    public function __invoke(): JsonResponse
    {
        return response()->json(['data' => [
            'options' => DB::table('lookup_options')->orderBy('category')->orderBy('sort_order')->get()
                ->groupBy('category')
                ->map(fn ($rows) => $rows->map(fn ($row) => [
                    'code' => $row->code, 'label_ar' => $row->label_ar, 'label_en' => $row->label_en,
                ])),
            'hospitals' => DB::table('hospitals')->orderBy('id')->get(),
            'medications' => DB::table('medications')->orderBy('id')->get(),
            // value في نتائج التحاليل: رقم حتى max، أو أحد خيارات test_result، حسب result_type
            'lab_tests' => LabTest::orderBy('sort_order')->get()->map(fn (LabTest $test) => $test->toArray() + ['max' => $test->maxValue(), 'group' => $test->group(), 'retired' => $test->isRetired(), 'allows_not_done' => $test->allowsNotDone()]),
            // قواعد فحوص 1.4 من مصدرها في الخادم: النتائج الممكنة والحقول الخاصة بكل فحص
            'diagnostic_tests' => collect(DiagnosticTest::RESULTS)->map(fn (array $results, string $type) => [
                'code' => $type,
                'results' => $results,
                'fields' => array_keys(array_filter(DiagnosticTest::ONLY_FOR, fn (array $types) => in_array($type, $types, true))),
                'no_repeat_when' => DiagnosticTest::POSITIVE,
            ])->values(),
            'attachments' => [
                'max_kb' => Attachment::maxKilobytes(),
                'types' => array_keys(Attachment::TYPES),
                // صلاحية رفع كل نوع وحذفه، من مصدرها في الخادم (Attachment::MANAGE)
                'manage' => array_map(fn ($permission) => $permission->value, Attachment::MANAGE),
            ],
            'doctors' => User::where('is_active', true)->whereRelation('role', 'code', 'doctor')->orderBy('name')->get(['id', 'name']),
        ]]);
    }
}
