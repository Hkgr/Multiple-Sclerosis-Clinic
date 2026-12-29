<?php

namespace App\Models;

use App\Models\Concerns\Audited;
use App\Models\Concerns\HasCreator;
use Illuminate\Database\Eloquent\Model;
use Illuminate\Database\Eloquent\Relations\BelongsTo;
use Illuminate\Database\Eloquent\Relations\HasMany;
use Illuminate\Database\Eloquent\SoftDeletes;
use Illuminate\Support\Facades\DB;

/** 2.1 و 5.3 تحاليل تاريخ واحد: قبل العلاج أو يوم التسريب أو مراقبة دورية */
class LabPanel extends Model
{
    use Audited, HasCreator, SoftDeletes;

    /**
     * أكبر قيمة مقبولة بوحدة السجل. ليست حدوداً طبية: تكشف الخطأ في الوحدة،
     * مثل الخضاب 120 (g/L) بدل 12 (g/dL)، والصفيحات 250000 بدل 250.
     */
    public const MAX = [
        'WBC' => 1000, 'ANC' => 1000, 'ALC' => 1000, 'HB' => 30, 'PLT' => 5000, 'IGG' => 150, 'CREATININE' => 40,
    ];

    public const MAX_OTHER = 100000;

    protected $guarded = [];

    protected function casts(): array
    {
        return ['panel_date' => 'date:Y-m-d', 'recent_infection' => 'boolean'];
    }

    /** الحقول التي لا تغيّر ما يراه المستخدم في التحليل */
    private const REVISION_SKIP = ['created_at', 'updated_at', 'created_by', 'deleted_at'];

    public function results(): HasMany
    {
        return $this->hasMany(LabResult::class, 'panel_id');
    }

    /** علاج 2.1 (قبل العلاج)، ولو أُرشف: الارتباط التاريخي يبقى */
    public function treatment(): BelongsTo
    {
        return $this->belongsTo(Treatment::class)->withTrashed();
    }

    /** جلسة 3.3 (يوم التسريب)، ولو أُرشفت */
    public function infusion(): BelongsTo
    {
        return $this->belongsTo(Infusion::class)->withTrashed();
    }

    /**
     * بصمة التحليل كما هو محفوظ الآن (كما في Infusion::revision): صفه بتاريخه وسياقه وارتباطاته والعدوى والتفسير والتحاليل الأخرى،
     * ونتائجه بكل أنواعها مرتبة بالتحليل. التعديل والحذف يرسلان البصمة التي رآها المستخدم، فلا يُكتب فوق تغيير لم يره
     * (ومنه تعديل WBC أو ALC أو ANC من جلسة التسريب). تُقرأ من قاعدة البيانات مباشرة بقيمها الخام، لا من نسخة في الذاكرة.
     */
    public function revision(): string
    {
        $raw = fn (?object $row) => $row === null ? null
            : array_map(fn ($value) => $value === null ? null : (string) $value, array_diff_key((array) $row, array_flip(self::REVISION_SKIP)));

        return hash('sha256', json_encode([
            'panel' => $raw(DB::table('lab_panels')->where('id', $this->getKey())->first()),
            'results' => DB::table('lab_results')->where('panel_id', $this->getKey())->orderBy('test_id')->get()->map($raw)->all(),
        ], JSON_UNESCAPED_UNICODE));
    }
}
