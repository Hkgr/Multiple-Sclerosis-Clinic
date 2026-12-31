<?php

namespace App\Models;

use App\Models\Concerns\Audited;
use App\Models\Concerns\HasCreator;
use Illuminate\Database\Eloquent\Model;
use Illuminate\Database\Eloquent\Relations\BelongsTo;
use Illuminate\Database\Eloquent\Relations\HasMany;
use Illuminate\Database\Eloquent\Relations\HasOne;
use Illuminate\Database\Eloquent\SoftDeletes;

/**
 * 5.1 الانتكاسات: سجل مستقل لكل انتكاسة، بقوائمه (الأجهزة العصبية والعوامل المحرّضة وعلاجات الانتكاسة)
 * وتقييمه العصبي المرتبط (EDSS أثناء الانتكاسة، context = relapse). EDSS قبل الانتكاسة لقطة في الصف نفسه (edss_before).
 */
class Relapse extends Model
{
    use Audited, HasCreator, SoftDeletes;

    /** القوائم: اسم العلاقة = اسم الحقل في الطلب */
    public const LISTS = ['systems' => 'neuro_system', 'triggers' => 'trigger_factor', 'therapies' => 'therapy'];

    /** ما يُحمَّل مع كل انتكاسة للعرض والبصمة معاً */
    public const WITH = ['systems', 'triggers', 'therapies', 'assessment', 'treatment.medication'];

    public const NONE = 'none';

    /** وسائل لا تنطبق عليها وحدة ملغ/يوم (قرار تنفيذي في وصف الـ PR): لا جرعة جديدة لها، والقيمة المحفوظة تبقى */
    public const NO_DOSE_UNIT = ['plex', 'ivig'];

    private const DATES = ['onset_date', 'assessment_date', 'improvement_date', 'recovery_date'];

    /** لا تغيّر ما يراه الطبيب: لا تدخل البصمة */
    private const REVISION_SKIP = ['created_at', 'updated_at', 'created_by', 'deleted_at'];

    protected $guarded = [];

    protected function casts(): array
    {
        return array_fill_keys(self::DATES, 'date:Y-m-d')
            + ['edss_before' => 'float']
            + array_fill_keys(['affected_daily_activities', 'hospitalized', 'mri_done'], 'boolean');
    }

    public function systems(): HasMany
    {
        return $this->hasMany(RelapseSystem::class)->orderBy('neuro_system');
    }

    public function triggers(): HasMany
    {
        return $this->hasMany(RelapseTrigger::class)->orderBy('trigger_factor');
    }

    public function therapies(): HasMany
    {
        return $this->hasMany(RelapseTreatment::class)->orderBy('therapy');
    }

    /** EDSS أثناء الانتكاسة وبقية نتائج تقييمها العصبي، إن وُجد. يُعدَّل ويُحذف من الانتكاسة وحدها */
    public function assessment(): HasOne
    {
        return $this->hasOne(NeuroAssessment::class);
    }

    /** العلاج المعدّل للمرض وقت الانتكاسة. اسمه يبقى ظاهراً ولو حُذف سجله */
    public function treatment(): BelongsTo
    {
        return $this->belongsTo(Treatment::class)->withTrashed();
    }

    /**
     * بصمة النسخة المحمّلة نفسها (القيم الأصلية كما قُرئت من القاعدة)، لا إعادة قراءة: البيانات المعروضة وبصمتها
     * من النسخة نفسها، وبلا استعلام لكل سجل (القوائم والتقييم محمّلة مسبقاً مع القائمة كلها).
     * تشمل الصف وقوائمه بتفاصيلها وتقييمه العصبي المرتبط كله، بترتيب ثابت وتمثيل موحد:
     * التاريخ Y-m-d، والمنطقي 1/0، والعدد كما خزّنته القاعدة نصاً، وnull كما هو (فلا يختلط null بـ 0 أو false).
     * الكتابة تحسبها من السجل المقروء حديثاً بعد القفل.
     */
    public function revision(): string
    {
        $raw = fn (Model $model) => collect($model->getRawOriginal())
            ->except(self::REVISION_SKIP)
            ->map(fn ($value, string $column) => match (true) {
                $value === null => null,
                is_bool($value) => (string) (int) $value,
                in_array($column, [...self::DATES, 'assessment_date'], true) => substr((string) $value, 0, 10),
                default => (string) $value,
            })
            ->sortKeys()
            ->all();
        $list = fn (string $relation, string $key) => $this->$relation->sortBy($key)->map($raw)->values()->all();

        return hash('sha256', json_encode([
            'relapse' => $raw($this),
            ...collect(self::LISTS)->map(fn (string $key, string $relation) => $list($relation, $key))->all(),
            'assessment' => $this->assessment ? $raw($this->assessment) : null,
        ], JSON_UNESCAPED_UNICODE));
    }
}
