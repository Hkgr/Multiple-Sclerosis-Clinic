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

/** 3.1 العلاج المعدِّل لسير المرض */
class Treatment extends Model
{
    use Audited, HasCreator, SoftDeletes;

    protected $guarded = [];

    protected function casts(): array
    {
        return [
            'start_date' => 'date:Y-m-d',
            'stop_date' => 'date:Y-m-d',
            'edss_at_start' => 'float',
            'is_current' => 'boolean',
        ];
    }

    public function medication(): BelongsTo
    {
        return $this->belongsTo(Medication::class);
    }

    public function rituximab(): HasOne
    {
        return $this->hasOne(RituximabProfile::class);
    }

    public function infusions(): HasMany
    {
        return $this->hasMany(Infusion::class);
    }

    /** الحقول التي لا تغيّر ما يراه الطبيب في العلاج */
    private const REVISION_SKIP = ['created_at', 'updated_at', 'created_by', 'deleted_at'];

    public function revision(): string
    {
        return self::revisions([$this->getKey()])[$this->getKey()];
    }

    /**
     * بصمة كل علاج كما هو محفوظ الآن (كما في Visit::revision): صفه، وملف Rituximab، وتسريباته بحالتها (قائمة أو محذوفة مؤرشفة)،
     * لأنها تقرر إمكانية تغيير الدواء والحذف. التعديل والإيقاف والحذف ترسل البصمة التي رآها المستخدم، فلا يُكتب فوق تغيير لم يره.
     * من قاعدة البيانات مباشرة بقيمها الخام، بثلاثة استعلامات لكل العلاجات معاً (لا استعلام لكل علاج في القائمة).
     *
     * @param  list<int>  $ids
     * @return array<int, string>
     */
    public static function revisions(array $ids): array
    {
        if ($ids === []) {
            return [];
        }

        $raw = fn (?object $row) => $row === null ? null
            : array_map(fn ($value) => $value === null ? null : (string) $value, array_diff_key((array) $row, array_flip(self::REVISION_SKIP)));
        $rows = DB::table('treatments')->whereIn('id', $ids)->get()->keyBy('id');
        $profiles = DB::table('rituximab_profiles')->whereIn('treatment_id', $ids)->get()->keyBy('treatment_id');
        $infusions = DB::table('infusions')->whereIn('treatment_id', $ids)->orderBy('id')->get(['id', 'treatment_id', 'deleted_at'])->groupBy('treatment_id');

        return collect($ids)->mapWithKeys(fn (int $id) => [$id => hash('sha256', json_encode([
            'treatment' => $raw($rows->get($id)),
            'rituximab' => $raw($profiles->get($id)),
            'infusions' => ($infusions->get($id) ?? collect())->map(fn ($row) => [(int) $row->id, $row->deleted_at !== null])->values()->all(),
        ], JSON_UNESCAPED_UNICODE))])->all();
    }
}
