<?php

namespace Tests\Feature;

use App\Enums\Permission;
use App\Models\AuditLog;
use App\Models\Role;
use App\Models\User;
use Database\Seeders\ReferenceDataSeeder;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\Hash;
use Tests\TestCase;

class AuthTest extends TestCase
{
    use RefreshDatabase;

    protected function setUp(): void
    {
        parent::setUp();
        $this->seed(ReferenceDataSeeder::class);

        // الطلبات تأتي من الواجهة، فيستخدم Sanctum الجلسة
        config(['sanctum.stateful' => ['localhost']]);
        $this->withHeader('Origin', 'http://localhost');
    }

    public function test_user_logs_in_and_out(): void
    {
        $user = $this->user('nurse');

        $this->login($user)
            ->assertOk()
            ->assertJsonPath('data.email', $user->email)
            ->assertJsonPath('data.role.code', 'nurse')
            ->assertJsonPath('data.permissions', ['patients.view', 'care.manage'])
            ->assertJsonMissingPath('data.password');
        $this->assertDatabaseHas('audit_logs', ['user_id' => $user->id, 'action' => 'login']);

        $this->nextRequest()->getJson('/api/user')->assertOk()->assertJsonPath('data.id', $user->id);
        $this->nextRequest()->postJson('/api/logout')->assertNoContent();
        $this->nextRequest()->getJson('/api/user')->assertUnauthorized();
    }

    public function test_wrong_password_and_disabled_account_get_the_same_answer(): void
    {
        $active = $this->user('doctor');
        $disabled = $this->user('doctor', ['is_active' => false]);

        $wrong = $this->login($active, 'wrong')->assertUnprocessable()->json('errors.email');
        $this->assertSame($wrong, $this->login($disabled)->assertUnprocessable()->json('errors.email'));
        $this->assertGuest('web');
    }

    public function test_login_is_rate_limited_per_account(): void
    {
        $user = $this->user('doctor');

        for ($i = 0; $i < 5; $i++) {
            $this->login($user, 'wrong')->assertUnprocessable();
        }

        $this->login($user)->assertTooManyRequests();
        $this->login($this->user('doctor'))->assertOk();
    }

    public function test_login_from_an_unknown_domain_is_refused(): void
    {
        $this->withHeader('Origin', 'http://evil.example');

        $this->login($this->user('doctor'))->assertBadRequest();
    }

    public function test_guest_gets_401_even_without_asking_for_json(): void
    {
        $this->get('/api/user')->assertUnauthorized();
        $this->getJson('/api/users')->assertUnauthorized();
    }

    public function test_open_session_ends_when_the_account_is_disabled(): void
    {
        $user = $this->user('doctor');
        $this->login($user)->assertOk();

        $user->forceFill(['is_active' => false])->save();

        $this->nextRequest()->getJson('/api/user')->assertUnauthorized();
        $user->forceFill(['is_active' => true])->save();
        $this->nextRequest()->getJson('/api/user')->assertUnauthorized();
    }

    public function test_user_changes_own_password_and_stays_logged_in(): void
    {
        $user = $this->user('doctor');
        $this->login($user)->assertOk();
        $new = ['password' => 'new-pass-123', 'password_confirmation' => 'new-pass-123'];

        $this->nextRequest()->putJson('/api/user/password', ['current_password' => 'wrong'] + $new)->assertJsonValidationErrors('current_password');
        $this->nextRequest()->putJson('/api/user/password', ['current_password' => 'password', 'password' => 'short', 'password_confirmation' => 'short'])->assertJsonValidationErrors('password');
        $this->nextRequest()->putJson('/api/user/password', ['current_password' => 'password'] + $new)->assertNoContent();

        $this->assertTrue(Hash::check('new-pass-123', $user->fresh()->password));
        $this->nextRequest()->getJson('/api/user')->assertOk();
    }

    public function test_password_reset_by_admin_ends_open_sessions(): void
    {
        $user = $this->user('doctor');
        $this->login($user)->assertOk();

        $user->update(['password' => 'new-pass-123']);

        $this->nextRequest()->getJson('/api/user')->assertUnauthorized();
    }

