<?php

namespace App\Http\Controllers\Api;

use App\Http\Controllers\Controller;
use App\Http\Requests\FormRules;
use App\Http\Resources\AlertResource;
use App\Models\Alert;
use App\Models\AuditLog;
use App\Services\AlertService;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Http\Resources\Json\AnonymousResourceCollection;
use Illuminate\Http\Response;
use Illuminate\Support\Facades\DB;

class AlertController extends Controller
{
    public function __construct(private AlertService $alerts) {}

    public function index(Request $request): AnonymousResourceCollection
    {
        $filters = $request->validate([
            'status' => ['nullable', 'in:open,handled,resolved'],
            'level' => ['nullable', FormRules::lookup('alert_level')],
            'rule' => ['nullable', FormRules::lookup('alert_rule')],
            'patient_id' => ['nullable', 'integer'],
            'per_page' => ['nullable', 'integer', 'between:1,100'],
        ]);
        $this->alerts->refreshIfStale();

        $query = $this->withReadState($request)->with(['patient', 'handler']);

        match ($filters['status'] ?? 'open') {
            'open' => $query->open()->orderBy('level')->latest('raised_at'), // ENUM يُرتَّب من الأشد
            'handled' => $query->whereNull('resolved_at')->whereNotNull('handled_at')->latest('handled_at'),
            'resolved' => $query->whereNotNull('resolved_at')->latest('resolved_at'),
        };

        foreach (['level', 'rule', 'patient_id'] as $column) {
            $query->when($filters[$column] ?? null, fn ($q, $value) => $q->where($column, $value));
        }

        return AlertResource::collection($query->latest('id')->paginate($filters['per_page'] ?? 25)->withQueryString());
    }

    /** أعداد المفتوح: للجرس ولبطاقات لوحة التحكم المجمّعة. */
    public function summary(Request $request): JsonResponse
    {
        $this->alerts->refreshIfStale();
        $rules = Alert::open()->groupBy('rule', 'level')->orderBy('level')->orderBy('rule')
            ->get(['rule', 'level', DB::raw('COUNT(*) as count')])
            ->map(fn ($row) => ['rule' => $row->rule, 'level' => $row->level, 'count' => (int) $row->count]);

        return response()->json(['data' => [
            'open' => $rules->sum('count'),
            'unread' => Alert::open()->unreadBy($request->user())->count(),
            'levels' => collect(Alert::LEVELS)->mapWithKeys(fn ($level) => [$level => $rules->where('level', $level)->sum('count')]),
            'rules' => $rules,
        ]]);
    }

    /** بلا ids: كل المفتوح. القراءة لكل مستخدم وحده، ولا تُغلق التنبيه. */
    public function read(Request $request): Response
    {
        $data = $request->validate(['ids' => ['sometimes', 'array', 'max:100'], 'ids.*' => ['integer']]);
        $user = $request->user();

        $ids = Alert::open()->unreadBy($user)->when(isset($data['ids']), fn ($q) => $q->whereKey($data['ids']))->pluck('id');
        DB::table('alert_reads')->insertOrIgnore($ids->map(fn ($id) => ['alert_id' => $id, 'user_id' => $user->id])->all());

        return response()->noContent();
    }

    public function handle(Request $request, Alert $alert): AlertResource
    {
        $data = $request->validate(['note' => [$alert->level === 'critical' ? 'required' : 'nullable', 'string', 'max:500']]);
        abort_if($alert->resolved_at !== null, 409, __('alerts.resolved'));

        return $this->setHandled($request, $alert, [
            'handled_at' => now(), 'handled_by' => $request->user()->id, 'handled_note' => $data['note'] ?? null,
        ]);
    }

    /** تراجع عن المراجعة. */
    public function reopen(Request $request, Alert $alert): AlertResource
    {
        return $this->setHandled($request, $alert, ['handled_at' => null, 'handled_by' => null, 'handled_note' => null]);
    }

    private function setHandled(Request $request, Alert $alert, array $values): AlertResource
    {
        DB::transaction(function () use ($alert, $values) {
            $old = $alert->only(['handled_by', 'handled_note']);
            $alert->update($values);
            AuditLog::record('update', $alert, $old, $alert->only(['handled_by', 'handled_note']));
        });

        return new AlertResource($this->withReadState($request)->findOrFail($alert->id));
    }

    private function withReadState(Request $request)
    {
        return Alert::query()->withExists(['readers as is_read' => fn ($q) => $q->whereKey($request->user()->id)]);
    }
}
