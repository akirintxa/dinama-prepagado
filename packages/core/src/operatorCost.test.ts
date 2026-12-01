import { describe, expect, it } from 'vitest';
import { productShare, weightedOperatorCost } from './operatorCost.js';

describe('costo de operadora ponderado (T77)', () => {
  const ratesBs = { digitel: '1.0', movistar: '2.0', movilnet: '4.0' };
  it('pondera por la distribución real de segmentos y convierte con la tasa BCV', () => {
    const r = weightedOperatorCost({
      ratesBs,
      segments: { digitel: 50, movistar: 30, movilnet: 20 },
      bcvRate: '100',
    });
    // 0.5*1 + 0.3*2 + 0.2*4 = 1.9 Bs → 0.019 USD
    expect(r.avgBs.toString()).toBe('1.9');
    expect(r.usdPerSms.toString()).toBe('0.019');
  });
  it('sin tráfico las tres operadoras pesan igual', () => {
    const r = weightedOperatorCost({
      ratesBs,
      segments: { digitel: 0, movistar: 0, movilnet: 0 },
      bcvRate: '70',
    });
    expect(r.avgBs.toString()).toBe('2.33333333');
  });
  it('una sola operadora con tráfico usa su tarifa', () => {
    const r = weightedOperatorCost({
      ratesBs,
      segments: { digitel: 0, movistar: 10, movilnet: 0 },
      bcvRate: '2',
    });
    expect(r.usdPerSms.toString()).toBe('1');
  });
  it('rechaza una tasa BCV no positiva', () => {
    expect(() =>
      weightedOperatorCost({
        ratesBs,
        segments: { digitel: 1, movistar: 1, movilnet: 1 },
        bcvRate: 0,
      }),
    ).toThrow();
  });
});

describe('participación de Dinama (RF-7)', () => {
  it('precio menos costo de operadora del volumen (producto de 15.000 SMS a USD 458)', () => {
    const r = productShare({ priceUsd: '458', volume: 15000, operatorCostUsd: '0.017' });
    expect(r.operatorCostTotalUsd.toString()).toBe('255');
    expect(r.shareUsd.toString()).toBe('203');
  });
});
