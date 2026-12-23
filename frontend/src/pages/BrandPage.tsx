import { useState, type ReactNode } from 'react'
import { Link } from 'react-router-dom'
import { RotateCcw } from 'lucide-react'
import hospitalLogo from '../assets/brand/idlib-national-hospital.png'
import neurologyLogo from '../assets/brand/neurology-department.png'
import { ClinicLockup } from '../components/brand/ClinicLockup'
import { ClinicMark } from '../components/brand/ClinicMark'

const COLORS = [
  {
    name: 'كحلي إدلب',
    token: 'navy',
    hex: '#0B2A4A',
    role: 'اللون الأساسي: الخلفيات الداكنة والعناوين والنصوص.',
    source: 'من دائرة شعار المستشفى',
    swatch: 'bg-navy-800',
    scale: ['bg-navy-950', 'bg-navy-900', 'bg-navy-800', 'bg-navy-700', 'bg-navy-600'],
  },
  {
    name: 'تركواز الميالين',
    token: 'myelin',
    hex: '#0E8C93',
    role: 'لون الهوية الثانوي: الغمد، العناصر التفاعلية، الحالات الهادئة.',
    source: 'من شعار القسم وترويسات السجل',
    swatch: 'bg-myelin-500',
    scale: ['bg-myelin-600', 'bg-myelin-500', 'bg-myelin-400', 'bg-myelin-300'],
  },
  {
    name: 'ذهبي الإشارة',
    token: 'gold',
    hex: '#F0BF55',
    role: 'لون التمييز: الإشارة العصبية، الشارات، اللحظات المهمة.',
    source: 'من الدماغ الذهبي في شعار القسم',
    swatch: 'bg-gold-400',
    scale: ['bg-gold-500', 'bg-gold-400', 'bg-gold-300'],
  },
  {
    name: 'أحمر الهلال',
    token: 'crimson',
    hex: '#D62839',
    role: 'النبضة فقط: جهد الفعل في الشعار والتنبيهات الحرجة. يُستخدم بقلّة.',
    source: 'من هلال شعار المستشفى',
    swatch: 'bg-crimson-500',
    scale: ['bg-crimson-600', 'bg-crimson-500', 'bg-crimson-400'],
  },
  {
    name: 'ضباب',
    token: 'mist',
    hex: '#F4F9FA',
    role: 'الخلفيات الفاتحة والأسطح داخل النظام.',
    source: 'محايد مشتق من التركواز',
    swatch: 'bg-mist-50 ring-1 ring-navy-800/10 ring-inset',
    scale: ['bg-mist-200', 'bg-mist-100', 'bg-mist-50'],
  },
]

const CONCEPT = [
  {
    title: 'غمد الميالين',
    text: 'ثمانية مقاطع تحيط بالمحور العصبي كما يحيط الميالين بالعصب؛ هو ما تحميه العيادة وتتابعه.',
    dot: 'bg-myelin-500',
  },
  {
    title: 'عقد رانفييه',
    text: 'الفجوات بين المقاطع، تقفز عبرها الإشارة الذهبية قفزاً ملحياً: رمز لاستمرار التوصيل رغم المرض.',
    dot: 'bg-gold-400',
  },
  {
    title: 'جهد الفعل',
    text: 'منحنى النبضة العصبية في القلب بالأحمر، صدى مباشر لخط النبض في شعار مستشفى إدلب الوطني.',
    dot: 'bg-crimson-500',
  },
]

const MOTION = [
  ['الإشارة تقفز ولا تنزلق', 'الحركة الأساسية قفزات قصيرة متسارعة بين نقاط ثابتة، تحاكي التوصيل الملحي.'],
  ['هادئة وطبية', 'حركات ناعمة بتسارع متباطئ (ease-out)، دون ارتداد أو اهتزاز.'],
  ['تحترم المستخدم', 'كل الحركة تتوقف تلقائياً عند تفعيل خيار «تقليل الحركة» في النظام.'],
]

function Section({ eyebrow, title, children }: { eyebrow: string; title: string; children: ReactNode }) {
  return (
    <section className="border-t border-navy-800/10 py-14">
      <div className="mb-8">
        <div className="font-display text-xs tracking-[0.2em] text-myelin-600">{eyebrow}</div>
        <h2 className="mt-1 font-display text-2xl font-semibold text-navy-800 sm:text-3xl">{title}</h2>
      </div>
      {children}
    </section>
  )
}

