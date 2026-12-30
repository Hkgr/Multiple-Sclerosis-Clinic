<?php

namespace Tests\Feature;

use App\Models\Role;
use App\Models\User;
use Database\Seeders\ReferenceDataSeeder;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\DB;
use Illuminate\Testing\TestResponse;
use PHPUnit\Framework\Attributes\DataProvider;
use Tests\TestCase;

/** 2.2 اللقاحات: اختيار متعدد من قائمة المشفى، وتفاصيل تاريخية لا تضيع، وحفظ على النسخة التي رآها المستخدم. بيانات اصطناعية */
class VaccinationsTest extends TestCase
{
    use RefreshDatabase;

    private int $patient;

    protected function setUp(): void
    {
        parent::setUp();
        $this->travelTo('2026-06-15 12:00:00');
        $this->seed(ReferenceDataSeeder::class);
        $this->actingAsRole('doctor');
        $this->patient = $this->patient();
    }

    public function test_the_hospital_list_is_offered_and_several_vaccines_are_saved_and_loaded(): void
    {
        $options = collect($this->getJson('/api/lookups')->assertOk()->json('data.options.vaccine'));
        $this->assertSame(['influenza', 'covid19', 'hepatitis_b', 'pneumococcal', 'vzv', 'other'], $options->pluck('code')->all());
        $this->assertSame('الحماق / الحزام الناري (VZV)', $options->firstWhere('code', 'vzv')['label_ar']);

        $empty = $this->getJson($this->url())->assertOk()->assertJsonPath('data', [])->json('revision');
        $this->assertSame(64, strlen($empty));

        $saved = $this->save([['vaccine' => 'vzv'], ['vaccine' => 'influenza'], ['vaccine' => 'other', 'vaccine_other' => 'الكزاز']], $empty)
            ->assertOk()->json();
        $this->assertSame(['influenza', 'vzv', 'other'], array_column($saved['data'], 'vaccine'));
        $this->assertSame('الكزاز', $saved['data'][2]['vaccine_other']);
        $this->assertNotSame($empty, $saved['revision']);
        $this->getJson($this->url())->assertExactJson($saved);

        // تعديل الاختيارات: إضافة وإزالة
        $edited = $this->save([['vaccine' => 'influenza'], ['vaccine' => 'covid19'], ['vaccine' => 'hepatitis_b']], $saved['revision'])->assertOk()->json();
        $this->assertSame(['influenza', 'covid19', 'hepatitis_b'], array_column($edited['data'], 'vaccine'));

        // حفظ بلا تغيير لا يضيف شيئاً لسجل التدقيق
        $audits = DB::table('audit_logs')->count();
        $this->save([['vaccine' => 'influenza'], ['vaccine' => 'covid19'], ['vaccine' => 'hepatitis_b']], $edited['revision'])->assertOk();
        $this->assertSame($audits, DB::table('audit_logs')->count());

        $this->save([], $edited['revision'])->assertOk()->assertJsonPath('data', []);
    }