    public function test_every_role_has_configured_permissions(): void
    {
        $this->assertEqualsCanonicalizing(Role::pluck('code')->all(), array_keys(config('permissions')));

        $this->assertFalse($this->user('researcher')->can(Permission::ViewPatients->value));
        $this->assertFalse($this->user('nurse')->can(Permission::ManageClinical->value));
        $this->assertTrue($this->user('doctor')->can(Permission::ManageClinical->value));
        $this->assertTrue($this->user('admin')->can(Permission::DeletePatients->value));
        $this->assertSame([], User::factory()->create()->fresh()->permissions());
    }

    public function test_only_admin_manages_users(): void
    {
        foreach (['doctor', 'nurse', 'data_entry', 'researcher'] as $role) {
            $this->actingAs($this->user($role));
            $this->getJson('/api/users')->assertForbidden();
            $this->getJson('/api/roles')->assertForbidden();
            $this->postJson('/api/users', [])->assertForbidden();
            $this->putJson('/api/users/'.auth()->id(), ['role' => 'admin'])->assertForbidden();
        }

        $this->actingAs($this->user('admin'));
        $this->getJson('/api/users')->assertOk()->assertJsonCount(5, 'data');
        $this->getJson('/api/roles')->assertOk()->assertJsonCount(5, 'data');
    }

    public function test_admin_creates_and_updates_a_user_with_an_audit_trail(): void
    {
        $this->actingAs($admin = $this->user('admin'));

        $id = $this->postJson('/api/users', ['name' => 'New Doctor', 'email' => 'doctor@example.com', 'password' => 'secret-123', 'role' => 'doctor'])
            ->assertCreated()->assertJsonPath('data.role.code', 'doctor')->assertJsonPath('data.is_active', true)->json('data.id');
        $this->putJson("/api/users/$id", ['role' => 'nurse', 'is_active' => false, 'password' => 'secret-456'])
            ->assertOk()->assertJsonPath('data.role.code', 'nurse')->assertJsonPath('data.is_active', false);
        $this->postJson('/api/users', ['name' => 'x', 'email' => 'doctor@example.com', 'password' => 'secret-123', 'role' => 'boss'])
            ->assertJsonValidationErrors(['email', 'role']);

        $logs = AuditLog::where('table_name', 'users')->where('record_id', $id)->orderBy('id')->get();
        $this->assertSame(['create', 'update'], $logs->pluck('action')->all());
        $this->assertSame([$admin->id], $logs->pluck('user_id')->unique()->all());
        $this->assertTrue($logs[1]->new_values['password_changed']);
        $this->assertStringNotContainsString('$2y$', $logs->toJson());
    }

    public function test_admin_cannot_lock_themselves_out(): void
    {
        $this->actingAs($admin = $this->user('admin'));

        $this->putJson("/api/users/$admin->id", ['is_active' => false])->assertJsonValidationErrors('is_active');
        $this->putJson("/api/users/$admin->id", ['role' => 'doctor'])->assertJsonValidationErrors('role');
        $this->putJson("/api/users/$admin->id", ['name' => 'Renamed', 'role' => 'admin', 'is_active' => true])->assertOk();
    }

    public function test_make_admin_command(): void
    {
        $this->artisan('clinic:make-admin first@example.com')
            ->expectsQuestion('Name', 'First Admin')->expectsQuestion('Password', 'secret-123')->assertSuccessful();
        $this->assertSame('admin', User::firstWhere('email', 'first@example.com')->role->code);

        $existing = User::factory()->create();
        $this->artisan("clinic:make-admin $existing->email")->assertSuccessful();
        $this->assertSame('admin', $existing->fresh()->role->code);

        $this->artisan('clinic:make-admin weak@example.com')
            ->expectsQuestion('Name', 'Weak')->expectsQuestion('Password', 'short')->assertFailed();
    }

    private function user(string $role, array $values = []): User
    {
        return User::factory()->create($values + ['role_id' => Role::where('code', $role)->value('id')])->fresh();
    }

    private function login(User $user, string $password = 'password')
    {
        return $this->nextRequest()->postJson('/api/login', ['email' => $user->email, 'password' => $password]);
    }

    /** ينسى المستخدم المحمّل في الذاكرة، فيُقرأ من الجلسة كما في طلب جديد. */
    private function nextRequest(): static
    {
        $this->app['auth']->forgetGuards();

        return $this;
    }
}
