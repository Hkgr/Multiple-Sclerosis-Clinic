<?php

namespace Tests\Feature;

use App\Http\Requests\PatientRequest;
use App\Models\Attachment;
use App\Models\DiagnosticTest;
use App\Models\IdempotencyKey;
use App\Models\Patient;
use App\Models\Role;
use App\Models\User;
use App\Support\Idempotency;
use Database\Seeders\ReferenceDataSeeder;
use Illuminate\Database\QueryException;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Http\Request;
use Illuminate\Http\UploadedFile;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Storage;
use Illuminate\Support\Str;
use PHPUnit\Framework\Attributes\DataProvider;
use RuntimeException;
use Tests\TestCase;

/** إكمال المرحلة 3B: الدقة، والتكرار، وإعادة المحاولة الآمنة، والتقييم الأساسي، والمرفقات. */
class PatientRegistrationTest extends TestCase
{
    use RefreshDatabase;

    protected function setUp(): void
    {
        parent::setUp();
        $this->travelTo('2026-12-28 10:00:00');
        $this->seed(ReferenceDataSeeder::class);
        $this->actingAsRole('doctor');
        Storage::fake(Attachment::DISK);
    }

    /* ───────────── 1.1 تاريخ التسجيل والرقم الوطني ───────────── */

    public function test_registration_date_accepts_month_or_year_precision(): void
    {
        $month = $this->register(['national_id' => '1', 'registration_date' => '2024-03-01', 'registration_date_precision' => 'month']);
        $year = $this->register(['national_id' => '2', 'registration_date' => '2019-01-01', 'registration_date_precision' => 'year']);
        $exact = $this->register(['national_id' => '3']);

        $this->assertSame(['2024-03-01', 'month'], [$month['registration_date'], $month['registration_date_precision']]);
        $this->assertSame(['2019-01-01', 'year'], [$year['registration_date'], $year['registration_date_precision']]);
        $this->assertSame('day', $exact['registration_date_precision']);
        $this->getJson('/api/patients?search=2')->assertJsonPath('data.0.registration_date_precision', 'year');
    }

    #[DataProvider('impreciseDates')]
    public function test_a_partial_date_must_be_the_first_day_of_its_period(string $date, string $precision): void
    {
        $this->postJson('/api/patients', $this->payload(['registration_date' => $date, 'registration_date_precision' => $precision]))
            ->assertJsonValidationErrors('registration_date');
        $this->postJson('/api/patients', $this->payload(['diagnosis' => ['diagnosis' => 'ms', 'diagnosis_date' => $date, 'diagnosis_date_precision' => $precision]]))
            ->assertJsonValidationErrors('diagnosis.diagnosis_date');
        $this->assertSame(0, Patient::count());
    }

    public static function impreciseDates(): array
    {
        return [
            'month that is not the 1st' => ['2024-03-15', 'month'],
            'year that is not 1 January' => ['2024-03-01', 'year'],
        ];
    }

    public function test_the_database_also_refuses_a_partial_date_that_is_not_the_first_day(): void
    {
        $this->expectException(QueryException::class);
        DB::table('patients')->insert($this->payload(['registration_date' => '2024-03-15', 'registration_date_precision' => 'month', 'diagnosis' => null]));
    }

    public function test_national_id_keeps_leading_zeros_and_any_digits(): void
    {
        $this->assertSame('007', $this->register(['national_id' => ' ۰۰۷ '])['national_id']);

        $this->postJson('/api/patients', $this->payload(['national_id' => '٠٠٧']))
            ->assertJsonFragment(['national_id' => [__('validation.national_id_taken', ['code' => Patient::first()->code])]]);
        $this->assertSame('8', $this->register(['national_id' => '8'])['national_id'], 'without the zeros it is another number');
    }

    public function test_a_deleted_patient_with_the_same_national_id_is_named_clearly(): void
    {
        $patient = Patient::find($this->register(['national_id' => '0042'])['id']);
        $patient->delete();

        $this->postJson('/api/patients', $this->payload(['national_id' => '0042']))
            ->assertJsonPath('errors.national_id.0', __('validation.national_id_deleted', ['code' => $patient->code]));
    }

