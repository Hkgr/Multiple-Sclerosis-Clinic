<?php

namespace App\Models;

use App\Models\Concerns\Audited;
use App\Models\Concerns\HasCreator;
use Illuminate\Database\Eloquent\Model;
use Illuminate\Database\Eloquent\SoftDeletes;

/** 1.4 نتيجة فحص تشخيصي: OCB وKFLC والأضداد وVEP وOCT */
class DiagnosticTest extends Model
{
    use Audited, HasCreator, SoftDeletes;

    /** النتائج الممكنة لكل فحص. KFLC وOCT نتيجتهما رقمية. */
    public const RESULTS = [
        'csf_ocb' => ['present', 'absent', 'not_done'],
        'kflc' => ['not_done'],
        'aqp4_igg' => ['negative', 'positive', 'not_done'],
        'mog_igg' => ['negative', 'positive', 'not_done'],
        'vep' => ['normal', 'abnormal', 'not_done'],
        'oct' => ['not_done'],
    ];

    /** حقول تخص فحوصاً محددة فقط */
    public const ONLY_FOR = [
        'method' => ['aqp4_igg', 'mog_igg'],
        'kflc_index' => ['kflc'],
        'rnfl_right_um' => ['oct'],
        'rnfl_left_um' => ['oct'],
    ];

    /**
     * جواب العيادة: «لا تُعاد إن كانت إيجابية». بعد نتيجة إيجابية لا يُضاف سجل جديد للفحص نفسه،
     * والتصحيح يكون بتعديل السجل الموجود. KFLC وOCT رقميان: لا يُحكم عليهما بإيجابي أو سلبي.
     */
    public const POSITIVE = ['present', 'positive'];

    protected $guarded = [];

    protected function casts(): array
    {
        return [
            'test_date' => 'date:Y-m-d',
            'kflc_index' => 'float',
            'rnfl_right_um' => 'float',
            'rnfl_left_um' => 'float',
        ];
    }

    /**
     * إعادة فحص إيجابي، أو نتيجة إيجابية ثانية للفحص نفسه. $current = السجل الذي يُعدَّل.
     *
     * @return array<string, string> [الحقل => مفتاح الرسالة]
     */
    public static function repeatProblems(Patient $patient, array $row, ?self $current = null): array
    {
        $type = $row['test_type'] ?? $current?->test_type;
        $positiveElsewhere = $patient->diagnosticTests()->where('test_type', $type)->whereIn('result', self::POSITIVE)
            ->when($current, fn ($query) => $query->whereKeyNot($current->id))->exists();

        if (! $positiveElsewhere) {
            return [];
        }

        if ($current === null || $current->test_type !== $type) {
            return ['test_type' => 'test_repeat'];
        }

        return in_array($row['result'] ?? null, self::POSITIVE, true) ? ['result' => 'test_second_positive'] : [];
    }

    /**
     * أخطاء لا تكشفها قواعد الحقول المفردة: [الحقل => مفتاح الرسالة]
     *
     * @return array<string, string>
     */
    public static function problems(array $row): array
    {
        $type = $row['test_type'];
        $result = $row['result'] ?? null;
        $filled = array_filter(array_intersect_key($row, self::ONLY_FOR), fn ($value) => $value !== null);
        $problems = [];

        if ($result !== null && ! in_array($result, self::RESULTS[$type], true)) {
            $problems['result'] = 'test_result';
        }

        foreach (array_keys($filled) as $field) {
            if (! in_array($type, self::ONLY_FOR[$field], true)) {
                $problems[$field] = 'test_field';
            } elseif ($result === 'not_done') {
                $problems[$field] = 'test_not_done';
            }
        }

        if ($result === null && ! array_diff_key($filled, ['method' => true])) {
            $problems['result'] ??= 'test_empty';
        }

        return $problems;
    }
}