export default function BrandPage() {
  const [replay, setReplay] = useState(0)

  return (
    <main className="min-h-dvh bg-mist-50 text-navy-800">
      <div className="mx-auto max-w-6xl px-5 sm:px-8">
        <header className="flex items-center justify-between py-6">
          <ClinicLockup tone="light" className="text-sm" />
          <Link to="/" className="text-sm text-myelin-600 transition hover:text-navy-800">
            → الصفحة الرئيسية
          </Link>
        </header>

        {/* الغلاف */}
        <section className="relative mt-4 overflow-hidden rounded-[2rem] bg-navy-950 px-6 py-14 text-mist-50 sm:px-12 sm:py-20">
          <div aria-hidden className="absolute -start-20 -top-20 size-96 rounded-full bg-myelin-500/20 blur-3xl" />
          <div className="relative grid items-center gap-10 md:grid-cols-[1.2fr_1fr]">
            <div>
              <div className="font-display text-xs tracking-[0.25em] text-gold-300">الإصدار المبدئي 0.1 · كانون الأول 2026</div>
              <h1 className="mt-3 font-display text-4xl leading-tight font-semibold sm:text-5xl">الهوية البصرية للعيادة</h1>
              <p className="mt-4 max-w-lg leading-relaxed text-mist-200/75">
                هوية مستمدّة من شعاري مستشفى إدلب الوطني وقسم الأمراض العصبية، تحمل فكرة واحدة:
                <strong className="font-medium text-mist-50"> حماية الإشارة العصبية وإبقاؤها متّصلة.</strong>
              </p>
            </div>
            <div className="relative mx-auto">
              <ClinicMark key={replay} className="size-52 sm:size-64" />
              <button
                type="button"
                onClick={() => setReplay((n) => n + 1)}
                className="absolute inset-x-0 -bottom-2 mx-auto inline-flex w-fit items-center gap-1.5 rounded-full border border-white/15 bg-white/5 px-3 py-1 text-xs text-mist-200 transition hover:bg-white/10"
              >
                <RotateCcw className="size-3.5" /> إعادة الحركة
              </button>
            </div>
          </div>
        </section>

        <Section eyebrow="01 · الفكرة" title="الرمز: «عقدة رانفييه»">
          <div className="grid gap-4 md:grid-cols-3">
            {CONCEPT.map((c) => (
              <div key={c.title} className="rounded-2xl bg-white p-6 shadow-sm ring-1 ring-navy-800/5">
                <span className={`mb-4 block size-3 rounded-full ${c.dot}`} />
                <h3 className="font-display text-lg font-medium">{c.title}</h3>
                <p className="mt-2 text-sm leading-relaxed text-navy-800/70">{c.text}</p>
              </div>
            ))}
          </div>
        </Section>

        <Section eyebrow="02 · الشعار" title="صيغ الشعار">
          <div className="grid gap-4 md:grid-cols-2">
            <div className="flex min-h-56 items-center justify-center rounded-2xl bg-navy-950 p-8">
              <ClinicLockup tone="dark" className="text-xl" />
            </div>
            <div className="flex min-h-56 items-center justify-center rounded-2xl bg-white p-8 ring-1 ring-navy-800/5">
              <ClinicLockup tone="light" className="text-xl" />
            </div>
            <div className="flex min-h-56 items-center justify-center rounded-2xl bg-navy-900 p-8">
              <ClinicLockup tone="dark" layout="stacked" className="text-lg" />
            </div>
            <div className="flex min-h-56 items-center justify-around rounded-2xl bg-mist-100 p-8">
              {[96, 56, 32, 20].map((s) => (
                <div key={s} className="flex flex-col items-center gap-3">
                  <ClinicMark tone="light" animated={false} title={`${s}px`} className="shrink-0" style={{ width: s, height: s }} />
                  <span className="font-display text-xs text-navy-800/50">{s}px</span>
                </div>
              ))}
            </div>
          </div>
          <div className="mt-6 grid gap-4 rounded-2xl bg-white p-6 text-sm leading-relaxed text-navy-800/75 ring-1 ring-navy-800/5 md:grid-cols-3">
            <p><strong className="font-medium text-navy-800">المساحة الآمنة:</strong> فراغ حول الشعار لا يقل عن نصف قطر الحلقة.</p>
            <p><strong className="font-medium text-navy-800">الحد الأدنى:</strong> 20px للرمز منفرداً، و160px للشعار الكامل.</p>
            <p><strong className="font-medium text-navy-800">لا يُسمح:</strong> بتغيير ألوان الرمز، أو تدويره، أو إضافة ظلال عليه.</p>
          </div>
        </Section>

        <Section eyebrow="03 · المظلة" title="العلاقة مع الجهات الأم">
          <div className="flex flex-col items-center gap-6 rounded-2xl bg-white p-8 ring-1 ring-navy-800/5 sm:flex-row sm:justify-between">
            <ClinicLockup tone="light" className="text-lg" />
            <div className="flex items-center gap-4">
              <span className="text-xs text-navy-800/50">بإشراف</span>
              <img src={hospitalLogo} alt="مستشفى إدلب الوطني" className="size-14 rounded-full" />
              <img src={neurologyLogo} alt="قسم الأمراض العصبية" className="size-14 rounded-full ring-1 ring-navy-800/10" />
            </div>
          </div>
          <p className="mt-4 text-sm text-navy-800/60">
            شعار العيادة هو العنصر الرئيسي داخل النظام، ويظهر شعارا المستشفى والقسم كجهات أم في الترويسة والتقارير المطبوعة.
          </p>
        </Section>

        <Section eyebrow="04 · الألوان" title="لوحة الألوان">
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-5">
            {COLORS.map((c) => (
              <div key={c.token} className="overflow-hidden rounded-2xl bg-white ring-1 ring-navy-800/5">
                <div className={`h-28 ${c.swatch}`} />
                <div className="flex h-2">
                  {c.scale.map((s) => <span key={s} className={`flex-1 ${s}`} />)}
                </div>
                <div className="p-4">
                  <div className="font-display font-medium">{c.name}</div>
                  <div dir="ltr" className="text-end font-mono text-xs text-navy-800/50">{c.hex} · {c.token}</div>
                  <p className="mt-2 text-xs leading-relaxed text-navy-800/70">{c.role}</p>
                  <p className="mt-2 text-[0.7rem] text-myelin-600">{c.source}</p>
                </div>
              </div>
            ))}
          </div>
        </Section>

        <Section eyebrow="05 · الخطوط" title="الطباعة">
          <div className="grid gap-4 md:grid-cols-2">
            <div className="rounded-2xl bg-white p-6 ring-1 ring-navy-800/5">
              <div className="text-xs text-navy-800/50">خط العناوين · Readex Pro</div>
              <div className="mt-3 font-display text-5xl font-semibold">أ ب ت ث</div>
              <div className="mt-3 font-display text-2xl">رحلة المريض تبدأ هنا</div>
              <div className="mt-2 font-display text-sm text-navy-800/60" dir="ltr">Readex Pro — 300 · 400 · 500 · 600</div>
            </div>
            <div className="rounded-2xl bg-white p-6 ring-1 ring-navy-800/5">
              <div className="text-xs text-navy-800/50">خط النصوص والبيانات · IBM Plex Sans Arabic</div>
              <div className="mt-3 text-5xl font-medium">أ ب ت ث</div>
              <p className="mt-3 leading-relaxed text-navy-800/75">
                خط واضح ومريح للقراءة الطويلة والجداول والنماذج الطبية، يدعم الأرقام والمصطلحات اللاتينية بانسجام: EDSS 3.5 · MRI · DMT.
              </p>
            </div>
          </div>
        </Section>

        <Section eyebrow="06 · الحركة" title="مبادئ الحركة">
          <div className="grid gap-4 md:grid-cols-3">
            {MOTION.map(([title, text], i) => (
              <div key={title} className="rounded-2xl bg-white p-6 ring-1 ring-navy-800/5">
                <div className="font-display text-3xl font-semibold text-myelin-500/40">0{i + 1}</div>
                <h3 className="mt-2 font-display font-medium">{title}</h3>
                <p className="mt-2 text-sm leading-relaxed text-navy-800/70">{text}</p>
              </div>
            ))}
          </div>
        </Section>

        <footer className="border-t border-navy-800/10 py-8 text-center text-xs text-navy-800/50">
          هوية مبدئية قابلة للتطوير — مستشفى إدلب الوطني · قسم الأمراض العصبية
        </footer>
      </div>
    </main>
  )
}
