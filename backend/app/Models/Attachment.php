<?php

namespace App\Models;

use App\Enums\Permission;
use App\Models\Concerns\Audited;
use App\Models\Concerns\HasCreator;
use Illuminate\Database\Eloquent\Model;
use Illuminate\Database\Eloquent\Relations\BelongsTo;
use Illuminate\Database\Eloquent\SoftDeletes;

/**
 * مرفق للمريض: موافقة بحثية موقّعة الآن، وتقارير MRI والتحاليل لاحقاً.
 * الملف في قرص attachments الخاص، ومساره لا يخرج من الخادم.
 */
class Attachment extends Model
{
    use Audited, HasCreator, SoftDeletes;

    public const DISK = 'attachments';

    /** الامتداد المحفوظ حسب نوع المحتوى الفعلي، لا حسب اسم الملف */
    public const TYPES = [
        'application/pdf' => 'pdf',
        'image/jpeg' => 'jpg',
        'image/png' => 'png',
    ];

    public const MAX_KB = 10240;

    /** من يرفع كل نوع ويحذفه. MRI والتحاليل لوحداتها القادمة */
    public const MANAGE = [
        'research_consent' => Permission::ManagePatients,
        'other' => Permission::ManagePatients,
        'mri' => Permission::ManageClinical,
        'lab' => Permission::ManageCare,
    ];

    protected $guarded = [];

    protected function casts(): array
    {
        return ['size_bytes' => 'integer'];
    }

    public function creator(): BelongsTo
    {
        return $this->belongsTo(User::class, 'created_by');
    }

    /**
     * أصغر الحدّين: حد النظام وحد PHP على الخادم، حتى تعرف الواجهة الحد الفعلي قبل الرفع.
     */
    public static function maxKilobytes(): int
    {
        // 0 في post_max_size يعني بلا حد
        $limits = array_filter([self::iniBytes('upload_max_filesize'), self::iniBytes('post_max_size')], fn (int $bytes) => $bytes > 0);

        return (int) min(self::MAX_KB, ...array_map(fn (int $bytes) => intdiv($bytes, 1024), $limits));
    }

    private static function iniBytes(string $name): int
    {
        $value = trim((string) ini_get($name));
        $number = (int) $value;

        return match (strtolower(substr($value, -1))) {
            'g' => $number * 1024 ** 3,
            'm' => $number * 1024 ** 2,
            'k' => $number * 1024,
            default => $number,
        };
    }
}
