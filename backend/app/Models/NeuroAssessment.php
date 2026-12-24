<?php

namespace App\Models;

use App\Models\Concerns\Audited;
use App\Models\Concerns\HasCreator;
use Illuminate\Database\Eloquent\Model;
use Illuminate\Database\Eloquent\SoftDeletes;

/** 1.5 التقييم العصبي وEDSS: مستقل (أساسي) أو ضمن زيارة */
class NeuroAssessment extends Model
{
    use Audited, HasCreator, SoftDeletes;

    protected $guarded = [];

    protected function casts(): array
    {
        return [
            'assessment_date' => 'date:Y-m-d',
            'edss' => 'float',
            'visual_acuity_right' => 'float',
            'visual_acuity_left' => 'float',
            't25fw_trial1_sec' => 'float',
            't25fw_trial2_sec' => 'float',
            'rapd' => 'boolean',
            't25fw_unable' => 'boolean',
        ];
    }
}
