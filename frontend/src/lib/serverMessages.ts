/**
 * رسائل Laravel عربية، لكن اسم الحقل المتداخل قد يرد تقنياً (history.symptoms.0.neuro system).
 * نستبدله بتسمية الواجهة. وإن كانت الرسالة نفسها غير عربية (قاعدة بلا ترجمة) أو بقي فيها نص تقني،
 * نعرض رسالة عامة بالعربية.
 */
export function localizeServerMessage(message: string, key: string, label: string | null): string {
  const variants = [key, key.replaceAll('_', ' ')]
  const withoutAttribute = variants.reduce((text, variant) => text.split(variant).join(' '), message)
  const arabic = /[\u0600-\u06FF]/.test(withoutAttribute)
  const english = /[A-Za-z]+\s+[A-Za-z]+/.test(withoutAttribute)
  const technical = /[a-z]+(?:_[a-z]+)+|[a-z]+\.\d+/.test(withoutAttribute)
  if (!arabic || english || technical) {
    return label ? `تحقق من قيمة «${label}».` : 'رفض الخادم قيمة لا تظهر في هذا النموذج. راجع البيانات أو أبلغ مسؤول النظام.'
  }
  return variants.reduce((text, variant) => text.split(variant).join(label ?? 'هذا الحقل'), message)
}