    public function test_dose_date_number_and_notes_are_kept_while_the_choices_change(): void
    {
        // سطر تاريخي بتفاصيله كما أُدخل قبل هذه الواجهة
        $revision = $this->save([
            ['vaccine' => 'influenza', 'last_dose_date' => '2025-10-01', 'dose_number' => 2, 'reaction_notes' => 'حرارة خفيفة'],
            ['vaccine' => 'other', 'vaccine_other' => 'الكزاز', 'last_dose_date' => '2024-03-01', 'dose_number' => 1],
        ], $this->revision())->assertOk()->json('revision');
        $influenza = ['vaccine' => 'influenza', 'vaccine_other' => null, 'last_dose_date' => '2025-10-01', 'dose_number' => 2, 'reaction_notes' => 'حرارة خفيفة'];

        // الواجهة ترسل الاختيار فقط: التفاصيل المحفوظة تبقى، والمضاف بلا تفاصيل، وتصحيح اسم «أخرى» بقرار rename يبقي تفاصيله
        $data = $this->save([['vaccine' => 'influenza'], ['vaccine' => 'pneumococcal'], ['vaccine' => 'other', 'vaccine_other' => 'الكزاز (Td)', 'other_change' => 'rename']], $revision)
            ->assertOk()->json('data');
        $this->assertSame([
            $influenza,
            ['vaccine' => 'pneumococcal', 'vaccine_other' => null, 'last_dose_date' => null, 'dose_number' => null, 'reaction_notes' => null],
            ['vaccine' => 'other', 'vaccine_other' => 'الكزاز (Td)', 'last_dose_date' => '2024-03-01', 'dose_number' => 1, 'reaction_notes' => null],
        ], $data);

        // الإرسال الصريح وحده يغيّر التفصيل
        $this->save([['vaccine' => 'influenza', 'reaction_notes' => null], ['vaccine' => 'pneumococcal'], ['vaccine' => 'other', 'vaccine_other' => 'الكزاز (Td)']], $this->revision())
            ->assertOk()->assertJsonPath('data.0.reaction_notes', null)->assertJsonPath('data.0.last_dose_date', '2025-10-01');

        // إزالة لقاح له تفاصيل تحتاج تأكيداً صريحاً، ثم تزيل سطره، وما كان فيه يبقى في سجل التدقيق
        $this->save([['vaccine' => 'pneumococcal']], $this->revision())->assertJsonValidationErrors('confirm_removals');
        $this->assertSame(3, DB::table('patient_vaccines')->count());
        $this->putJson($this->url(), ['vaccines' => [['vaccine' => 'pneumococcal']], 'revision' => $this->revision(), 'confirm_removals' => ['influenza']])
            ->assertJsonValidationErrors('confirm_removals');
        $this->putJson($this->url(), ['vaccines' => [['vaccine' => 'pneumococcal']], 'revision' => $this->revision(), 'confirm_removals' => ['influenza', 'other']])->assertOk();
        $log = DB::table('audit_logs')->where(['table_name' => 'patients', 'record_id' => $this->patient])->latest('id')->value('old_values');
        $this->assertStringContainsString('2025-10-01', $log);
        $this->assertStringContainsString('2024-03-01', $log);
    }

    public function test_a_stale_revision_is_always_refused_and_only_the_same_attempt_is_confirmed_again(): void
    {
        $seen = $this->revision();
        $this->save([['vaccine' => 'covid19', 'dose_number' => 3]], $seen, 'attempt-first-000001')->assertOk()->assertHeaderMissing('Idempotent-Replayed');
        $count = DB::table('audit_logs')->count();

        // طبيب آخر فتح القائمة الفارغة نفسها
        $this->save([['vaccine' => 'influenza']], $seen)->assertStatus(409)->assertJsonPath('reason', 'vaccines_changed');
        // تطابق المحفوظ مع المطلوب لا يكفي: دون المحاولة نفسها = 409
        $this->save([['vaccine' => 'covid19', 'dose_number' => 3]], $seen)->assertStatus(409);
        $this->save([['vaccine' => 'covid19', 'dose_number' => 3]], $seen, 'attempt-other-000002')->assertStatus(409);
        $this->assertSame([['covid19', 3]], DB::table('patient_vaccines')->get(['vaccine', 'dose_number'])->map(fn ($row) => [$row->vaccine, $row->dose_number])->all());

        // المحاولة نفسها بعد انقطاع: تُؤكَّد دون كتابة ثانية، والمفتاح نفسه لجسم آخر يُرفض
        $this->save([['vaccine' => 'covid19', 'dose_number' => 3]], $seen, 'attempt-first-000001')->assertOk()->assertHeader('Idempotent-Replayed', 'true');
        $this->save([['vaccine' => 'influenza']], $seen, 'attempt-first-000001')->assertJsonValidationErrors('idempotency_key');
        $this->save([['vaccine' => 'influenza']], $this->revision(), 'short')->assertJsonValidationErrors('idempotency_key');
        $this->assertSame($count, DB::table('audit_logs')->count());
    }

    /** الأصل: «لقاح أ» بجرعته الثانية وملاحظة. الطبيبان يسمّيانها «لقاح ب» بقرارين مختلفين للتفاصيل */
    #[DataProvider('sameNameDifferentDecisions')]
    public function test_the_same_new_name_with_a_different_decision_is_refused_and_the_first_result_stays(string $first, string $second, ?int $dose): void
    {
        $base = $this->save([['vaccine' => 'other', 'vaccine_other' => 'لقاح أ', 'dose_number' => 2, 'reaction_notes' => 'ملاحظة اصطناعية']], $this->revision())->json('revision');
        $rename = fn (string $change, string $key) => $this->save([['vaccine' => 'other', 'vaccine_other' => 'لقاح ب', 'other_change' => $change]], $base, $key);

        $rename($first, 'attempt-doctor-one-01')->assertOk();
        // الثاني على الأصل نفسه: الاسم نفسه لا يثبت أن مقصده (الاحتفاظ أو الإزالة) تحقق
        $rename($second, 'attempt-doctor-two-02')->assertStatus(409)->assertJsonPath('reason', 'vaccines_changed');
        $this->assertSame([['لقاح ب', $dose]], DB::table('patient_vaccines')->get(['vaccine_other', 'dose_number'])->map(fn ($row) => [$row->vaccine_other, $row->dose_number])->all());

        // إعادة محاولة الأول الناجحة تُؤكَّد كما هي
        $rename($first, 'attempt-doctor-one-01')->assertOk()->assertHeader('Idempotent-Replayed', 'true')->assertJsonPath('data.0.dose_number', $dose);
    }

