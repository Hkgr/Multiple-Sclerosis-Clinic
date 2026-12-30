<?php

namespace App\Support;

use App\Http\Requests\FormRules;
use App\Models\Infusion;
use App\Models\Relapse;
use App\Models\Visit;
use Illuminate\Support\Arr;
use Illuminate\Validation\ValidationException;

class Assessments
{
    /** كل الحقول فارغة. "غير قادر على الإجراء" يُعدّ نتيجة. */
    public static function isEmpty(?array $data): bool
    {
        $values = Arr::only($data ?? [], array_keys(FormRules::assessment()));

        return collect($values)->except('t25fw_unable')->every(fn ($value) => blank($value)) && ! ($values['t25fw_unable'] ?? false);
    }

    /** t25fw_unable لا يقبل NULL */
    public static function normalize(array $data): array
    {
        return ['t25fw_unable' => (bool) ($data['t25fw_unable'] ?? false)] + $data;
    }

    /** تقييم ضمن زيارة أو تسريبة: يُنشأ أو يُعدَّل، ويُحذف إذا أُفرغ. */
    public static function save(Visit|Infusion $record, string $context, ?array $data, array $fixed): void
    {
        $assessment = $record->assessment()->first();

        if (self::isEmpty($data)) {
            $assessment?->delete();

            return;
        }

        $assessment ??= $record->assessment()->make(['patient_id' => $record->patient_id, 'context' => $context]);
        $assessment->fill([...self::normalize($data), ...$fixed])->save();
    }

    /**
     * EDSS أثناء الانتكاسة: يكتب الدرجة وتاريخ التقييم وحدهما في تقييمها المرتبط، وتبقى بقية نتائجه كما هي
     * (لا يُرسل النموذج غيرها، فلا تُمحى بيانات لم يغيّرها المستخدم). لا يُنشأ تقييم فارغ، ولا تقييم ثانٍ مع كل تعديل.
     * مسح الدرجة يحذف التقييم (مؤرشفاً) فقط إن لم يبقَ فيه شيء، كما في save. وإن بقيت فيه نتائج أخرى فتاريخه لازم.
     * يُستدعى داخل معاملة الانتكاسة بعد قفل المريض.
     */
    public static function saveRelapse(Relapse $relapse, ?float $edss, ?string $date): void
    {
        $assessment = $relapse->assessment()->first();

        if ($assessment === null) {
            if ($edss !== null) {
                $relapse->assessment()->create([
                    'patient_id' => $relapse->patient_id, 'context' => 'relapse', 'assessment_date' => $date, 'edss' => $edss, 't25fw_unable' => false,
                ]);
            }

            return;
        }

        $assessment->fill(['edss' => $edss]);
        if (self::isEmpty($assessment->attributesToArray())) {
            $assessment->delete();

            return;
        }

        if ($date === null) {
            throw ValidationException::withMessages(['assessment_date' => __('validation.relapse_assessment_date_needed')]);
        }

        $assessment->fill(['assessment_date' => $date])->save();
    }
}
