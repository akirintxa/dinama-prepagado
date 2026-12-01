import { describe, expect, it } from 'vitest';
import { applyTemplate } from './template.js';

describe('plantilla con datos (T08)', () => {
  const text = 'Hola #dato1#, debe #dato2# al #dato3#.';
  it('reemplaza 1, 2 y 3 parámetros', () => {
    expect(applyTemplate('Hola #dato1#', ['Ana'])).toBe('Hola Ana');
    expect(applyTemplate('#dato1# y #dato2#', ['a', 'b'])).toBe('a y b');
    expect(applyTemplate(text, ['Ana', '10', '5/12'])).toBe('Hola Ana, debe 10 al 5/12.');
  });
  it('deja vacío un parámetro ausente o vacío', () => {
    expect(applyTemplate(text, ['Ana', '', undefined])).toBe('Hola Ana, debe  al .');
  });
  it('reemplaza cada aparición', () => {
    expect(applyTemplate('#dato1#-#dato1#', ['x'])).toBe('x-x');
  });
});
