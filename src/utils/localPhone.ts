// Show an Iraqi phone as one block of digits: 07XXXXXXXXX (no spaces, no +964).
// One unbroken digit run can't be re-ordered by right-to-left text (printer, Arabic UI).
export function localPhone(raw: unknown): string {
  const s = String(raw ?? '').replace(/[٠-٩]/g, (d) => String('٠١٢٣٤٥٦٧٨٩'.indexOf(d))).replace(/[۰-۹]/g, (d) => String('۰۱۲۳۴۵۶۷۸۹'.indexOf(d)));
  let d = s.replace(/\D/g, '');
  if (!d) return String(raw ?? '').trim();
  if (d.startsWith('00964')) d = d.slice(5);
  else if (d.startsWith('964')) d = d.slice(3);
  if (d.length === 10 && d.startsWith('7')) d = '0' + d;
  return d;
}
