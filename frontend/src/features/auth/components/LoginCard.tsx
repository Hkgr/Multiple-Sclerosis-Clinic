import { useRef, useState, type FormEvent, type PointerEvent } from 'react'
import { useForm, useWatch } from 'react-hook-form'
import { zodResolver } from '@hookform/resolvers/zod'
import { motion, useMotionTemplate, useMotionValue, useReducedMotion, useSpring, useTransform } from 'framer-motion'
import { Eye, EyeOff, Lock, LogIn, Mail } from 'lucide-react'
import { ClinicLockup } from '../../../components/brand/ClinicLockup'
import { toApiError, type ApiError } from '../../../lib/apiError'
import { useLogin } from '../hooks'
import { loginSchema, type LoginCredentials, type LoginInput } from '../types'
import styles from '../login.module.css'

const INVALID_CREDENTIALS = 'البريد الإلكتروني أو كلمة المرور غير صحيحة.'
const FIELDS = ['email', 'password'] as const

function canTilt(event: PointerEvent, reduced: boolean | null) {
  return !reduced && event.pointerType === 'mouse' && window.matchMedia('(hover: hover) and (pointer: fine)').matches
}

export default function LoginCard() {
  const [showPassword, setShowPassword] = useState(false)
  const [credentialsRejected, setCredentialsRejected] = useState(false)
  const submitting = useRef(false)
  const card = useRef<HTMLDivElement>(null)
  const login = useLogin()
  const loading = login.isPending

  // ميلان ثلاثي الأبعاد حتى 9 درجات + انعكاس ضوئي يتبع المؤشر (كما في المرجع)
  const reduced = useReducedMotion()
  const mouseX = useMotionValue(0)
  const mouseY = useMotionValue(0)
  const rotateX = useSpring(useTransform(mouseY, [-180, 180], [9, -9]), { stiffness: 180, damping: 28 })
  const rotateY = useSpring(useTransform(mouseX, [-180, 180], [-9, 9]), { stiffness: 180, damping: 28 })
  const glareX = useTransform(mouseX, [-180, 180], ['0%', '100%'])
  const glareY = useTransform(mouseY, [-180, 180], ['0%', '100%'])
  const glare = useMotionTemplate`radial-gradient(circle at ${glareX} ${glareY}, rgba(255,255,255,.14) 0%, transparent 60%)`

  const {
    register,
    handleSubmit,
    control,
    setError,
    setFocus,
    setValue,
    clearErrors,
    formState: { errors },
  } = useForm<LoginInput, unknown, LoginCredentials>({
    resolver: zodResolver(loginSchema),
    defaultValues: { email: '', password: '' },
    mode: 'onSubmit',
    reValidateMode: 'onChange',
  })
  const [email, password] = useWatch({ control, name: ['email', 'password'] })

  function showServerError(error: ApiError) {
    const fields = FIELDS.filter((field) => error.fieldErrors[field]?.length)

    // Laravel يرفض بيانات الدخول بـ 422 على حقل email وحده
    if (error.kind === 'validation' && fields.length === 1 && fields[0] === 'email') {
      setCredentialsRejected(true)
      setError('root.server', { message: INVALID_CREDENTIALS })
      setValue('password', '')
      setFocus('password')
      return
    }

    setError('root.server', { message: error.message })
    fields.forEach((field, index) => {
      setError(field, { type: 'server', message: error.fieldErrors[field][0] }, { shouldFocus: index === 0 })
    })
  }

  async function submitCredentials(values: LoginCredentials) {
    if (submitting.current) return
    submitting.current = true
    setCredentialsRejected(false)
    clearErrors('root')
    try {
      // عند النجاح يضع useLogin المستخدم في الكاش، فينقله GuestRoute إلى /dashboard
      await login.mutateAsync(values)
    } catch (reason) {
      showServerError(toApiError(reason))
    } finally {
      submitting.current = false
    }
  }

  function onSubmit(event: FormEvent<HTMLFormElement>) {
    void handleSubmit(submitCredentials)(event)
  }

  const formError = errors.root?.server?.message
  const emailInvalid = Boolean(errors.email) || credentialsRejected
  const passwordInvalid = Boolean(errors.password) || credentialsRejected
  const year = new Date().getFullYear()

  return (
    <motion.div
      ref={card}
      className={styles.tilt}
      style={{ rotateX, rotateY }}
      onPointerMove={(event) => {
        if (!canTilt(event, reduced) || !card.current) return
        const bounds = card.current.getBoundingClientRect()
        mouseX.set(event.clientX - bounds.left - bounds.width / 2)
        mouseY.set(event.clientY - bounds.top - bounds.height / 2)
      }}
      onPointerLeave={() => {
        mouseX.set(0)
        mouseY.set(0)
      }}
    >
      <motion.div className={styles.glare} style={{ background: glare }} aria-hidden="true" />
      <section className={styles.card} aria-labelledby="login-heading">
        <div className={styles.topBar} aria-hidden="true" />
        <div className={styles.flagCorner} data-flag="sy" aria-hidden="true">
          <div className={styles.flagRibbon}>
            <span>★</span>
            <span>★</span>
            <span>★</span>
          </div>
        </div>

        <header className={styles.brand}>
          <div className={styles.wordmark}>
            <ClinicLockup tone="light" layout="stacked" animated />
            <p>نظام إدارة العيادة الإلكتروني</p>
          </div>
        </header>

        <div className={styles.divider}>
          <span />
          <h1 id="login-heading">تسجيل الدخول</h1>
          <span />
        </div>

        <form className={styles.form} onSubmit={onSubmit} noValidate aria-busy={loading}>
          {formError && (
            <p id="form-error" className={styles.error} role="alert">
              {formError}
            </p>
          )}

          <div>
            <label className={styles.srOnly} htmlFor="email">
              البريد الإلكتروني
            </label>
            <div className={`${styles.field} ${email ? styles.filled : ''}`}>
              <Mail className={styles.fieldIcon} aria-hidden="true" />
              <input
                id="email"
                type="email"
                inputMode="email"
                autoComplete="username"
                autoCapitalize="none"
                spellCheck={false}
                dir="ltr"
                className={styles.email}
                placeholder="البريد الإلكتروني"
                readOnly={loading}
                aria-invalid={emailInvalid}
                aria-describedby={errors.email ? 'email-error' : credentialsRejected ? 'form-error' : undefined}
                {...register('email', { onChange: () => setCredentialsRejected(false) })}
              />
            </div>
            {errors.email && (
              <p id="email-error" className={styles.fieldError} role="alert">
                {errors.email.message}
              </p>
            )}
          </div>

          <div>
            <label className={styles.srOnly} htmlFor="password">
              كلمة المرور
            </label>
            <div className={`${styles.field} ${password ? styles.filled : ''}`}>
              <Lock className={styles.fieldIcon} aria-hidden="true" />
              <input
                id="password"
                type={showPassword ? 'text' : 'password'}
                autoComplete="current-password"
                className={styles.password}
                placeholder="كلمة المرور"
                readOnly={loading}
                aria-invalid={passwordInvalid}
                aria-describedby={errors.password ? 'password-error' : credentialsRejected ? 'form-error' : undefined}
                {...register('password', { onChange: () => setCredentialsRejected(false) })}
              />
              <button
                type="button"
                className={styles.showPassword}
                aria-label={showPassword ? 'إخفاء كلمة المرور' : 'إظهار كلمة المرور'}
                aria-pressed={showPassword}
                aria-controls="password"
                onClick={() => setShowPassword((value) => !value)}
              >
                {showPassword ? <EyeOff aria-hidden="true" /> : <Eye aria-hidden="true" />}
              </button>
            </div>
            {errors.password && (
              <p id="password-error" className={styles.fieldError} role="alert">
                {errors.password.message}
              </p>
            )}
          </div>

          <button className={styles.submit} type="submit" disabled={loading}>
            <span className={styles.shimmer} aria-hidden="true" />
            {loading ? (
              <>
                <span className={styles.spinner} aria-hidden="true" />
                <span>جارٍ تسجيل الدخول...</span>
              </>
            ) : (
              <>
                <LogIn aria-hidden="true" />
                <span>دخول</span>
              </>
            )}
          </button>
          <span className={styles.srOnly} role="status">
            {loading ? 'جارٍ تسجيل الدخول، يرجى الانتظار.' : ''}
          </span>
        </form>

        <footer className={styles.footer}>
          <span>© {year}</span>
          <span aria-hidden="true">·</span>
          <span>جميع الحقوق محفوظة</span>
        </footer>
      </section>
    </motion.div>
  )
}