    public function test_simulated_duplicate_inserted_after_validation_is_refused_by_the_database_constraint(): void
    {
        // محاكاة في عملية واحدة (التزامن الحقيقي في RealConcurrencyTest):
        // الطلب تجاوز التحقق ثم حُفظ مريض بالرقم نفسه قبل حفظه، فالقيد في قاعدة البيانات هو من يرفضه
        $this->app->afterResolving(PatientRequest::class, function () {
            DB::table('patients')->insert($this->payload(['national_id' => '555', 'diagnosis' => null]));
        });

        $this->postJson('/api/patients', $this->payload(['national_id' => '555', 'history' => ['first_symptom_year' => 2020]]))
            ->assertStatus(422)->assertJsonValidationErrors('national_id');
        $this->assertSame(1, Patient::where('national_id', '555')->count());
        $this->assertDatabaseCount('disease_history', 0);
    }

    public function test_consent_is_explicit_and_its_date_needs_a_yes(): void
    {
        $unrecorded = $this->register(['national_id' => '1']);
        $this->assertNull($unrecorded['research_consent']);
        $this->assertFalse($this->register(['national_id' => '2', 'research_consent' => false])['research_consent']);
        $this->assertSame('2026-12-01', $this->register(['national_id' => '3', 'research_consent' => true, 'consent_date' => '2026-12-01'])['consent_date']);

        $this->postJson('/api/patients', $this->payload(['national_id' => '4', 'consent_date' => '2026-12-01']))->assertJsonValidationErrors('consent_date');
        $this->postJson('/api/patients', $this->payload(['national_id' => '4', 'research_consent' => false, 'consent_date' => '2026-12-01']))->assertJsonValidationErrors('consent_date');
    }

    /* ───────────── 1.2 ───────────── */

    public function test_history_accepts_zeros_and_several_first_symptoms_without_a_year(): void
    {
        $patient = $this->register(['history' => [
            'relapses_before_registration' => 0, 'relapses_12m_before_registration' => 0, 'prior_dmt' => 'no',
            'symptoms' => [['neuro_system' => 'visual', 'details' => 'التهاب عصب بصري'], ['neuro_system' => 'motor_pyramidal']],
        ]]);

        $this->assertNull($patient['history']['first_symptom_year']);
        $this->assertSame([0, 0], [$patient['history']['relapses_before_registration'], $patient['history']['relapses_12m_before_registration']]);
        $this->assertCount(2, $patient['history']['symptoms']);

        $this->postJson('/api/patients', $this->payload(['national_id' => '2', 'history' => ['relapses_before_registration' => 1, 'relapses_12m_before_registration' => 2]]))
            ->assertJsonValidationErrors('history.relapses_12m_before_registration');
        $this->postJson('/api/patients', $this->payload(['national_id' => '2', 'history' => ['first_symptom_month' => 4]]))
            ->assertJsonValidationErrors('history.first_symptom_year');
    }

    /* ───────────── المعاملة الواحدة ───────────── */

    public function test_a_failure_midway_saves_nothing_and_the_same_attempt_can_be_sent_again(): void
    {
        $fail = true;
        DiagnosticTest::creating(function () use (&$fail) {
            if ($fail) {
                throw new RuntimeException('simulated failure');
            }
        });
        $payload = $this->payload([
            'allergies' => [['allergen' => 'Penicillin']], 'history' => ['first_symptom_year' => 2020],
            'diagnostic_tests' => [['test_type' => 'aqp4_igg', 'result' => 'negative', 'method' => 'cba']],
        ]);
        $key = (string) Str::uuid();

        $this->withoutExceptionHandling();
        try {
            $this->postJson('/api/patients', $payload, [Idempotency::HEADER => $key]);
            $this->fail('the simulated failure should surface');
        } catch (RuntimeException) {
        }

        foreach (['patients', 'patient_allergies', 'disease_history', 'diagnoses', 'diagnostic_tests', 'idempotency_keys'] as $table) {
            $this->assertDatabaseCount($table, 0);
        }

        $fail = false;
        $this->postJson('/api/patients', $payload, [Idempotency::HEADER => $key])->assertCreated()->assertHeaderMissing(Idempotency::REPLAYED_HEADER);
        $this->assertDatabaseCount('diagnostic_tests', 1);
    }

