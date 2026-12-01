import { existsSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { parseShipmentFile, TemplateError } from './shipmentFile.js';
import { buildSimple, buildTemplate } from './testFiles.js';

describe('parser de plantillas Excel (T09, T10)', () => {
  it('lee la plantilla simple, el mensaje por defecto y las filas con mensaje propio', async () => {
    const buf = await buildSimple(
      [
        ['04121234567', ''],
        [4141234567, 'Mensaje propio'],
      ],
      'Mensaje por defecto',
    );
    const parsed = await parseShipmentFile(buf);
    expect(parsed.type).toBe('envio_push_simple');
    expect(parsed.baseMessage).toBe('Mensaje por defecto');
    expect(parsed.rows).toHaveLength(2);
    expect(parsed.rows[0]).toMatchObject({ rowNumber: 8, phone: '04121234567', message: '' });
    expect(parsed.rows[1]).toMatchObject({
      rowNumber: 9,
      phone: 4141234567,
      message: 'Mensaje propio',
    });
  });

  it('lee la plantilla template con hasta tres datos', async () => {
    const buf = await buildTemplate('Hola #dato1# #dato2# #dato3#', [
      ['04121234567', 'Ana', '10', '5/12'],
      ['04141234567', 'Luis'],
    ]);
    const parsed = await parseShipmentFile(buf);
    expect(parsed.type).toBe('envio_template_simple');
    expect(parsed.baseMessage).toBe('Hola #dato1# #dato2# #dato3#');
    expect(parsed.rows.map((r) => r.data)).toEqual([
      ['Ana', '10', '5/12'],
      ['Luis', '', ''],
    ]);
    expect(parsed.rows[0]!.rowNumber).toBe(9);
  });

  it('ignora las filas totalmente en blanco', async () => {
    const buf = await buildSimple(
      [['04121234567', 'a'], [null], [undefined, undefined], ['04141234567', 'b']],
      'x',
    );
    expect((await parseShipmentFile(buf)).rows.map((r) => r.rowNumber)).toEqual([8, 11]);
  });

  it('conserva una fila con mensaje y sin teléfono para marcarla inválida después', async () => {
    const buf = await buildSimple([[undefined, 'solo mensaje']], 'x');
    expect((await parseShipmentFile(buf)).rows[0]).toMatchObject({
      phone: null,
      message: 'solo mensaje',
    });
  });

  it('da un error claro con un tipo desconocido', async () => {
    const buf = await buildTemplate('x', [], 'otra_cosa');
    await expect(parseShipmentFile(buf)).rejects.toThrow(/Tipo de plantilla desconocido/);
  });

  it('rechaza un archivo que no es Excel (CSV o TXT)', async () => {
    await expect(parseShipmentFile(Buffer.from('04121234567;hola\n'))).rejects.toBeInstanceOf(
      TemplateError,
    );
  });

  const real = process.env.DINAMA_TEMPLATES_DIR;
  it.skipIf(!real || !existsSync(real))(
    'lee las plantillas reales de Dinama (DINAMA_TEMPLATES_DIR)',
    async () => {
      const { readFile } = await import('node:fs/promises');
      const simple = await parseShipmentFile(
        await readFile(`${real}/plantillaEnvioPush-NV-v1.0.xlsx`),
      );
      expect(simple.type).toBe('envio_push_simple');
      const tpl = await parseShipmentFile(
        await readFile(`${real}/plantillaEnvioPushTemplateMultiData-NV-v1.0.xlsx`),
      );
      expect(tpl.type).toBe('envio_template_simple');
      expect(tpl.baseMessage).toContain('#dato1#');
    },
  );
});
