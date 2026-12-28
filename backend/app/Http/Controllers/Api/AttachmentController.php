<?php

namespace App\Http\Controllers\Api;

use App\Http\Controllers\Controller;
use App\Http\Requests\AttachmentRequest;
use App\Http\Requests\FormRules;
use App\Http\Resources\AttachmentResource;
use App\Models\Attachment;
use App\Models\AuditLog;
use App\Models\Patient;
use App\Support\Idempotency;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Http\Resources\Json\AnonymousResourceCollection;
use Illuminate\Http\Response;
use Illuminate\Support\Facades\Gate;
use Illuminate\Support\Facades\Storage;
use Illuminate\Support\Str;
use Symfony\Component\HttpFoundation\StreamedResponse;

/** مرفقات المريض. لا يوجد رابط عام لأي ملف: كل تنزيل يمر بالصلاحية ويُسجَّل. */
class AttachmentController extends Controller
{
    public function index(Request $request, Patient $patient): AnonymousResourceCollection
    {
        $filters = $request->validate(['category' => ['nullable', FormRules::lookup('attachment_category')]]);

        return AttachmentResource::collection(
            $patient->attachments()->with('creator:id,name')
                ->when($filters['category'] ?? null, fn ($query, $category) => $query->where('category', $category))
                ->latest('id')->get()
        );
    }

    public function store(AttachmentRequest $request, Patient $patient): JsonResponse
    {
        $file = $request->file('file');
        $mime = $file->getMimeType();
        $path = sprintf('patients/%d/%s.%s', $patient->id, Str::uuid(), Attachment::TYPES[$mime]);

        // الملف أولاً، ثم السجل. إن فشل السجل يُحذف الملف فلا يبقى ملف بلا سجل
        Storage::disk(Attachment::DISK)->putFileAs(dirname($path), $file, basename($path));

        try {
            return Idempotency::create($request, 'attachments', fn () => $patient->attachments()->create([
                'category' => $request->validated('category'),
                'original_name' => $this->safeName($file->getClientOriginalName(), Attachment::TYPES[$mime]),
                'file_path' => $path,
                'mime_type' => $mime,
                'size_bytes' => $file->getSize(),
            ]));
        } finally {
            if (! $patient->attachments()->withTrashed()->where('file_path', $path)->exists()) {
                Storage::disk(Attachment::DISK)->delete($path);
            }
        }
    }

    public function show(Patient $patient, Attachment $attachment): AttachmentResource
    {
        return new AttachmentResource($attachment);
    }

    public function download(Patient $patient, Attachment $attachment): StreamedResponse
    {
        $disk = Storage::disk(Attachment::DISK);
        abort_unless($disk->exists($attachment->file_path), 404, __('attachments.missing'));
        AuditLog::record('view', $attachment);

        return $disk->download($attachment->file_path, $attachment->original_name, [
            'Content-Type' => $attachment->mime_type,
            'Cache-Control' => 'no-store, private',
            'X-Content-Type-Options' => 'nosniff',
            'Content-Security-Policy' => "default-src 'none'",
        ]);
    }

    /** حذف منطقي بصلاحية رفع النوع نفسه، مثل رفع ملف خاطئ. الملف يبقى للاستعادة من مدير النظام. */
    public function destroy(Patient $patient, Attachment $attachment): Response
    {
        Gate::authorize(Attachment::MANAGE[$attachment->category]->value);
        $attachment->delete();

        return response()->noContent();
    }

    /** اسم للعرض فقط: بلا مسار ولا محارف تحكم، وبامتداد المحتوى الفعلي */
    private function safeName(string $name, string $extension): string
    {
        $base = pathinfo(basename(str_replace('\\', '/', $name)), PATHINFO_FILENAME);
        $base = trim(preg_replace(['/[\x00-\x1F\x7F"\/\\\\:*?<>|]+/u', '/\s+/u'], ' ', $base) ?? '');

        return Str::limit($base !== '' ? $base : 'attachment', 200, '').'.'.$extension;
    }
}