    /* ───────────── إعادة المحاولة الآمنة ───────────── */

    public function test_the_same_submission_sent_twice_creates_one_patient(): void
    {
        $key = (string) Str::uuid();
        $first = $this->postJson('/api/patients', $this->payload(), [Idempotency::HEADER => $key])->assertCreated();
        $again = $this->postJson('/api/patients', $this->payload(), [Idempotency::HEADER => $key])->assertCreated()
            ->assertHeader(Idempotency::REPLAYED_HEADER, 'true');

        $this->assertSame($first->json('data.id'), $again->json('data.id'));
        $this->assertSame(1, Patient::count());

        // بيانات مختلفة بالمفتاح نفسه لا تأخذ سجلاً لا يطابقها
        $this->postJson('/api/patients', $this->payload(['full_name' => 'آخر']), [Idempotency::HEADER => $key])->assertJsonValidationErrors('idempotency_key');
        // مفتاح جديد = تسجيل جديد، فيرفضه تكرار الرقم الوطني ولا يُعدّ دليلاً على المحاولة الأولى
        $this->postJson('/api/patients', $this->payload(), [Idempotency::HEADER => (string) Str::uuid()])->assertJsonValidationErrors('national_id');
        $this->postJson('/api/patients', $this->payload(), [Idempotency::HEADER => 'short'])->assertJsonValidationErrors('idempotency_key');
    }

    public function test_a_key_belongs_to_its_user(): void
    {
        $key = (string) Str::uuid();
        $this->postJson('/api/patients', $this->payload(), [Idempotency::HEADER => $key])->assertCreated();

        $this->actingAsRole('doctor');
        $this->postJson('/api/patients', $this->payload(), [Idempotency::HEADER => $key])->assertJsonValidationErrors('national_id');
    }

    public function test_simulated_same_key_saved_first_by_another_request_returns_that_record(): void
    {
        // محاكاة في عملية واحدة (التزامن الحقيقي في RealConcurrencyTest):
        // الطلب الأول حُفظ بينما كان الثاني ينتظر قفل المفتاح
        $patient = Patient::find($this->register()['id']);
        $key = (string) Str::uuid();
        $request = Request::create('/api/patients', 'POST', ['x' => 1]);
        $request->setUserResolver(fn () => auth()->user());
        $request->headers->set(Idempotency::HEADER, $key);
        $this->assertNull(Idempotency::replay($request, 'patients'));
        IdempotencyKey::create([
            'user_id' => auth()->id(), 'scope' => 'patients', 'idempotency_key' => $key,
            'request_hash' => $request->attributes->get('idempotency')['hash'], 'resource_type' => 'patients', 'resource_id' => $patient->id,
        ]);

        $created = false;
        $response = Idempotency::create($request, 'patients', function () use (&$created) {
            $created = true;

            return Patient::first();
        });

        $this->assertFalse($created || Patient::count() !== 1);
        $this->assertSame($patient->id, $response->getData()->data->id);
        $this->assertSame('true', $response->headers->get(Idempotency::REPLAYED_HEADER));
    }

    public function test_old_keys_are_pruned(): void
    {
        $this->postJson('/api/patients', $this->payload(), [Idempotency::HEADER => (string) Str::uuid()])->assertCreated();
        $this->travel(IdempotencyKey::KEEP_DAYS + 1)->days();
        $this->artisan('model:prune', ['--model' => [IdempotencyKey::class]])->assertSuccessful();

        $this->assertDatabaseCount('idempotency_keys', 0);
        $this->assertSame(1, Patient::count());
    }

    /* ───────────── 1.5 التقييم الأساسي ───────────── */

