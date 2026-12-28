<?php

namespace Tests\Feature;

use App\Models\AuditLog;
use App\Models\Role;
use App\Models\User;
use Database\Seeders\ReferenceDataSeeder;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Arr;
use Illuminate\Support\Facades\DB;
use Illuminate\Testing\TestResponse;
use Tests\TestCase;

/** تصدير قائمة المرضى CSV وبطاقة المريض المفردة. بيانات اصطناعية فقط */
class PatientExportTest extends TestCase
{
    use RefreshDatabase;

    protected function setUp(): void
    {
        parent::setUp();
        $this->seed(ReferenceDataSeeder::class);
        $this->actingAsRole('doctor');
    }

    public function test_the_list_is_exported_as_an_excel_ready_csv_with_a_masked_national_id(): void
    {
        $patient = $this->register([
            'national_id' => '00012345678', 'phone' => '0933111222', 'birth_year' => 1990,
            'registration_date' => '2024-03-01', 'registration_date_precision' => 'month',
            'diagnosis' => ['diagnosis' => 'ms', 'phenotype' => 'rrms'],
        ]);

        $response = $this->export()->assertOk()
            ->assertHeader('Content-Type', 'text/csv; charset=UTF-8')
            ->assertHeader('X-Content-Type-Options', 'nosniff');
        $content = $response->streamedContent();

        $this->assertStringStartsWith("\xEF\xBB\xBF", $content, 'Excel reads Arabic only with the BOM');
        $this->assertMatchesRegularExpression('/^attachment; filename=patients-\d{4}-\d{2}-\d{2}\.csv$/', $response->headers->get('Content-Disposition'));
        $this->assertStringContainsString('no-store', $response->headers->get('Cache-Control'));

        $rows = $this->rows($content);
        $this->assertSame(
            ['رمز المريض', 'الاسم الكامل', 'الرقم الوطني (آخر 3)', 'الجنس', 'سنة الميلاد', 'العمر', 'التشخيص', 'نمط التصلب المتعدد', 'المستشفى', 'تاريخ التسجيل', 'حالة المتابعة'],
            $rows[0]
        );
        $this->assertSame($patient['code'], $rows[1][0]);
        $this->assertSame('***678', $rows[1][2]);
        $this->assertSame(['أنثى', '1990'], array_slice($rows[1], 3, 2));
        $this->assertSame('2024-03', $rows[1][9], 'the date keeps its known precision');
        $this->assertSame(DB::table('hospitals')->value('name_ar'), $rows[1][8]);
        $this->assertSame(DB::table('lookup_options')->where(['category' => 'phenotype', 'code' => 'rrms'])->value('label_ar'), $rows[1][7]);

        $this->assertStringNotContainsString('00012345678', $content);
        $this->assertStringNotContainsString('0933111222', $content, 'no phone numbers in the file');
    }

    public function test_the_export_follows_the_filters_and_the_chosen_columns(): void
    {
        $this->register(['national_id' => '100', 'full_name' => 'أحمد العلي']);
        $this->register(['national_id' => '200', 'full_name' => 'سارة الحسن', 'diagnosis' => ['diagnosis' => 'nmosd']]);

        $rows = $this->rows($this->export(['diagnosis' => 'nmosd', 'columns' => ['follow_up']])->assertOk()->streamedContent());
        $this->assertSame(['رمز المريض', 'الاسم الكامل', 'الرقم الوطني (آخر 3)', 'حالة المتابعة'], $rows[0]);
        $this->assertCount(2, $rows);
        $this->assertSame('سارة الحسن', $rows[1][1]);
        $this->assertSame('', $rows[1][2], 'a short number is not partly revealed');

        $this->assertSame(['سارة الحسن'], array_column(array_slice($this->rows($this->export(['search' => 'ساره'])->streamedContent()), 1), 1));
        $this->assertSame(
            $this->getJson('/api/patients')->json('data.*.full_name'),
            array_column(array_slice($this->rows($this->export()->streamedContent()), 1), 1),
            'the same order as the list'
        );

        $this->export(['columns' => ['phone']])->assertJsonValidationErrors('columns.0');
        $this->export(['deleted' => 1])->assertForbidden();
    }

