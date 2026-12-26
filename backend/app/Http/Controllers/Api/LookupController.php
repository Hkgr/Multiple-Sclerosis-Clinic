<?php

namespace App\Http\Controllers\Api;

use App\Http\Controllers\Controller;
use App\Models\User;
use Illuminate\Http\JsonResponse;
use Illuminate\Support\Facades\DB;

/** كل القوائم اللازمة للنماذج بطلب واحد، لتحفظها الواجهة. */
class LookupController extends Controller
{
    public function __invoke(): JsonResponse
    {
        return response()->json(['data' => [
            'options' => DB::table('lookup_options')->orderBy('category')->orderBy('sort_order')->get()
                ->groupBy('category')
                ->map(fn ($rows) => $rows->map(fn ($row) => [
                    'code' => $row->code, 'label_ar' => $row->label_ar, 'label_en' => $row->label_en,
                ])),
            'hospitals' => DB::table('hospitals')->orderBy('id')->get(),
            'medications' => DB::table('medications')->orderBy('id')->get(),
            'doctors' => User::where('is_active', true)->whereRelation('role', 'code', 'doctor')->orderBy('name')->get(['id', 'name']),
        ]]);
    }
}