    public function test_baseline_assessment_rules_match_the_form(): void
    {
        $patient = $this->register();
        $url = "/api/patients/$patient[id]/assessments";
        $base = ['context' => 'baseline', 'assessment_date' => '2026-12-28'];

        $this->postJson($url, $base + ['notes' => 'ملاحظة فقط'])->assertJsonValidationErrors('edss');
        $this->postJson($url, $base + ['edss' => 0.5])->assertJsonValidationErrors('edss');
        $this->postJson($url, $base + ['fs_cerebellar' => 6])->assertJsonValidationErrors('fs_cerebellar');
        $this->postJson($url, $base + ['t25fw_unable' => true, 't25fw_steps' => 30])->assertJsonValidationErrors('t25fw_steps');
        $this->postJson($url, $base + ['phq9_severity' => 'very_bad'])->assertJsonValidationErrors('phq9_severity');

        $this->postJson($url, $base + ['t25fw_unable' => true])->assertCreated()->assertJsonPath('data.t25fw_unable', true);
        $saved = $this->postJson($url, $base + [
            'edss' => 0, 'fs_pyramidal' => 6, 'fs_cerebral' => 5, 'phq9_severity' => 'moderately_severe',
            'visual_acuity_right' => 1.0, 'visual_acuity_left' => 0.5, 'rapd' => false, 'sdmt_correct' => 0,
            'power_upper_right' => 5, 't25fw_steps' => 12, 't25fw_trial1_sec' => 6.4, 't25fw_trial2_sec' => 6.1,
        ])->assertCreated()->json('data');

        $this->assertSame([0.0, 0, 'moderately_severe', false], [(float) $saved['edss'], $saved['sdmt_correct'], $saved['phq9_severity'], $saved['t25fw_unable']]);
    }

    public function test_a_retried_assessment_is_not_saved_twice(): void
    {
        $patient = $this->register();
        $url = "/api/patients/$patient[id]/assessments";
        $body = ['context' => 'baseline', 'assessment_date' => '2026-12-28', 'edss' => 2.5];
        $key = (string) Str::uuid();

        $first = $this->postJson($url, $body, [Idempotency::HEADER => $key])->assertCreated()->json('data.id');
        $again = $this->postJson($url, $body, [Idempotency::HEADER => $key])->assertCreated()->assertHeader(Idempotency::REPLAYED_HEADER, 'true');

        $this->assertSame($first, $again->json('data.id'));
        $this->getJson($url)->assertJsonCount(1, 'data');
        $this->assertSame(1, Patient::count(), 'the patient is never registered again');

        // المفتاح نفسه لمريض آخر طلب مختلف
        $other = $this->register(['national_id' => '2']);
        $this->postJson("/api/patients/$other[id]/assessments", $body, [Idempotency::HEADER => $key])->assertCreated()->assertHeaderMissing(Idempotency::REPLAYED_HEADER);
    }

    /* ───────────── المرفقات ───────────── */

    public function test_signed_consent_is_uploaded_privately_and_downloaded_with_audit(): void
    {
        $patient = $this->register(['research_consent' => true, 'consent_date' => '2026-12-20']);
        $url = "/api/patients/$patient[id]/attachments";

        $attachment = $this->postJson($url, ['category' => 'research_consent', 'file' => $this->pdf('موافقة "سارة".pdf')], [Idempotency::HEADER => (string) Str::uuid()])
            ->assertCreated()
            ->assertJsonPath('data.category', 'research_consent')
            ->assertJsonPath('data.mime_type', 'application/pdf')
            ->assertJsonPath('data.original_name', 'موافقة سارة.pdf')
            ->assertJsonMissingPath('data.file_path')
            ->json('data');

        $stored = Attachment::find($attachment['id']);
        $this->assertMatchesRegularExpression("#^patients/$patient[id]/[0-9a-f-]{36}\\.pdf$#", $stored->file_path);
        Storage::disk(Attachment::DISK)->assertExists($stored->file_path);
        $this->assertStringStartsWith(storage_path('app/private'), config('filesystems.disks.attachments.root'));

        $download = $this->get("$url/$attachment[id]/file")->assertOk()
            ->assertHeader('Content-Type', 'application/pdf')
            ->assertHeader('X-Content-Type-Options', 'nosniff');
        $this->assertStringContainsString('no-store', $download->headers->get('Cache-Control'));
        $this->assertStringContainsString('attachment;', $download->headers->get('Content-Disposition'));
        $this->assertStringStartsWith('%PDF-', $download->streamedContent());
        $this->assertDatabaseHas('audit_logs', ['action' => 'view', 'table_name' => 'attachments', 'record_id' => $attachment['id']]);
        $this->assertDatabaseHas('audit_logs', ['action' => 'create', 'table_name' => 'attachments', 'record_id' => $attachment['id']]);

        $this->getJson("$url?category=research_consent")->assertJsonCount(1, 'data');
        $this->getJson("$url?category=mri")->assertJsonCount(0, 'data');
    }

