<?php

namespace App\Http\Resources;

use App\Models\Attachment;
use Illuminate\Http\Request;
use Illuminate\Http\Resources\Json\JsonResource;

/**
 * بيانات المرفق دون مسار الملف على الخادم. التنزيل عبر
 * GET /patients/{patient}/attachments/{attachment}/file فقط.
 *
 * @mixin Attachment
 */
class AttachmentResource extends JsonResource
{
    public function toArray(Request $request): array
    {
        $this->resource->loadMissing('creator:id,name');

        return [
            'id' => $this->id,
            'category' => $this->category,
            'original_name' => $this->original_name,
            'mime_type' => $this->mime_type,
            'size_bytes' => $this->size_bytes,
            'created_at' => $this->created_at?->toIso8601String(),
            'created_by' => $this->creator?->only(['id', 'name']),
        ];
    }
}