    public static function sameNameDifferentDecisions(): array
    {
        return [
            'rename first, then replace' => ['rename', 'replace', 2],
            'replace first, then rename' => ['replace', 'rename', null],
        ];
    }

    public function test_details_sent_explicitly_for_a_renamed_other_are_its_decision(): void
    {
        $this->save([['vaccine' => 'other', 'vaccine_other' => 'لقاح أ', 'dose_number' => 2]], $this->revision())->assertOk();
        $this->save([['vaccine' => 'other', 'vaccine_other' => 'لقاح ب', 'last_dose_date' => null, 'dose_number' => 2, 'reaction_notes' => null]], $this->revision())
            ->assertOk()->assertJsonPath('data.0.dose_number', 2);
        // تفصيل واحد صريح لا يكفي: القرار مطلوب
        $this->save([['vaccine' => 'other', 'vaccine_other' => 'لقاح ج', 'dose_number' => 2]], $this->revision())->assertJsonValidationErrors('vaccines.0.other_change');
    }

    public function test_a_merged_list_saved_on_the_latest_revision_keeps_the_other_doctors_dose(): void
    {
        $base = $this->save([['vaccine' => 'influenza']], $this->revision())->assertOk()->json('revision');
        // الطبيب الثاني يضيف COVID-19 بجرعته الثالثة
        $latest = $this->save([['vaccine' => 'influenza'], ['vaccine' => 'covid19', 'dose_number' => 3]], $base)->assertOk()->json('revision');
        // الطبيب الأول أضاف المكورات الرئوية على base: يُرفض، ثم يحفظ الدمج على آخر نسخة دون إرسال التفاصيل
        $this->save([['vaccine' => 'influenza'], ['vaccine' => 'pneumococcal']], $base)->assertStatus(409);
        $data = $this->save([['vaccine' => 'influenza'], ['vaccine' => 'covid19'], ['vaccine' => 'pneumococcal']], $latest)->assertOk()->json('data');
        $this->assertSame([['influenza', null], ['covid19', 3], ['pneumococcal', null]], array_map(fn ($row) => [$row['vaccine'], $row['dose_number']], $data));
    }

    public function test_renaming_other_with_details_needs_a_decision_and_replace_drops_the_old_details(): void
    {
        $revision = $this->save([['vaccine' => 'other', 'vaccine_other' => 'لقاح أ', 'last_dose_date' => '2024-03-01', 'dose_number' => 1]], $this->revision())->json('revision');
        $rename = fn (?string $change, string $name = 'لقاح ب') => $this->save([['vaccine' => 'other', 'vaccine_other' => $name] + ($change ? ['other_change' => $change] : [])], $this->revision());

        // دون قرار: 422 ولا كتابة. قرار غير معتمد يُرفض أيضاً
        $rename(null)->assertJsonValidationErrors('vaccines.0.other_change');
        $rename('move')->assertJsonValidationErrors('vaccines.0.other_change');
        $this->assertSame($revision, $this->revision());
        // القرار لا يُقبل لغير «أخرى»
        $this->save([['vaccine' => 'vzv', 'other_change' => 'rename'], ['vaccine' => 'other', 'vaccine_other' => 'لقاح أ']], $revision)->assertJsonValidationErrors('vaccines.0.other_change');

        // تصحيح الاسم: التفاصيل باقية
        $rename('rename', 'لقاح أ (تصحيح)')->assertOk()->assertJsonPath('data.0.vaccine_other', 'لقاح أ (تصحيح)')->assertJsonPath('data.0.dose_number', 1);

        // لقاح مختلف: تفاصيل السابق لا تنتقل إليه، وتبقى في سجل التدقيق
        $rename('replace', 'لقاح ج')->assertOk()->assertJsonPath('data.0', ['vaccine' => 'other', 'vaccine_other' => 'لقاح ج', 'last_dose_date' => null, 'dose_number' => null, 'reaction_notes' => null]);
        $old = DB::table('audit_logs')->where(['table_name' => 'patients', 'record_id' => $this->patient])->latest('id')->value('old_values');
        $this->assertStringContainsString('2024-03-01', $old);

        // «أخرى» بلا تفاصيل: تغيير الاسم لا يحتاج قراراً
        $rename(null, 'لقاح د')->assertOk();
    }