    public function test_images_are_accepted_and_disguised_or_broken_files_are_refused(): void
    {
        $patient = $this->register(['research_consent' => true]);
        $url = "/api/patients/$patient[id]/attachments";

        $this->postJson($url, ['category' => 'research_consent', 'file' => UploadedFile::fake()->image('scan.png', 40, 40)])->assertCreated()->assertJsonPath('data.mime_type', 'image/png');
        $this->postJson($url, ['category' => 'research_consent', 'file' => UploadedFile::fake()->image('photo.jpg', 40, 40)])->assertCreated()->assertJsonPath('data.mime_type', 'image/jpeg');

        $script = UploadedFile::fake()->createWithContent('consent.pdf', '<script>alert(1)</script>');
        $this->postJson($url, ['category' => 'research_consent', 'file' => $script])->assertJsonValidationErrors('file');
        $empty = UploadedFile::fake()->createWithContent('empty.pdf', '');
        $this->postJson($url, ['category' => 'research_consent', 'file' => $empty])->assertJsonValidationErrors('file');
        $huge = UploadedFile::fake()->create('big.pdf', Attachment::MAX_KB + 1, 'application/pdf');
        $this->postJson($url, ['category' => 'research_consent', 'file' => $huge])->assertJsonValidationErrors('file');
        $this->postJson($url, ['category' => 'passport', 'file' => $this->pdf()])->assertJsonValidationErrors('category');

        $this->assertSame(2, Attachment::count());
        $this->assertCount(2, Storage::disk(Attachment::DISK)->allFiles());
    }

    public function test_a_retried_upload_keeps_one_record_and_one_file(): void
    {
        $patient = $this->register(['research_consent' => true]);
        $url = "/api/patients/$patient[id]/attachments";
        $file = $this->pdf();
        $key = (string) Str::uuid();

        $first = $this->postJson($url, ['category' => 'research_consent', 'file' => $file], [Idempotency::HEADER => $key])->assertCreated()->json('data.id');
        $again = $this->postJson($url, ['category' => 'research_consent', 'file' => $file], [Idempotency::HEADER => $key])
            ->assertCreated()->assertHeader(Idempotency::REPLAYED_HEADER, 'true');

        $this->assertSame($first, $again->json('data.id'));
        $this->assertSame(1, Attachment::count());
        $this->assertCount(1, Storage::disk(Attachment::DISK)->allFiles());
    }

    public function test_attachment_permissions_and_ownership(): void
    {
        $patient = $this->register(['research_consent' => true]);
        $other = $this->register(['national_id' => '2', 'research_consent' => true]);
        $url = "/api/patients/$patient[id]/attachments";
        $id = $this->postJson($url, ['category' => 'research_consent', 'file' => $this->pdf()])->assertCreated()->json('data.id');

        $this->getJson("/api/patients/$other[id]/attachments/$id")->assertNotFound();
        $this->get("/api/patients/$other[id]/attachments/$id/file")->assertNotFound();
        $this->deleteJson("/api/patients/$other[id]/attachments/$id")->assertNotFound();

        $this->actingAsRole('nurse'); // يرى المريض ولا يدير بياناته الأساسية
        $this->get("$url/$id/file")->assertOk();
        $this->postJson($url, ['category' => 'research_consent', 'file' => $this->pdf()])->assertForbidden();
        $this->deleteJson("$url/$id")->assertForbidden();

        $this->actingAsRole('researcher');
        $this->getJson($url)->assertForbidden();
        $this->get("$url/$id/file")->assertForbidden();

        $this->actingAsRole('data_entry');
        $this->deleteJson("$url/$id")->assertNoContent();
        $this->assertSoftDeleted('attachments', ['id' => $id]);
        $this->getJson($url)->assertJsonCount(0, 'data');
        $this->get("$url/$id/file")->assertNotFound();
        $this->assertDatabaseHas('audit_logs', ['action' => 'delete', 'table_name' => 'attachments', 'record_id' => $id]);
    }

