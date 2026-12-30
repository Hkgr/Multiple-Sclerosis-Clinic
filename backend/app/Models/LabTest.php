<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Model;

/** قائمة التحاليل المعتمدة ووحداتها */
class LabTest extends Model
{
    public $timestamps = false;

    protected $guarded = [];

    /**
     * مجموعات العرض كما في السجل الورقي (2.1 و5.3): صورة الدم والمناعة، ووظائف الأعضاء والفيتامينات، وفحوص العدوى.
     * تنظيم للعرض فقط، لا قاعدة طبية. تحليل يُضاف لاحقاً بلا مجموعة يظهر في «other».
     */
    public const GROUPS = [
        'blood' => ['WBC', 'HB', 'PLT', 'ANC', 'ALC', 'IGG'],
        'organs' => ['ALT', 'AST', 'CREATININE', 'VIT_D', 'VIT_B12', 'TSH'],
        'infection' => ['HBSAG', 'ANTI_HBC', 'ANTI_HBS', 'HIV', 'HCV', 'TB_QUANTIFERON', 'TB_TUBERCULIN', 'TB_CHEST_XRAY', 'VZV_IGG'],
    ];

    /**
     * تحاليل أوقفت العيادة إدخالها (رد المشفى على استفسارات السجل: حذف CD19 وCD20 وIgM الكلي وIgG الكلي؛ الثلاثة الأولى لم تُضف أصلاً).
     * IGG هنا هو IgG الكلي، وليس VZV_IGG (أضداد الحماق) الذي يبقى متاحاً. الصف المرجعي لا يُحذف لأن نتائج تاريخية قد تشير إليه:
     * القيم المحفوظة تُعرض وتبقى كما هي عند تعديل التحليل، ولا تُقبل قيمة جديدة. الإيقاف هنا في الكود، فإعادة تشغيل
     * ReferenceDataSeeder (التي تضيف الناقص فقط) لا تعيد إتاحته.
     */
    public const RETIRED = ['IGG'];

    /** تحاليل رقمية تقبل «لم يُجرَ» (رد المشفى: فيتامين D). تُحفظ not_done في qualitative_result والقيمة الرقمية فارغة */
    public const NOT_DONE = ['VIT_D'];

    public function isRetired(): bool
    {
        return in_array($this->code, self::RETIRED, true);
    }

    public function allowsNotDone(): bool
    {
        return $this->result_type === 'numeric' && in_array($this->code, self::NOT_DONE, true);
    }

    public function group(): string
    {
        return collect(self::GROUPS)->search(fn (array $codes) => in_array($this->code, $codes, true)) ?: 'other';
    }

    /** عمود lab_results الذي تُحفظ فيه القيمة */
    public function valueColumn(): string
    {
        return ['numeric' => 'numeric_value', 'qualitative' => 'qualitative_result', 'text' => 'text_value'][$this->result_type];
    }

    public function maxValue(): ?int
    {
        return $this->result_type === 'numeric' ? (LabPanel::MAX[$this->code] ?? LabPanel::MAX_OTHER) : null;
    }
}
