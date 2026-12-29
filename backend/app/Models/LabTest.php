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