    public function test_a_signed_consent_needs_an_explicit_yes_on_the_patient(): void
    {
        $unrecorded = $this->register();
        $refused = $this->register(['national_id' => '2', 'research_consent' => false]);
        $agreed = $this->register(['national_id' => '3', 'research_consent' => true]);

        foreach ([$unrecorded, $refused] as $patient) {
            $this->postJson("/api/patients/$patient[id]/attachments", ['category' => 'research_consent', 'file' => $this->pdf()])
                ->assertUnprocessable()
                ->assertJsonValidationErrors(['category' => __('validation.consent_attachment_without_consent')]);
        }
        $this->assertSame(0, Attachment::count());
        $this->assertCount(0, Storage::disk(Attachment::DISK)->allFiles(), 'a refused upload leaves no file');

        // القاعدة تخص الموافقة وحدها: مرفق MRI لا يتوقف عليها
        $this->postJson("/api/patients/$unrecorded[id]/attachments", ['category' => 'mri', 'file' => $this->pdf('mri.pdf')])->assertCreated();

        // تغيّر الموافقة لاحقاً لا يحذف الوثيقة السابقة، لكنه يمنع رفع موافقة جديدة
        $url = "/api/patients/$agreed[id]/attachments";
        $kept = $this->postJson($url, ['category' => 'research_consent', 'file' => $this->pdf()])->assertCreated()->json('data');
        Patient::find($agreed['id'])->update(['research_consent' => false, 'consent_date' => null]);

        $this->getJson("$url?category=research_consent")->assertJsonCount(1, 'data')->assertJsonPath('data.0.id', $kept['id']);
        $this->get("$url/$kept[id]/file")->assertOk();
        $this->postJson($url, ['category' => 'research_consent', 'file' => $this->pdf('second.pdf')])
            ->assertJsonValidationErrors(['category' => __('validation.consent_attachment_without_consent')]);
        $this->assertCount(2, Storage::disk(Attachment::DISK)->allFiles());
    }

    /* ───────────── إعادة محاولة لسجل حُذف بعد إنشائه ───────────── */

    public function test_replaying_a_patient_that_was_deleted_since_returns_a_conflict_and_recreates_nothing(): void
    {
        $key = (string) Str::uuid();
        $id = $this->postJson('/api/patients', $this->payload(), [Idempotency::HEADER => $key])->assertCreated()->json('data.id');
        Patient::find($id)->delete();

        $this->postJson('/api/patients', $this->payload(), [Idempotency::HEADER => $key])
            ->assertStatus(409)
            ->assertHeader(Idempotency::REPLAYED_HEADER, 'true')
            ->assertJsonPath('reason', 'deleted')
            ->assertJsonPath('message', __('validation.idempotency_deleted'))
            ->assertJsonMissingPath('data');

        $this->assertSame(0, Patient::count());
        $this->assertSame(1, Patient::withTrashed()->count());
    }

    public function test_replaying_an_assessment_that_was_deleted_since_returns_a_conflict(): void
    {
        $patient = $this->register();
        $url = "/api/patients/$patient[id]/assessments";
        $body = ['context' => 'baseline', 'assessment_date' => '2026-12-28', 'edss' => 3];
        $key = (string) Str::uuid();
        $creator = auth()->user();
        $id = $this->postJson($url, $body, [Idempotency::HEADER => $key])->assertCreated()->json('data.id');

        // الحذف يحتاج patients.delete، والمفتاح يخص من أنشأ التقييم
        $this->actingAsRole('admin');
        $this->deleteJson("$url/$id")->assertSuccessful();
        $this->actingAs($creator);
        $this->postJson($url, $body, [Idempotency::HEADER => $key])->assertStatus(409)->assertJsonPath('reason', 'deleted');
        $this->assertSame(0, DB::table('neuro_assessments')->whereNull('deleted_at')->count());
        $this->assertSame(1, DB::table('neuro_assessments')->count());
    }

