<?php

namespace Tests\Feature;

use App\Enums\Permission;
use App\Models\Alert;
use App\Models\Pregnancy;
use App\Models\Role;
use App\Models\User;
use Database\Seeders\ReferenceDataSeeder;
use Illuminate\Database\Events\QueryExecuted;
use Illuminate\Database\Events\TransactionBeginning;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Arr;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Event;
use Tests\TestCase;

/** 5E: الحمل والحالة الإنجابية (2.3). بيانات اصطناعية فقط */
class PregnancyTest extends TestCase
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

    public function test_reproductive_status_is_saved_alone_with_the_revision_seen(): void
    {
        $seen = $this->getJson("/api/patients/$this->patient")->assertOk()->json('data.reproductive_revision');

        $saved = $this->putJson($this->url('reproductive-status'), ['reproductive_status' => 'planning', 'revision' => $seen])
            ->assertOk()->assertJsonPath('data.reproductive_status', 'planning')->json('data');
        $this->assertNotSame($seen, $saved['reproductive_revision']);

        // طبيب آخر على النسخة القديمة: 409 دون كتابة
        $this->putJson($this->url('reproductive-status'), ['reproductive_status' => 'pregnant', 'revision' => $seen])
            ->assertConflict()->assertJsonPath('reason', 'reproductive_status_changed');
        $this->putJson($this->url('reproductive-status'), ['reproductive_status' => 'pregnant'])->assertJsonValidationErrors('revision');
        $this->assertSame('planning', DB::table('patients')->where('id', $this->patient)->value('reproductive_status'));

        // null = غير مسجّل، قيمة مقبولة
        $this->putJson($this->url('reproductive-status'), ['reproductive_status' => null, 'revision' => $saved['reproductive_revision']])
            ->assertOk()->assertJsonPath('data.reproductive_status', null);
    }

    public function test_an_old_personal_form_does_not_overwrite_a_status_changed_by_another_doctor(): void
    {
        $form = $this->personalForm();
        $status = fn () => DB::table('patients')->where('id', $this->patient)->value('reproductive_status');
        $this->putJson($this->url('reproductive-status'), ['reproductive_status' => 'pregnant', 'revision' => $form['reproductive_revision']])->assertOk();

        // النموذج القديم يرسل القيمة التي فتح عليها (null): تختلف عن المحفوظة الآن وبصمتها قديمة
        $this->putJson("/api/patients/$this->patient", ['occupation' => 'معلمة'] + $form)
            ->assertConflict()->assertJsonPath('reason', 'reproductive_status_changed');
        $this->assertSame(['pregnant', null], [$status(), DB::table('patients')->where('id', $this->patient)->value('occupation')]);
        // ولا يكفي حذف البصمة
        $this->putJson("/api/patients/$this->patient", Arr::except($form, 'reproductive_revision'))->assertConflict();

        // دون الحالة (الواجهة لا ترسلها ما لم تتغير)، أو بالقيمة المحفوظة نفسها: بقية البيانات تُحفظ والحالة كما هي
        $this->putJson("/api/patients/$this->patient", ['occupation' => 'معلمة'] + Arr::except($form, ['reproductive_status', 'reproductive_revision']))->assertOk();
        $this->putJson("/api/patients/$this->patient", ['reproductive_status' => 'pregnant'] + Arr::except($form, 'reproductive_revision'))->assertOk();
        $this->assertSame('pregnant', $status());

        // تغييرها بالبصمة الحالية مقبول
        $fresh = $this->personalForm();
        $this->putJson("/api/patients/$this->patient", ['reproductive_status' => 'breastfeeding'] + $fresh)->assertOk()
            ->assertJsonPath('data.reproductive_status', 'breastfeeding');
    }

    public function test_several_pregnancies_newest_first_with_several_trimesters_and_exposure_kept_apart_from_unrecorded(): void
    {
        $first = $this->create(['pregnancy_start_date' => '2018-03-01', 'outcome' => 'live_birth', 'exposure_trimester_1' => true, 'exposure_trimester_3' => true]);
        $none = $this->create(['pregnancy_start_date' => '2021-05-01', 'outcome' => 'miscarriage', 'exposure_trimester_1' => false, 'exposure_trimester_2' => false, 'exposure_trimester_3' => false]);
        $unrecorded = $this->create(['pregnancy_start_date' => '2024-01-10', 'outcome' => 'live_birth']);

        $list = $this->getJson($this->url('pregnancies'))->assertOk()->json('data');
        $this->assertSame([$unrecorded['id'], $none['id'], $first['id']], array_column($list, 'id'));
        $exposure = fn (array $row) => [$row['exposure_trimester_1'], $row['exposure_trimester_2'], $row['exposure_trimester_3']];
        $this->assertSame([[null, null, null], [false, false, false], [true, null, true]], array_map($exposure, $list));
    }

    public function test_one_ongoing_pregnancy_and_its_outcome_recorded_later(): void
    {
        $ongoing = $this->create(['pregnancy_start_date' => '2026-03-01', 'outcome' => 'ongoing']);
        $this->postJson($this->url('pregnancies'), ['outcome' => 'ongoing'])->assertJsonValidationErrors(['outcome' => 'حمل مستمر']);

        // لا انتكاسة بعد الولادة ولا استئناف علاج مع الحمل المستمر
        $this->putJson($this->url("pregnancies/$ongoing[id]"), ['relapse_12m_postpartum' => 'no'] + $this->form($ongoing))->assertJsonValidationErrors('relapse_12m_postpartum');
        $this->putJson($this->url("pregnancies/$ongoing[id]"), ['treatment_resume_date' => '2026-06-01'] + $this->form($ongoing))->assertJsonValidationErrors('treatment_resume_date');

        $born = $this->putJson($this->url("pregnancies/$ongoing[id]"), ['outcome' => 'live_birth', 'relapse_12m_postpartum' => 'unknown'] + $this->form($ongoing))
            ->assertOk()->assertJsonPath('data.outcome', 'live_birth')->json('data');
        $this->assertNotSame($ongoing['revision'], $born['revision']);
        // انتهاء الحمل لا يغيّر الحالة الإنجابية تلقائياً
        $this->assertNull(DB::table('patients')->where('id', $this->patient)->value('reproductive_status'));

        $this->create(['outcome' => 'ongoing']);
    }

    public function test_two_concurrent_ongoing_pregnancies_are_refused_after_the_lock(): void
    {
        // طلب آخر حفظ حملاً مستمراً بعد أن تحقق هذا الطلب وقبل أن يقفل المريضة: الفحص بعد القفل يرفضه
        $this->beforeLockingThePatient(fn () => DB::table('pregnancies')->insert(['patient_id' => $this->patient, 'outcome' => 'ongoing']));

        $this->postJson($this->url('pregnancies'), ['outcome' => 'ongoing'])->assertJsonValidationErrors(['outcome' => 'حمل مستمر']);
        // لم يُنشئ الطلب شيئاً (والصف المحاكى كُتب داخل معاملته فتراجع معها)
        $this->assertSame(0, Pregnancy::count());
    }

    public function test_a_stale_edit_or_delete_is_refused_and_nothing_is_written(): void
    {
        $record = $this->create(['pregnancy_start_date' => '2025-01-01', 'outcome' => 'ongoing', 'notes' => 'ملاحظة أولى']);
        $this->putJson($this->url("pregnancies/$record[id]"), ['notes' => 'من طبيب آخر'] + $this->form($record))->assertOk();

        $this->putJson($this->url("pregnancies/$record[id]"), ['outcome' => 'stillbirth'] + $this->form($record))
            ->assertConflict()->assertJsonPath('reason', 'pregnancy_changed');
        $this->putJson($this->url("pregnancies/$record[id]"), Arr::except($this->form($record), 'revision'))->assertJsonValidationErrors('revision');
        $this->actingAsRole('admin');
        $this->deleteJson($this->url("pregnancies/$record[id]"), ['revision' => $record['revision']])->assertConflict();
        $this->assertSame(['ongoing', 'من طبيب آخر'], array_values((array) DB::table('pregnancies')->where('id', $record['id'])->first(['outcome', 'notes'])));
    }

    public function test_dates_follow_the_existing_rules_only(): void
    {
        $this->postJson($this->url('pregnancies'), ['pregnancy_start_date' => '2026-07-01'])->assertJsonValidationErrors('pregnancy_start_date');
        $this->postJson($this->url('pregnancies'), ['outcome' => 'live_birth', 'treatment_stop_date' => '2026-02-01', 'treatment_resume_date' => '2026-01-01'])
            ->assertJsonValidationErrors('treatment_resume_date');
        // حمل سابق لتشخيص المرض، وإيقاف العلاج قبل الحمل أو بعده: لا علاقة زمنية جديدة تُفرض
        $this->create(['pregnancy_start_date' => '1999-04-01', 'outcome' => 'live_birth', 'treatment_stop_date' => '2000-01-01']);
        $this->create(['pregnancy_start_date' => '2020-04-01', 'outcome' => 'live_birth', 'treatment_stop_date' => '2019-12-01']);
    }

    public function test_the_treatment_link_stays_after_the_treatment_is_deleted(): void
    {
        $treatment = $this->treatment();
        $record = $this->create(['pregnancy_start_date' => '2025-02-01', 'treatment_id' => $treatment, 'outcome' => 'live_birth']);
        DB::table('treatments')->where('id', $treatment)->update(['deleted_at' => now()]);

        $shown = $this->getJson($this->url("pregnancies/$record[id]"))->assertOk()
            ->assertJsonPath('data.treatment_name', 'Fingolimod')->assertJsonPath('data.treatment_deleted', true)->json('data');
        $this->putJson($this->url("pregnancies/$record[id]"), ['notes' => 'تعديل'] + $this->form($shown))->assertOk()->assertJsonPath('data.treatment_id', $treatment);
        // ارتباط جديد بعلاج محذوف مرفوض
        $this->postJson($this->url('pregnancies'), ['treatment_id' => $treatment, 'outcome' => 'live_birth'])->assertJsonValidationErrors('treatment_id');
    }

    public function test_a_treatment_deleted_while_saving_is_not_linked(): void
    {
        $treatment = $this->treatment();
        $this->beforeLockingThePatient(fn () => DB::table('treatments')->where('id', $treatment)->update(['deleted_at' => now()]));

        $this->postJson($this->url('pregnancies'), ['treatment_id' => $treatment, 'outcome' => 'live_birth'])->assertJsonValidationErrors('treatment_id');
        $this->assertSame(0, Pregnancy::count());
    }

    public function test_alerts_follow_saving_editing_and_deleting(): void
    {
        $this->treatment();
        $critical = fn () => Alert::where(['rule' => 'pregnancy_treatment', 'level' => 'critical'])->whereNull('resolved_at')->count();
        $record = $this->create(['outcome' => 'ongoing']);
        $this->assertSame(1, $critical());

        $this->actingAsRole('admin');
        $this->deleteJson($this->url("pregnancies/$record[id]"), ['revision' => $record['revision']])->assertNoContent();
        $this->assertSame(0, $critical());
        $this->assertSoftDeleted('pregnancies', ['id' => $record['id']]);
        $this->getJson($this->url('pregnancies'))->assertOk()->assertJsonCount(0, 'data');
    }

    public function test_permissions_and_patient_isolation(): void
    {
        $record = $this->create(['outcome' => 'live_birth']);
        $form = $this->form($record);

        // الحذف patients.delete فقط
        $this->deleteJson($this->url("pregnancies/$record[id]"), ['revision' => $record['revision']])->assertForbidden();

        $this->actingAsRole('nurse');
        $this->getJson($this->url('pregnancies'))->assertOk();
        $this->putJson($this->url("pregnancies/$record[id]"), $form)->assertForbidden();
        $this->putJson($this->url('reproductive-status'), ['reproductive_status' => null, 'revision' => str_repeat('a', 64)])->assertForbidden();

        // سجل مريضة أخرى من مسار هذه المريضة: غير موجود
        $this->actingAsRole('admin');
        $other = $this->patient();
        $this->getJson("/api/patients/$other/pregnancies/$record[id]")->assertNotFound();
        $this->putJson("/api/patients/$other/pregnancies/$record[id]", $form)->assertNotFound();
        $this->deleteJson("/api/patients/$other/pregnancies/$record[id]", ['revision' => $record['revision']])->assertNotFound();
        $this->assertSame(1, Pregnancy::count());
    }

    public function test_the_revision_belongs_to_the_data_it_is_shown_with(): void
    {
        $created = $this->create(['pregnancy_start_date' => '2025-02-01', 'exposure_trimester_1' => true, 'exposure_trimester_2' => false, 'outcome' => 'live_birth', 'notes' => 'ملاحظة']);
        $listed = $this->getJson($this->url('pregnancies'))->json('data.0');
        $shown = $this->getJson($this->url("pregnancies/$created[id]"))->json('data');
        $this->assertSame([$created['revision'], $created['revision']], [$listed['revision'], $shown['revision']]);
        // تعديل بالبيانات نفسها: البصمة نفسها (لا تتبع أوقات التحديث)
        $this->putJson($this->url("pregnancies/$created[id]"), $this->form($shown))->assertOk()->assertJsonPath('data.revision', $created['revision']);
        $edited = $this->putJson($this->url("pregnancies/$created[id]"), ['notes' => 'تعديل'] + $this->form($shown))->assertOk()->json('data');
        $this->assertSame($edited['revision'], $this->getJson($this->url("pregnancies/$created[id]"))->json('data.revision'));

        // نموذج محمّل قبل تعديل في القاعدة يبقى ببصمة نسخته، لا بصمة الأحدث
        $loaded = Pregnancy::find($created['id']);
        $before = $loaded->revision();
        DB::table('pregnancies')->where('id', $created['id'])->update(['notes' => 'من محطة أخرى']);
        $this->assertSame($before, $loaded->revision());
        $this->assertNotSame($before, $loaded->fresh()->revision());
    }

    public function test_listing_does_not_query_once_per_pregnancy(): void
    {
        $count = function (): int {
            DB::flushQueryLog();
            DB::enableQueryLog();
            $this->getJson($this->url('pregnancies'))->assertOk();
            DB::disableQueryLog();

            return count(DB::getQueryLog());
        };
        $this->create(['outcome' => 'live_birth', 'treatment_id' => $this->treatment()]);
        $one = $count();
        foreach (range(1, 5) as $year) {
            $this->create(['pregnancy_start_date' => "201$year-01-01", 'outcome' => 'miscarriage']);
        }
        $this->assertSame($one, $count());
    }

    public function test_correcting_the_sex_clears_a_saved_status_only_with_its_revision_and_a_confirmation(): void
    {
        $form = $this->personalForm();
        $saved = $this->putJson($this->url('reproductive-status'), ['reproductive_status' => 'planning', 'revision' => $form['reproductive_revision']])->json('data');
        $form = $this->personalForm();
        $male = ['sex' => 'male', 'occupation' => 'معلمة'] + Arr::except($form, ['reproductive_status', 'reproductive_revision']);
        $unchanged = fn () => $this->assertSame(['female', 'planning', null], array_values((array) DB::table('patients')->where('id', $this->patient)->first(['sex', 'reproductive_status', 'occupation'])));

        // المسح الضمني تغيير: بلا بصمة، أو ببصمة قديمة = 409، وبلا تأكيد = 422. لا يُكتب شيء من الطلب
        $this->putJson("/api/patients/$this->patient", $male)->assertConflict()->assertJsonPath('reason', 'reproductive_status_changed');
        $this->putJson("/api/patients/$this->patient", ['reproductive_revision' => str_repeat('0', 64), 'clear_reproductive_status' => true] + $male)->assertConflict();
        $this->putJson("/api/patients/$this->patient", ['reproductive_revision' => $saved['reproductive_revision']] + $male)->assertJsonValidationErrors('reproductive_status');
        $unchanged();

        $this->putJson("/api/patients/$this->patient", ['reproductive_revision' => $saved['reproductive_revision'], 'clear_reproductive_status' => true] + $male)->assertOk()
            ->assertJsonPath('data.sex', 'male')->assertJsonPath('data.reproductive_status', null);
    }

    public function test_changing_the_status_needs_clinical_manage_on_both_paths(): void
    {
        // دور تجريبي في هذا الاختبار وحده: patients.manage دون clinical.manage (لا يغيّر أدوار النظام)
        config(['permissions.registrar' => [Permission::ViewPatients, Permission::ManagePatients]]);
        DB::table('roles')->insert(['code' => 'registrar', 'name_ar' => 'تسجيل', 'name_en' => 'Registrar']);
        $this->actingAsRole('registrar');
        $form = $this->personalForm();

        $this->putJson("/api/patients/$this->patient", ['occupation' => 'معلمة'] + Arr::except($form, ['reproductive_status', 'reproductive_revision']))->assertOk();
        $this->putJson("/api/patients/$this->patient", ['reproductive_status' => 'planning', 'occupation' => 'مهندسة'] + $form)
            ->assertForbidden()->assertJsonPath('reason', 'reproductive_status_forbidden');
        $this->putJson($this->url('reproductive-status'), ['reproductive_status' => 'planning', 'revision' => $form['reproductive_revision']])->assertForbidden();
        $this->assertSame([null, 'معلمة'], array_values((array) DB::table('patients')->where('id', $this->patient)->first(['reproductive_status', 'occupation'])));

        $this->actingAsRole('doctor');
        $this->putJson("/api/patients/$this->patient", ['reproductive_status' => 'planning'] + $this->personalForm())->assertOk()->assertJsonPath('data.reproductive_status', 'planning');
    }

    public function test_sex_and_pregnancy_records_are_rechecked_after_the_lock(): void
    {
        // حمل سُجّل بعد التحقق من تصحيح الجنس وقبل قفل المريضة
        $this->whenTheWriteBegins(fn () => DB::table('pregnancies')->insert(['patient_id' => $this->patient, 'outcome' => 'ongoing']));
        $this->putJson("/api/patients/$this->patient", ['sex' => 'male'] + Arr::except($this->personalForm(), ['reproductive_status', 'reproductive_revision']))
            ->assertJsonValidationErrors('sex');
        $this->assertSame('female', DB::table('patients')->where('id', $this->patient)->value('sex'));

        // والعكس: تصحيح الجنس إلى ذكر بعد التحقق من الحمل وقبل القفل
        $this->whenTheWriteBegins(fn () => DB::table('patients')->where('id', $this->patient)->update(['sex' => 'male']));
        $this->postJson($this->url('pregnancies'), ['outcome' => 'live_birth'])->assertJsonValidationErrors('patient');
        $this->assertSame(0, Pregnancy::count());
    }

    private function create(array $values): array
    {
        return $this->postJson($this->url('pregnancies'), $values)->assertCreated()->json('data');
    }

    /** ما ترسله الواجهة عند التعديل: الحقول كلها مع البصمة */
    private function form(array $record): array
    {
        return Arr::except($record, ['id', 'treatment_name', 'treatment_deleted', 'created_at', 'updated_at']);
    }

    /** نموذج البيانات الشخصية كما فُتح: البيانات الأساسية وقوائمها والحالة الإنجابية وبصمتها */
    private function personalForm(): array
    {
        $patient = $this->getJson("/api/patients/$this->patient")->assertOk()->json('data');

        return Arr::only($patient, [
            'national_id', 'hospital_id', 'registration_date', 'registration_date_precision', 'full_name', 'sex', 'follow_up_status',
            'phone', 'relative_phone', 'governorate', 'area_type', 'birth_year', 'birth_month', 'marital_status', 'education_level', 'occupation',
            'employment_status', 'smoking_status', 'pack_years', 'height_cm', 'weight_kg', 'ebv_history', 'family_history_ms', 'research_consent',
            'consent_date', 'no_comorbidities', 'no_known_allergies', 'reproductive_status', 'reproductive_revision', 'follow_up_status_date', 'notes',
        ]) + ['comorbidities' => [], 'allergies' => [], 'medications' => []];
    }

    /** ينفّذ $change مرة واحدة عند بدء معاملة الكتابة (بعد التحقق من الطلب وقبل أي قفل) */
    private function whenTheWriteBegins(callable $change): void
    {
        $done = false;
        Event::listen(TransactionBeginning::class, function () use (&$done, $change) {
            if (! $done) {
                $done = true;
                $change();
            }
        });
    }

    /** ينفّذ $change مرة واحدة بعد التحقق من الطلب وقبل قفل المريضة: كطلب متزامن حُفظ في تلك اللحظة */
    private function beforeLockingThePatient(callable $change): void
    {
        $done = false;
        DB::listen(function (QueryExecuted $query) use (&$done, $change) {
            if (! $done && str_contains($query->sql, 'from `patients`') && str_contains($query->sql, 'for update')) {
                $done = true;
                $change();
            }
        });
    }

    private function actingAsRole(string $role): void
    {
        $this->actingAs(User::factory()->create(['role_id' => Role::where('code', $role)->value('id')])->fresh());
    }

    private function url(string $path): string
    {
        return "/api/patients/$this->patient/$path";
    }

    private function patient(): int
    {
        return DB::table('patients')->insertGetId([
            'national_id' => fake()->unique()->numerify('##########'), 'hospital_id' => DB::table('hospitals')->value('id'),
            'registration_date' => '2026-01-01', 'full_name' => 'مريضة تجريبية', 'sex' => 'female',
        ]);
    }

    private function treatment(): int
    {
        return $this->postJson($this->url('treatments'), ['medication_id' => DB::table('medications')->where('name_en', 'Fingolimod')->value('id'), 'is_current' => true])
            ->assertCreated()->json('data.id');
    }
}
