import { Decimal } from 'decimal.js';

// Decimal propio para no depender de la configuración global.
export const D = Decimal.clone({ precision: 40, rounding: Decimal.ROUND_HALF_UP });
export type Dec = InstanceType<typeof D>;
export type MoneyInput = Dec | string | number;

/** Convierte a Decimal. Un `number` solo se acepta si es entero o viene de una constante; para dinero se usan strings. */
export function dec(value: MoneyInput): Dec {
  if (typeof value === 'number' && !Number.isFinite(value)) {
    throw new Error('Valor numérico no finito');
  }
  return new D(value);
}

/** Bs con 4 decimales (DECIMAL(20,4)). */
export function round4(value: MoneyInput): Dec {
  return dec(value).toDecimalPlaces(4, Decimal.ROUND_HALF_UP);
}

/** Precios unitarios con 8 decimales (DECIMAL(20,8)). */
export function round8(value: MoneyInput): Dec {
  return dec(value).toDecimalPlaces(8, Decimal.ROUND_HALF_UP);
}

export function sum(values: MoneyInput[]): Dec {
  return values.reduce<Dec>((acc, v) => acc.plus(dec(v)), new D(0));
}
