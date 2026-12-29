<?php

namespace App\Models;

use App\Models\Concerns\Audited;
use App\Models\Concerns\HasCreator;
use Illuminate\Database\Eloquent\Collection;
use Illuminate\Database\Eloquent\Model;
use Illuminate\Database\Eloquent\Relations\BelongsTo;
use Illuminate\Database\Eloquent\Relations\HasMany;
use Illuminate\Database\Eloquent\Relations\HasOne;
use Illuminate\Database\Eloquent\SoftDeletes;
use Illuminate\Support\Facades\DB;

/** 3.3 تسريبة Rituximab */
class Infusion extends Model
{
    use Audited, HasCreator, SoftDeletes;

    public const LISTS = ['premedications', 'reactions', 'actions'];

    /** تحاليل يوم التسريب في السجل الورقي (3.3)، تُحفظ في نظام التحاليل (lab_panels بسياق infusion) لا في أعمدة التسريبة */
    public const LAB_CODES = ['WBC', 'ALC', 'ANC'];

    /** الحقول التي لا تغيّر ما يراه المستخدم في الجلسة */
    private const REVISION_SKIP = ['created_at', 'updated_at', 'created_by', 'deleted_at'];

    protected $guarded = [];

    protected function casts(): array
    {
        return ['infusion_date' => 'date:Y-m-d'] + array_fill_keys([
            'disease_activity_since_last', 'relapse_since_last', 'recent_infection', 'dose_completed',
            'had_reaction', 'was_stopped', 'was_resumed', 'post_infusion_effects',
        ], 'boolean');
    }

    public function premedications(): HasMany
    {
        return $this->hasMany(InfusionPremedication::class);
    }

    public function reactions(): HasMany
    {
        return $this->hasMany(InfusionReaction::class);
    }

    public function actions(): HasMany
    {
        return $this->hasMany(InfusionReactionAction::class);
    }

    public function assessment(): HasOne
    {
        return $this->hasOne(NeuroAssessment::class);
    }

    /** الموعد الذي أكملته هذه التسريبة */
    public function appointment(): HasOne
    {
        return $this->hasOne(Appointment::class, 'infusion_id');
    }

    public function treatment(): BelongsTo
    {
        return $this->belongsTo(Treatment::class)->withTrashed();
    }

    /** كل التحاليل المرتبطة بالجلسة (قد يُربط بها من سجل التحاليل تحليل بتاريخ آخر). نموذج الجلسة يدير تحليل يومها وحده: dayPanels */
    public function labPanels(): HasMany
    {
        return $this->hasMany(LabPanel::class)->orderBy('id');
    }

    /**
     * تحليل يوم الجلسة: المرتبط بها وتاريخه تاريخ الجلسة. القراءة (InfusionResource) والكتابة (InfusionController::saveLabs) تختاران به معاً.
     * واحد = يديره نموذج الجلسة (WBC وALC وANC فقط). أكثر من واحد = لا يُختار أحدها اعتباطاً. تحليل مرتبط بتاريخ آخر لا يمسه النموذج.
     *
     * @param  Collection<int, LabPanel>  $panels
     * @return Collection<int, LabPanel>
     */
    public static function dayPanels(Collection $panels, string $date): Collection
    {
        return $panels->filter(fn (LabPanel $panel) => $panel->panel_date?->toDateString() === $date)->values();
    }

    /** التسريب القادم الذي حددته هذه التسريبة */
    public function nextAppointment(): HasOne
    {
        return $this->hasOne(Appointment::class, 'source_infusion_id')->where('status', '<>', 'cancelled')->latest('id');
    }

    /**
     * بصمة الجلسة كما هي محفوظة الآن (كما في Visit::revision وTreatment::revisions): صفها وقوائمها بتفاصيلها، وتقييمها العصبي،
     * والموعد الذي أكملته والمواعيد التي حددتها بحالاتها، وعلاجها وملف Rituximab كما هما، وتحاليلها المرتبطة.
     * تعديل الجلسة وحذفها يرسلان البصمة التي رآها المستخدم، فلا يُكتب فوق تغيير لم يره، ولو تغيّر سجل مرتبط فقط.
     * تُقرأ من قاعدة البيانات مباشرة بقيمها الخام وترتيب ثابت، لا من نسخة في الذاكرة.
     */
    public function revision(): string
    {
        $id = $this->getKey();
        $raw = fn (?object $row) => $row === null ? null
            : array_map(fn ($value) => $value === null ? null : (string) $value, array_diff_key((array) $row, array_flip(self::REVISION_SKIP)));
        $list = fn (string $table, string $key) => DB::table($table)->where('infusion_id', $id)->orderBy($key)->get()->map($raw)->all();
        $row = DB::table('infusions')->where('id', $id)->first();
        $panels = DB::table('lab_panels')->where('infusion_id', $id)->whereNull('deleted_at')->orderBy('id')->get();

        return hash('sha256', json_encode([
            'infusion' => $raw($row),
            'premedications' => $list('infusion_premedications', 'premedication'),
            'reactions' => $list('infusion_reactions', 'reaction'),
            'actions' => $list('infusion_reaction_actions', 'action'),
            'assessment' => $raw(DB::table('neuro_assessments')->where('infusion_id', $id)->whereNull('deleted_at')->orderBy('id')->first()),
            'appointments' => Appointment::where('infusion_id', $id)->orWhere('source_infusion_id', $id)->orderBy('id')->get()
                ->mapWithKeys(fn (Appointment $appointment) => [$appointment->id => [$appointment->revision(), $appointment->getRawOriginal('source_infusion_id')]])->all(),
            'treatment' => $row === null ? null : [
                $raw(DB::table('treatments')->where('id', $row->treatment_id)->first()),
                $raw(DB::table('rituximab_profiles')->where('treatment_id', $row->treatment_id)->first()),
            ],
            'labs' => $panels->map(fn (object $panel) => [
                $raw($panel), DB::table('lab_results')->where('panel_id', $panel->id)->orderBy('test_id')->get()->map($raw)->all(),
            ])->all(),
        ], JSON_UNESCAPED_UNICODE));
    }
}
