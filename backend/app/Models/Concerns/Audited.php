<?php

namespace App\Models\Concerns;

use App\Models\AuditLog;
use Illuminate\Support\Arr;

/** يسجّل كل إضافة وتعديل وحذف واستعادة في audit_logs. */
trait Audited
{
    private const NOT_AUDITED = ['created_at', 'updated_at', 'deleted_at', 'created_by'];

    protected static function bootAudited(): void
    {
        static::created(fn (self $model) => AuditLog::record(
            'create', $model, new: Arr::except($model->getAttributes(), self::NOT_AUDITED)
        ));

        static::updated(function (self $model) {
            $new = Arr::except($model->getChanges(), self::NOT_AUDITED);

            if ($new) {
                AuditLog::record('update', $model, Arr::only($model->getRawOriginal(), array_keys($new)), $new);
            }
        });

        static::deleted(fn (self $model) => AuditLog::record('delete', $model));

        if (method_exists(static::class, 'restored')) {
            static::restored(fn (self $model) => AuditLog::record('restore', $model));
        }
    }

    /**
     * يستبدل قائمة اختيار متعدد (جدول بلا id) ويسجّل التغيير على السجل الأب.
     *
     * @param  list<array<string, mixed>>  $rows
     */
    public function replaceList(string $relation, array $rows): void
    {
        $columns = $this->$relation()->getRelated()->getFillable();
        $normalize = fn ($rows) => collect($rows)
            ->map(fn ($row) => collect($columns)->mapWithKeys(fn ($column) => [$column => $row[$column] ?? null])->all())
            ->sortBy(fn ($row) => json_encode($row))->values()->all();

        $old = $normalize($this->$relation()->get());
        $new = $normalize($rows);

        if ($old === $new) {
            return;
        }

        $this->$relation()->delete();
        $this->$relation()->createMany($new);
        AuditLog::record('update', $this, [$relation => $old], [$relation => $new]);
    }

    /**
     * يطابق سجلات لها id مع القائمة المرسلة: يعدّل الموجود، ويضيف الجديد، ويحذف الناقص (soft delete).
     *
     * @param  list<array<string, mixed>>  $rows
     */
    public function syncRecords(string $relation, array $rows): void
    {
        $existing = $this->$relation()->get()->keyBy('id');

        foreach ($rows as $row) {
            $id = $row['id'] ?? null;
            $values = Arr::except($row, 'id');
            $id ? $existing->pull($id)->update($values) : $this->$relation()->create($values);
        }

        $existing->each->delete();
    }
}
