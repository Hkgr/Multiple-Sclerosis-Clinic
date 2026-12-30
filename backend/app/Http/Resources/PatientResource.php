<?php

namespace App\Http\Resources;

use App\Models\Patient;
use Illuminate\Http\Request;
use Illuminate\Http\Resources\Json\JsonResource;
use Illuminate\Support\Arr;

/** @mixin Patient */
class PatientResource extends JsonResource
{
    private const HIDDEN = ['patient_id', 'diagnosis_id', 'current_patient_id', 'created_by', 'created_at', 'updated_at', 'deleted_at'];

    public function toArray(Request $request): array
    {
        $this->resource->loadMissing(['comorbidities', 'allergies', 'medications', 'history.symptoms', 'diagnoses.findings', 'diagnosticTests']);

        return [
            'code' => $this->code,
            ...Arr::except($this->resource->attributesToArray(), ['created_by', 'deleted_at']),
            // يُرسل مع تغيير الحالة الإنجابية (تبويب الحمل أو البيانات الشخصية)
            'reproductive_revision' => $this->resource->reproductiveRevision(),
            'comorbidities' => $this->rows($this->comorbidities),
            'allergies' => $this->rows($this->allergies),
            'medications' => $this->rows($this->medications),
            'history' => $this->history ? [
                ...$this->rows([$this->history])[0],
                'symptoms' => $this->rows($this->history->symptoms),
            ] : null,
            'diagnoses' => $this->diagnoses->map(fn ($diagnosis) => [
                ...$this->rows([$diagnosis])[0],
                'findings' => $this->rows($diagnosis->findings),
                // يُرسل مع التصحيح: يرفض الخادم (409) تصحيحاً فُتح على نسخة تغيّرت بعده
                'revision' => $diagnosis->revision(),
            ]),
            'diagnostic_tests' => $this->rows($this->diagnosticTests),
        ];
    }

    private function rows(iterable $models): array
    {
        return collect($models)->map(fn ($model) => Arr::except($model->attributesToArray(), self::HIDDEN))->values()->all();
    }
}