    #[DataProvider('invalidLists')]
    public function test_values_outside_the_hospital_list_are_refused(array $body, string $field): void
    {
        $this->putJson($this->url(), $body + ['revision' => $this->revision()])->assertJsonValidationErrors($field);
        $this->assertSame(0, DB::table('patient_vaccines')->count());
    }

    public static function invalidLists(): array
    {
        return [
            'unknown vaccine' => [['vaccines' => [['vaccine' => 'bcg']]], 'vaccines.0.vaccine'],
            'other without a name' => [['vaccines' => [['vaccine' => 'other']]], 'vaccines.0.vaccine_other'],
            'other with a blank name' => [['vaccines' => [['vaccine' => 'other', 'vaccine_other' => '   ']]], 'vaccines.0.vaccine_other'],
            'other name too long' => [['vaccines' => [['vaccine' => 'other', 'vaccine_other' => str_repeat('ل', 101)]]], 'vaccines.0.vaccine_other'],
            'a name without other' => [['vaccines' => [['vaccine' => 'vzv', 'vaccine_other' => 'x']]], 'vaccines.0.vaccine_other'],
            'chosen twice' => [['vaccines' => [['vaccine' => 'vzv'], ['vaccine' => 'vzv']]], 'vaccines.0.vaccine'],
            'future dose' => [['vaccines' => [['vaccine' => 'vzv', 'last_dose_date' => '2027-01-01']]], 'vaccines.0.last_dose_date'],
            'no list' => [[], 'vaccines'],
            'not a list' => [['vaccines' => 'influenza'], 'vaccines'],
        ];
    }

    public function test_a_save_needs_the_revision_it_was_made_on(): void
    {
        $this->putJson($this->url(), ['vaccines' => [['vaccine' => 'vzv']]])->assertJsonValidationErrors('revision');
        $this->assertSame(0, DB::table('patient_vaccines')->count());
    }

    public function test_each_patient_keeps_their_own_list(): void
    {
        $this->save([['vaccine' => 'vzv', 'dose_number' => 1]], $this->revision())->assertOk();
        $mine = $this->patient;
        $this->patient = $this->patient();

        $this->getJson($this->url())->assertOk()->assertJsonPath('data', []);
        $this->save([['vaccine' => 'influenza']], $this->revision())->assertOk();

        $this->assertSame(['vzv'], DB::table('patient_vaccines')->where('patient_id', $mine)->pluck('vaccine')->all());
        $this->getJson("/api/patients/$mine/vaccines")->assertJsonPath('data.0.dose_number', 1)->assertJsonCount(1, 'data');
        $this->getJson('/api/patients/999999/vaccines')->assertNotFound();
    }

    public function test_reading_and_saving_follow_the_role_permissions(): void
    {
        $this->actingAsRole('nurse');
        $this->save([['vaccine' => 'vzv']], $this->revision())->assertOk();

        $this->actingAsRole('researcher');
        $this->getJson($this->url())->assertForbidden();
        $this->save([], str_repeat('0', 64))->assertForbidden();
        $this->assertSame(['vzv'], DB::table('patient_vaccines')->pluck('vaccine')->all());
    }

    private function save(array $vaccines, string $revision, ?string $key = null): TestResponse
    {
        return $this->putJson($this->url(), ['vaccines' => $vaccines, 'revision' => $revision], $key ? ['Idempotency-Key' => $key] : []);
    }

    private function revision(): string
    {
        return $this->getJson($this->url())->assertOk()->json('revision');
    }

    private function actingAsRole(string $role): void
    {
        $this->actingAs(User::factory()->create(['role_id' => Role::where('code', $role)->value('id')])->fresh());
    }

    private function url(): string
    {
        return "/api/patients/$this->patient/vaccines";
    }

    private function patient(): int
    {
        return DB::table('patients')->insertGetId([
            'national_id' => fake()->unique()->numerify('##########'), 'hospital_id' => DB::table('hospitals')->value('id'),
            'registration_date' => '2026-01-01', 'full_name' => 'مريض تجريبي', 'sex' => 'male',
        ]);
    }
}
