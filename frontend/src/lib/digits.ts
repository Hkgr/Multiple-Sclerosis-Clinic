const ARABIC_INDIC = /[٠-٩]/g
const EASTERN_ARABIC = /[۰-۹]/g

/** ٠١٢ أو ۰۱۲ ← 012 (الأصفار في البداية تبقى كما هي) */
export function toAsciiDigits(value: string) {
  return value
    .replace(ARABIC_INDIC, (digit) => String(digit.charCodeAt(0) - 0x0660))
    .replace(EASTERN_ARABIC, (digit) => String(digit.charCodeAt(0) - 0x06f0))
}
