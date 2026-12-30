<?php

namespace App\Models;

use App\Models\Concerns\Audited;
use App\Models\Concerns\HasCreator;
use Illuminate\Database\Eloquent\Model;
use Illuminate\Database\Eloquent\Relations\BelongsTo;
use Illuminate\Database\Eloquent\SoftDeletes;

/** 2.3 سجل لكل حمل */
class Pregnancy extends Model
{
    use Audited, HasCreator, SoftDeletes;

    public const ONGOING = 'ongoing';

    /** أعمدة البصمة بترتيب ثابت: كل ما يُعرض ويُعدَّل، بلا أوقات التحديث */
    private const REVISION_COLUMNS = [
        'id', 'patient_id', 'pregnancy_start_date', 'treatment_id', 'treatment_stop_date',
        'exposure_trimester_1', 'exposure_trimester_2', 'exposure_trimester_3',
        'outcome', 'relapse_12m_postpartum', 'treatment_resume_date', 'notes',
    ];

    private const DATES = ['pregnancy_start_date', 'treatment_stop_date', 'treatment_resume_date'];

    private const FLAGS = ['exposure_trimester_1', 'exposure_trimester_2', 'exposure_trimester_3'];

    protected $guarded = [];

    protected function casts(): array
    {
        return array_fill_keys(['pregnancy_start_date', 'treatment_stop_date', 'treatment_resume_date'], 'date:Y-m-d')
            + array_fill_keys(['exposure_trimester_1', 'exposure_trimester_2', 'exposure_trimester_3'], 'boolean');
    }

    /**
     * بصمة النسخة المحمّلة في هذا النموذج نفسه (القيم الأصلية كما قُرئت أو حُفظت)، لا إعادة قراءة من القاعدة:
     * البيانات المعروضة وبصمتها من النسخة نفسها، وبلا استعلام لكل سجل. الكتابة تحسبها من السجل المقفول حديثاً.
     * التمثيل موحد: التاريخ Y-m-d، والمنطقي 1/0، والعدد نصاً، وnull كما هو.
     */
    public function revision(): string
    {
        $values = [];
        foreach (self::REVISION_COLUMNS as $column) {
            $value = $this->getRawOriginal($column);
            $values[$column] = match (true) {
                $value === null => null,
                in_array($column, self::DATES, true) => substr((string) $value, 0, 10),
                in_array($column, self::FLAGS, true) => (string) (int) (bool) $value,
                default => (string) $value,
            };
        }

        return hash('sha256', json_encode($values, JSON_UNESCAPED_UNICODE));
    }

    /** العلاج وقت الحمل. اسمه يبقى ظاهراً ولو حُذف سجله */
    public function treatment(): BelongsTo
    {
        return $this->belongsTo(Treatment::class)->withTrashed();
    }
}