    public function test_replaying_an_attachment_that_was_deleted_since_returns_a_conflict_and_stores_no_file(): void
    {
        $patient = $this->register(['research_consent' => true]);
        $url = "/api/patients/$patient[id]/attachments";
        $file = $this->pdf();
        $key = (string) Str::uuid();
        $creator = auth()->user();
        $id = $this->postJson($url, ['category' => 'research_consent', 'file' => $file], [Idempotency::HEADER => $key])->assertCreated()->json('data.id');
        $this->deleteJson("$url/$id")->assertNoContent();

        $this->actingAs($creator);
        $this->postJson($url, ['category' => 'research_consent', 'file' => $file], [Idempotency::HEADER => $key])
            ->assertStatus(409)->assertJsonPath('reason', 'deleted');
        $this->assertSame(1, Attachment::withTrashed()->count());
        $this->assertCount(1, Storage::disk(Attachment::DISK)->allFiles(), 'the replay stores no second file');
    }

    public function test_simulated_same_attempt_completing_before_validation_returns_that_record(): void
    {
        // محاكاة في عملية واحدة لنافذة ضيقة يصعب إصابتها بعمليات حقيقية:
        // نسخة من الطلب نفسه تُكمل الحفظ بعد فحص replay() وقبل التحقق، فيرى التحقق الرقم الوطني مستخدماً
        $key = (string) Str::uuid();
        $twin = null;
        $this->app->resolving(PatientRequest::class, function () use (&$twin) {
            $context = request()->attributes->get('idempotency');
            $twin = Patient::create(['national_id' => '1', 'hospital_id' => DB::table('hospitals')->value('id'), 'registration_date' => '2026-12-10', 'full_name' => 'نسخة متزامنة', 'sex' => 'female']);
            IdempotencyKey::create([
                'user_id' => auth()->id(), 'scope' => $context['scope'], 'idempotency_key' => $context['key'],
                'request_hash' => $context['hash'], 'resource_type' => 'patients', 'resource_id' => $twin->id,
            ]);
        });

        $this->postJson('/api/patients', $this->payload(), [Idempotency::HEADER => $key])
            ->assertCreated()
            ->assertHeader(Idempotency::REPLAYED_HEADER, 'true')
            ->assertJsonPath('data.id', $twin->id);
        $this->assertSame(1, Patient::count());
    }

    public function test_lookups_carry_the_test_rules_and_upload_limit(): void
    {
        $data = $this->getJson('/api/lookups')->assertOk()->json('data');
        $tests = collect($data['diagnostic_tests'])->keyBy('code');

        $this->assertSame(['rnfl_right_um', 'rnfl_left_um'], $tests['oct']['fields']);
        $this->assertSame(['method'], $tests['mog_igg']['fields']);
        $this->assertSame(['present', 'absent', 'not_done'], $tests['csf_ocb']['results']);
        $this->assertSame(['present', 'positive'], $tests['csf_ocb']['no_repeat_when']);
        $this->assertGreaterThan(0, $data['attachments']['max_kb']);
        $this->assertLessThanOrEqual(Attachment::MAX_KB, $data['attachments']['max_kb']);
        $this->assertSame(['application/pdf', 'image/jpeg', 'image/png'], $data['attachments']['types']);
    }

    private function pdf(string $name = 'consent.pdf'): UploadedFile
    {
        return UploadedFile::fake()->createWithContent($name, "%PDF-1.4\n1 0 obj << /Type /Catalog >> endobj\ntrailer << >>\n%%EOF\n");
    }

    private function actingAsRole(string $role): void
    {
        $this->actingAs(User::factory()->create(['role_id' => Role::where('code', $role)->value('id')])->fresh());
    }

    private function payload(array $changes = []): array
    {
        return array_filter($changes + [
            'national_id' => '1',
            'hospital_id' => DB::table('hospitals')->value('id'),
            'registration_date' => '2026-12-10',
            'full_name' => 'مريضة اصطناعية',
            'sex' => 'female',
            'diagnosis' => ['diagnosis' => 'ms'],
        ], fn ($value) => $value !== null);
    }

    private function register(array $changes = []): array
    {
        return $this->postJson('/api/patients', $this->payload($changes))->assertCreated()->json('data');
    }
}
