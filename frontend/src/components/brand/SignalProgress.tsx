import { Fragment, type CSSProperties } from 'react'

const SEGMENTS = 12

/** مؤشر «جارٍ التجهيز» على شكل محور مغمّد تسري فيه الإشارة من عقدة إلى أخرى */
export function SignalProgress() {
  return (
    <div className="flex items-center gap-1.5" role="presentation">
      {Array.from({ length: SEGMENTS }, (_, i) => (
        <Fragment key={i}>
          <span
            className="seg-wave h-2.5 flex-1 rounded-full"
            style={{ '--i': i } as CSSProperties}
          />
          {i < SEGMENTS - 1 && (
            <span
              className="node-blink size-1 shrink-0 rounded-full bg-gold-400"
              style={{ '--i': i } as CSSProperties}
            />
          )}
        </Fragment>
      ))}
    </div>
  )
}
