/** Reemplaza #dato1#, #dato2# y #dato3# (RF-18). Un valor ausente deja el texto vacío. */
export function applyTemplate(
  text: string,
  data: ReadonlyArray<string | null | undefined>,
): string {
  return text.replace(/#dato([123])#/g, (_m, n: string) => data[Number(n) - 1] ?? '');
}
