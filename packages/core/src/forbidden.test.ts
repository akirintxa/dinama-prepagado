import { describe, expect, it } from 'vitest';
import { findForbiddenPhrases, normalizeText } from './forbidden.js';

const phrases = ['vota por', 'viva la mona', 'juega y gana'];

describe('contenido prohibido (T76)', () => {
  it('no distingue mayúsculas ni acentos', () => {
    expect(normalizeText('  VÓTA   Por ')).toBe('vota por');
    expect(findForbiddenPhrases('VOTA POR Pedro', phrases)).toEqual(['vota por']);
    expect(findForbiddenPhrases('Vótá por él', phrases)).toEqual(['vota por']);
  });
  it('detecta la frase dentro de un texto y varias frases a la vez', () => {
    expect(findForbiddenPhrases('Hoy juega y gana, y viva la mona!', phrases)).toEqual([
      'viva la mona',
      'juega y gana',
    ]);
  });
  it('no confunde frases parciales ni textos sin coincidencia', () => {
    expect(findForbiddenPhrases('vota', phrases)).toEqual([]);
    expect(findForbiddenPhrases('Su factura vence mañana', phrases)).toEqual([]);
  });
  it('ignora frases vacías', () => {
    expect(findForbiddenPhrases('hola', ['', '  '])).toEqual([]);
  });
});
