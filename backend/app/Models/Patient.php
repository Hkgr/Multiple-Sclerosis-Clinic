<?php

namespace App\Models;

use App\Models\Concerns\Audited;
use App\Models\Concerns\HasCreator;
use Illuminate\Database\Eloquent\Casts\Attribute;
use Illuminate\Database\Eloquent\Model;
use Illuminate\Database\Eloquent\Relations\HasMany;
use Illuminate\Database\Eloquent\Relations\HasOne;
use Illuminate\Database\Eloquent\SoftDeletes;

class Patient extends Model
{
    use Audited, HasCreator, SoftDeletes;

    // الحقول تمر دائماً عبر Form Request، فلا يصل هنا إلا المتحقق منه
    protected $guarded = [];

    protected function casts(): array
    {
        return [
            'registration_date' => 'date:Y-m-d',
            'consent_date' => 'date:Y-m-d',
            'follow_up_status_date' => 'date:Y-m-d',
            'pack_years' => 'float',
            'height_cm' => 'float',
            'weight_kg' => 'float',
            'research_consent' => 'boolean',
            'no_comorbidities' => 'boolean',
            'no_known_allergies' => 'boolean',
        ];
    }

    /**
     * آخر 3 محارف من الرقم الوطني للتمييز بين المرضى، أو null للرقم الأقصر من 7 حتى لا يُكشف معظمه.
     * القائمة والتصدير والبطاقة المطبوعة لا تحمل غيرها.
     */
    /**
     * بصمة الحالة الإنجابية وحدها: تبويب الحمل ونموذج البيانات الشخصية يرسلانها مع تغيير الحالة،
     * فلا يكتب أحدهما فوق حالة عدّلها غيره بعد أن فتح النموذج (409 reproductive_status_changed).
     */
    public function reproductiveRevision(): string
    {
        return hash('sha256', json_encode([$this->getKey(), $this->getRawOriginal('reproductive_status')]));
    }

    public function nationalIdTail(): ?string
    {
        return mb_strlen((string) $this->national_id) >= 7 ? mb_substr($this->national_id, -3) : null;
    }

    /** رمز العرض في لوحة التحكم، مثل MS-0142. مشتق من id ولا يتغير */
    protected function code(): Attribute
    {
        return Attribute::get(fn () => sprintf('MS-%04d', $this->id));
    }

    public function comorbidities(): HasMany
    {
        return $this->hasMany(PatientComorbidity::class);
    }

    public function allergies(): HasMany
    {
        return $this->hasMany(PatientAllergy::class);
    }

    public function medications(): HasMany
    {
        return $this->hasMany(PatientMedication::class);
    }

    public function history(): HasOne
    {
        return $this->hasOne(DiseaseHistory::class);
    }

    /** كل التشخيصات، والأحدث أولاً */
    public function diagnoses(): HasMany
    {
        return $this->hasMany(Diagnosis::class)->latest('id');
    }

    /** 1.4 فحوص التشخيص، والأحدث أولاً */
    public function diagnosticTests(): HasMany
    {
        return $this->hasMany(DiagnosticTest::class)->latest('test_date')->latest('id');
    }

    public function visits(): HasMany
    {
        return $this->hasMany(Visit::class);
    }

    public function treatments(): HasMany
    {
        return $this->hasMany(Treatment::class);
    }

    public function infusions(): HasMany
    {
        return $this->hasMany(Infusion::class);
    }

    public function assessments(): HasMany
    {
        return $this->hasMany(NeuroAssessment::class);
    }

    /** 2.1 و 5.3 التحاليل */
    public function labs(): HasMany
    {
        return $this->hasMany(LabPanel::class);
    }

    /** 2.2 */
    public function vaccines(): HasMany
    {
        return $this->hasMany(PatientVaccine::class)->orderBy('vaccine');
    }

    /** 2.3 */
    public function pregnancies(): HasMany
    {
        return $this->hasMany(Pregnancy::class);
    }

    /** 5.1 */
    public function relapses(): HasMany
    {
        return $this->hasMany(Relapse::class);
    }

    public function attachments(): HasMany
    {
        return $this->hasMany(Attachment::class);
    }

    public function currentDiagnosis(): HasOne
    {
        return $this->hasOne(Diagnosis::class)->where('is_current', true);
    }
}
