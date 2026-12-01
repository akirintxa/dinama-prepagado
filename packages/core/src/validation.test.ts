import { describe, expect, it } from 'vitest';
import { parseShipmentFile } from './shipmentFile.js';
import { validateShipment } from './validation.js';
import { buildSimple, buildTemplate } from './testFiles.js';

async function ok(res: ReturnType<typeof validateShipment>) {
  if (res.status !== 'ok') throw new Error('se esperaba status ok');
  return res;
}

describe('validación y resumen (T11)', () => {
  it('clasifica válidos, inválidos, duplicados y lista negra', async () => {
    const file = await parseShipmentFile(
      await buildSimple(
        [
          ['04121234567', 'uno'], // válido
          ['04141234567', ''], // válido con mensaje por defecto
          ['04121234567', 'otro texto'], // duplicado (por teléfono, no por contenido)
          ['02121234567', 'x'], // prefijo inválido
          ['abc', 'x'], // ilegible
          [undefined, 'sin teléfono'], // vacío
          ['04161234567', ''], // válido con defecto
          ['04241112233', 'x'], // lista negra
        ],
        'Mensaje por defecto',
      ),
    );
    const res = await ok(validateShipment(file, { blacklist: new Set(['584241112233']) }));
    expect(res.valid.map((m) => m.rowNumber)).toEqual([8, 9, 14]);
    expect(res.duplicates.map((m) => m.rowNumber)).toEqual([10]);
    expect(res.invalid).toEqual([
      { rowNumber: 11, reason: 'bad_prefix' },
      { rowNumber: 12, reason: 'unreadable_phone' },
      { rowNumber: 13, reason: 'empty_phone' },
    ]);
    expect(res.blacklisted.map((m) => m.rowNumber)).toEqual([15]);
    expect(res.totalMessages).toBe(3);
    expect(res.totalSegments).toBe(3);
    expect(res.valid[1]!.text).toBe('Mensaje por defecto');
    expect(res.requiresSegmentAcceptance).toBe(false);
  });

  it('una fila sin mensaje y sin mensaje por defecto es inválida', async () => {
    const file = await parseShipmentFile(await buildSimple([['04121234567', '']], ''));
    const res = await ok(validateShipment(file));
    expect(res.invalid).toEqual([{ rowNumber: 8, reason: 'no_message' }]);
  });

  it('"incluir duplicados" envía y cobra cada fila repetida', async () => {
    const file = await parseShipmentFile(
      await buildSimple(
        [
          ['04121234567', 'a'],
          ['4121234567', 'b'],
          ['+584121234567', 'c'],
        ],
        'x',
      ),
    );
    const excluded = await ok(validateShipment(file));
    expect([excluded.totalMessages, excluded.duplicates.length]).toEqual([1, 2]);
    const included = await ok(validateShipment(file, { includeDuplicates: true }));
    expect([included.totalMessages, included.duplicates.length, included.totalSegments]).toEqual([
      3, 0, 3,
    ]);
  });

  it('un número en lista negra repetido no cuenta como duplicado', async () => {
    const file = await parseShipmentFile(
      await buildSimple(
        [
          ['04121234567', 'a'],
          ['04121234567', 'b'],
        ],
        'x',
      ),
    );
    const res = await ok(validateShipment(file, { blacklist: new Set(['584121234567']) }));
    expect([res.blacklisted.length, res.duplicates.length, res.valid.length]).toEqual([2, 0, 0]);
  });

  it('suma segmentos y exige aceptarlos si hay más de uno o UCS-2', async () => {
    const file = await parseShipmentFile(
      await buildSimple(
        [
          ['04121234567', 'a'.repeat(200)],
          ['04141234567', 'hola'],
        ],
        'x',
      ),
    );
    const res = await ok(validateShipment(file));
    expect(res.totalSegments).toBe(3);
    expect(res.requiresSegmentAcceptance).toBe(true);
    const ucs = await parseShipmentFile(await buildSimple([['04121234567', 'camión']], 'x'));
    expect((await ok(validateShipment(ucs))).requiresSegmentAcceptance).toBe(true);
  });

  it('la vista previa trae los primeros 20 mensajes', async () => {
    const rows = Array.from({ length: 30 }, (_, i): [string, string] => [
      `041212345${String(i).padStart(2, '0')}`,
      'm',
    ]);
    const file = await parseShipmentFile(await buildSimple(rows, 'x'));
    const res = await ok(validateShipment(file));
    expect(res.preview).toHaveLength(20);
    expect(res.totalMessages).toBe(30);
  });

  it('con plantilla template reemplaza los datos y calcula segmentos del texto final', async () => {
    const file = await parseShipmentFile(
      await buildTemplate('Hola #dato1#, saldo #dato2#', [
        ['04121234567', 'Ana', '10'],
        ['04141234567', 'Luis', '20'],
      ]),
    );
    const res = await ok(validateShipment(file));
    expect(res.valid.map((m) => m.text)).toEqual(['Hola Ana, saldo 10', 'Hola Luis, saldo 20']);
  });
});

describe('contenido prohibido en la validación (T76)', () => {
  it('rechaza el archivo completo, sin resumen, con las filas y frases causantes', async () => {
    const file = await parseShipmentFile(
      await buildSimple(
        [
          ['04121234567', 'Su factura vence hoy'],
          ['04141234567', 'VOTA por Pedro'],
          ['abc', 'Juega y gana hoy'], // fila con teléfono inválido: igual rechaza el archivo
        ],
        'x',
      ),
    );
    const res = validateShipment(file, { forbiddenPhrases: ['vota por', 'juega y gana'] });
    expect(res).toEqual({
      status: 'rejected',
      reason: 'forbidden_content',
      hits: [
        { rowNumber: 9, phrases: ['vota por'] },
        { rowNumber: 10, phrases: ['juega y gana'] },
      ],
    });
  });

  it('detecta la frase en el mensaje por defecto de todas las filas', async () => {
    const file = await parseShipmentFile(await buildSimple([['04121234567', '']], 'Viva la mona'));
    const res = validateShipment(file, { forbiddenPhrases: ['viva la mona'] });
    expect(res.status).toBe('rejected');
  });
});
