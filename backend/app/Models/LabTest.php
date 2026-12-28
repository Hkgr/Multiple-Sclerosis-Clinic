<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Model;

/** قائمة التحاليل المعتمدة ووحداتها */
class LabTest extends Model
{
    public $timestamps = false;

    protected $guarded = [];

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