    public function test_spreadsheet_formulas_are_neutralised(): void
    {
        $this->register(['full_name' => '=HYPERLINK("http://example.test","x")']);
        $this->register(['national_id' => '2', 'full_name' => '@SUM(1)', 'diagnosis' => ['diagnosis' => 'other', 'diagnosis_other' => '-2+3']]);

        $content = $this->export()->streamedContent();

        $this->assertStringContainsString('"\'=HYPERLINK(""http://example.test"",""x"")"', $content);
        $this->assertStringContainsString("'@SUM(1)", $content);
        $this->assertStringContainsString("'-2+3", $content);
    }

    public function test_the_export_is_audited_without_the_search_text(): void
    {
        $this->register(['full_name' => 'أحمد العلي']);

        $this->export(['search' => 'أحمد', 'columns' => ['hospital']])->streamedContent();

        $log = AuditLog::where('action', 'export')->sole();
        $this->assertSame('patients', $log->table_name);
        $this->assertNull($log->record_id);
        $this->assertSame(['searched' => true, 'columns' => ['hospital'], 'rows' => 1], $log->new_values);
        $this->assertStringNotContainsString('أحمد', json_encode($log->new_values, JSON_UNESCAPED_UNICODE));
    }

    public function test_only_roles_that_may_export_get_the_file_or_the_card(): void
    {
        $patient = $this->register();

        $expected = ['admin' => [200, 200], 'nurse' => [403, 403], 'data_entry' => [403, 403], 'researcher' => [403, 403]];

        foreach ($expected as $role => $codes) {
            $this->actingAsRole($role);
            $this->assertSame($codes, [$this->export()->getStatusCode(), $this->getJson("/api/patients/$patient[id]/export")->getStatusCode()], $role);
        }

        $this->assertSame(1, AuditLog::where('action', 'export')->count(), 'a refused export is not logged');
    }

    public function test_the_card_carries_the_file_with_the_national_id_masked_and_is_logged_as_print(): void
    {
        $patient = $this->register([
            'national_id' => '00012345678',
            'allergies' => [['allergen' => 'Penicillin']],
            'diagnosis' => ['diagnosis' => 'ms', 'phenotype' => 'rrms'],
        ]);

        $response = $this->getJson("/api/patients/$patient[id]/export")->assertOk()
            ->assertJsonPath('data.national_id_tail', '678')
            ->assertJsonPath('data.full_name', $patient['full_name'])
            ->assertJsonPath('data.allergies.0.allergen', 'Penicillin')
            ->assertJsonPath('data.diagnoses.0.phenotype', 'rrms')
            ->assertJsonMissingPath('data.national_id');

        $this->assertStringNotContainsString('00012345678', $response->getContent());
        $this->assertDatabaseHas('audit_logs', ['action' => 'print', 'table_name' => 'patients', 'record_id' => $patient['id']]);
        $this->assertDatabaseMissing('audit_logs', ['action' => 'view', 'record_id' => $patient['id']]);

        $this->actingAsRole('admin');
        $this->deleteJson("/api/patients/$patient[id]")->assertNoContent();
        $this->getJson("/api/patients/$patient[id]/export")->assertNotFound();
    }

    private function export(array $query = []): TestResponse
    {
        return $this->get('/api/patients/export?'.Arr::query($query), ['Accept' => 'application/json']);
    }

    /** @return list<list<string>> */
    private function rows(string $content): array
    {
        $lines = preg_split('/\r?\n/', trim(substr($content, 3)));

        return array_map(fn ($line) => str_getcsv($line, escape: ''), $lines);
    }

    private function actingAsRole(string $role): void
    {
        $this->actingAs(User::factory()->create(['role_id' => Role::where('code', $role)->value('id')])->fresh());
    }

    private function register(array $changes = []): array
    {
        return $this->postJson('/api/patients', $changes + [
            'national_id' => '1',
            'hospital_id' => DB::table('hospitals')->value('id'),
            'registration_date' => '2026-01-10',
            'full_name' => 'مريض تجريبي',
            'sex' => 'female',
            'diagnosis' => ['diagnosis' => 'ms'],
        ])->assertCreated()->json('data');
    }
}
