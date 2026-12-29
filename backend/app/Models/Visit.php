<?php

namespace App\Models;

use App\Models\Concerns\Audited;
use App\Models\Concerns\HasCreator;
use Illuminate\Database\Eloquent\Model;
use Illuminate\Database\Eloquent\Relations\BelongsTo;
use Illuminate\Database\Eloquent\Relations\HasMany;
use Illuminate\Database\Eloquent\Relations\HasOne;
use Illuminate\Database\Eloquent\SoftDeletes;
use Illuminate\Support\Facades\DB;

class Visit extends Model
{
    use Audited, HasCreator, SoftDeletes;

    public const LISTS = ['answers', 'symptoms', 'orders', 'referrals'];

    protected $guarded = [];

    protected function casts(): array
    {
        return ['visit_date' => 'date:Y-m-d', 'weight_kg' => 'float'];
    }

    /** العلاج وقت الزيارة، ولو حُذف لاحقاً: اسمه يبقى في سجل الزيارة */
    public function treatment(): BelongsTo
    {
        return $this->belongsTo(Treatment::class)->withTrashed();
    }

    public function doctor(): BelongsTo
    {
        return $this->belongsTo(User::class);
    }

    public function answers(): HasMany
    {
        return $this->hasMany(VisitAnswer::class);
    }

    public function symptoms(): HasMany
    {
        return $this->hasMany(VisitSymptom::class);
    }

    public function orders(): HasMany
    {
        return $this->hasMany(VisitOrder::class);
    }

    public function referrals(): HasMany
    {
        return $this->hasMany(VisitReferral::class);
    }

    public function assessment(): HasOne
    {
        return $this->hasOne(NeuroAssessment::class);
    }

    /** الموعد الذي أكملته هذه الزيارة */
    public function appointment(): HasOne
    {
        return $this->hasOne(Appointment::class, 'visit_id');
    }

    /** الموعد القادم الذي حددته هذه الزيارة (آخر موعد غير ملغى) */
    public function nextAppointment(): HasOne
    {
        return $this->hasOne(Appointment::class, 'source_visit_id')->where('status', '<>', 'cancelled')->latest('id');
    }

    /** الحقول التي لا تغيّر ما يراه الطبيب في الزيارة */
    private const REVISION_SKIP = ['created_at', 'updated_at', 'created_by', 'deleted_at'];

    /**
     * بصمة الزيارة كما هي محفوظة الآن (كما في Appointment::revision و Diagnosis::revision): صفها وقوائمها وتقييمها العصبي،
     * والموعد الذي أكملته والمواعيد التي حددتها بحالاتها. تعديل الزيارة وحذفها يرسلان البصمة التي رآها المستخدم،
     * فلا يُكتب فوق تغيير لم يره، ولو تغيّر سجل مرتبط فقط (موعد نقله الاستقبال) دون صف الزيارة.
     * تُقرأ من قاعدة البيانات مباشرة بقيمها الخام وترتيب ثابت، لا من نسخة في الذاكرة.
     */
    public function revision(): string
    {
        $id = $this->getKey();
        $raw = fn (?object $row) => $row === null ? null
            : array_map(fn ($value) => $value === null ? null : (string) $value, array_diff_key((array) $row, array_flip(self::REVISION_SKIP)));
        $list = fn (string $table, string $key) => DB::table($table)->where('visit_id', $id)->orderBy($key)->get()->map($raw)->all();

        return hash('sha256', json_encode([
            'visit' => $raw(DB::table('visits')->where('id', $id)->first()),
            'answers' => $list('visit_answers', 'question'),
            'symptoms' => $list('visit_symptoms', 'symptom'),
            'orders' => $list('visit_orders', 'order_type'),
            'referrals' => $list('visit_referrals', 'specialty'),
            'assessment' => $raw(DB::table('neuro_assessments')->where('visit_id', $id)->whereNull('deleted_at')->orderBy('id')->first()),
            'appointments' => Appointment::where('visit_id', $id)->orWhere('source_visit_id', $id)->orderBy('id')->get()
                ->mapWithKeys(fn (Appointment $appointment) => [$appointment->id => [$appointment->revision(), $appointment->getRawOriginal('source_visit_id')]])->all(),
        ], JSON_UNESCAPED_UNICODE));
    }
}
