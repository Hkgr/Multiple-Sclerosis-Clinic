import type { CSSProperties } from 'react'
import { Link } from 'react-router-dom'
import { Activity, CalendarClock, ClipboardList, ShieldCheck } from 'lucide-react'
import hospitalLogo from '../assets/brand/idlib-national-hospital.png'
import neurologyLogo from '../assets/brand/neurology-department.png'
import { AxonField, Spotlight } from '../components/brand/AxonField'
import { ClinicMark } from '../components/brand/ClinicMark'
import { SignalProgress } from '../components/brand/SignalProgress'

const FEATURES = [
  { icon: ClipboardList, title: 'سجلّ مريض موحّد', text: 'ملف شامل يرافق المريض من التسجيل حتى المتابعة.' },
  { icon: Activity, title: 'متابعة دورية دقيقة', text: 'زيارات وتقييمات منظّمة على خطّ زمني واضح.' },
  { icon: CalendarClock, title: 'مواعيد وتنبيهات', text: 'تذكير بالمتابعات والجرعات القادمة في وقتها.' },
  { icon: ShieldCheck, title: 'خصوصية وأمان', text: 'صلاحيات للطاقم الطبي وحماية لبيانات المرضى.' },
]

const delay = (s: number) => ({ '--d': `${s}s` }) as CSSProperties

export default function LaunchPage() {
  return (
    <main className="relative isolate flex min-h-dvh flex-col overflow-hidden bg-navy-950 text-mist-50">
      {/* الخلفية */}
      <div
        aria-hidden
        className="absolute inset-0 -z-10 bg-[radial-gradient(ellipse_80%_60%_at_50%_-10%,#13406b_0%,transparent_60%),radial-gradient(ellipse_60%_50%_at_100%_100%,rgb(14_140_147/0.18)_0%,transparent_60%)]"
      />
      <AxonField />
      <Spotlight />

      {/* الترويسة: الجهات المالكة */}
      <header className="rise relative z-10 mx-auto flex w-full max-w-6xl items-center justify-between px-5 pt-6 sm:px-8">
        <div className="flex items-center gap-3">
          <img
            src={hospitalLogo}
            alt="شعار مستشفى إدلب الوطني"
            className="size-11 rounded-full ring-2 ring-white/15 sm:size-12"
          />
          <div className="hidden leading-tight sm:block">
            <div className="font-display text-sm font-medium">مستشفى إدلب الوطني</div>
            <div dir="ltr" className="text-end text-[0.65rem] tracking-widest text-mist-200/60 uppercase">
              Idlib National Hospital
            </div>
          </div>
        </div>
        <div className="flex items-center gap-3">
          <div className="hidden text-end leading-tight sm:block">
            <div className="font-display text-sm font-medium">قسم الأمراض العصبية</div>
            <div dir="ltr" className="text-start text-[0.65rem] tracking-widest text-mist-200/60 uppercase">
              Neurology Department
            </div>
          </div>
          <img
            src={neurologyLogo}
            alt="شعار قسم الأمراض العصبية"
            className="size-11 rounded-full ring-2 ring-white/15 sm:size-12"
          />
        </div>
      </header>

      {/* البطل */}
      <section className="relative z-10 mx-auto flex w-full max-w-4xl flex-1 flex-col items-center px-5 pt-12 pb-10 text-center sm:pt-16">
        <div className="relative">
          <div aria-hidden className="halo absolute inset-[-30%] rounded-full bg-myelin-500/25 blur-3xl" />
          <ClinicMark className="relative size-40 drop-shadow-[0_10px_40px_rgb(14_140_147/0.35)] sm:size-52" />
        </div>

        <div
          className="rise mt-8 inline-flex items-center gap-2.5 rounded-full border border-gold-400/30 bg-gold-400/10 px-4 py-1.5 text-sm text-gold-300"
          style={delay(1.2)}
        >
          <span className="relative flex size-2">
            <span className="absolute inline-flex size-full animate-ping rounded-full bg-gold-400 opacity-75" />
            <span className="relative inline-flex size-2 rounded-full bg-gold-400" />
          </span>
          قريباً · انطلاق النظام الإلكتروني للعيادة
        </div>

        <h1
          className="rise mt-6 font-display text-4xl leading-[1.2] font-semibold text-balance sm:text-6xl"
          style={delay(1.35)}
        >
          عيادة التصلب المتعدد
          <span className="mt-1 block bg-linear-to-l from-myelin-300 via-mist-50 to-gold-300 bg-clip-text pb-2 text-transparent">
            وأمراض إزالة الميالين
          </span>
        </h1>

        <p
          className="rise mt-4 max-w-2xl text-base leading-relaxed text-mist-200/80 sm:text-lg"
          style={delay(1.5)}
        >
          نبني منصّة رقمية موحّدة لسجلّ مرضى التصلب المتعدد، تحفظ تفاصيل رحلتهم العلاجية
          وتصل الإشارة بين الطبيب والمريض دون انقطاع.
        </p>

        {/* حالة الإطلاق */}
        <div
          className="rise mt-10 w-full max-w-xl rounded-3xl border border-white/10 bg-navy-900/70 p-5 text-start shadow-2xl shadow-black/30 backdrop-blur-md sm:p-6"
          style={delay(1.7)}
        >
          <div className="mb-4 flex items-center justify-between gap-4">
            <div>
              <div className="font-display text-sm font-medium">جارٍ تجهيز النظام</div>
              <div className="text-xs text-mist-200/60">التصميم والبناء والاختبار مع الطاقم الطبي</div>
            </div>
            <span className="rounded-full bg-myelin-500/15 px-3 py-1 font-display text-xs text-myelin-300">
              الإطلاق قريباً
            </span>
          </div>
          <SignalProgress />
        </div>

        {/* ما الذي سيقدّمه النظام */}
        <ul className="mt-10 grid w-full grid-cols-1 gap-3 text-start sm:grid-cols-2 lg:grid-cols-4">
          {FEATURES.map(({ icon: Icon, title, text }, i) => (
            <li
              key={title}
              className="rise group rounded-2xl border border-white/8 bg-navy-900/70 p-4 backdrop-blur-md transition duration-300 hover:-translate-y-1 hover:border-myelin-400/40 hover:bg-navy-800/80"
              style={delay(1.9 + i * 0.1)}
            >
              <span className="mb-3 inline-flex size-9 items-center justify-center rounded-xl bg-myelin-500/15 text-myelin-300 transition group-hover:bg-gold-400/15 group-hover:text-gold-300">
                <Icon className="size-[18px]" strokeWidth={1.8} />
              </span>
              <div className="font-display text-sm font-medium">{title}</div>
              <p className="mt-1 text-xs leading-relaxed text-mist-200/60">{text}</p>
            </li>
          ))}
        </ul>
      </section>

      <footer
        className="rise relative z-10 mx-auto flex w-full max-w-6xl flex-col items-center justify-between gap-2 border-t border-white/8 px-5 py-5 text-xs text-mist-200/50 sm:flex-row sm:px-8"
        style={delay(2.3)}
      >
        <span>© {new Date().getFullYear()} مستشفى إدلب الوطني — قسم الأمراض العصبية</span>
        <Link to="/brand" className="transition hover:text-gold-300">
          الهوية البصرية للعيادة ←
        </Link>
      </footer>
    </main>
  )
}
