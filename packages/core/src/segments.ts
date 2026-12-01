export type Encoding = 'gsm7' | 'ucs2';

const GSM_BASIC =
  '@£$¥èéùìòÇ\nØø\rÅåΔ_ΦΓΛΩΠΨΣΘΞÆæßÉ !"#¤%&\'()*+,-./0123456789:;<=>?¡ABCDEFGHIJKLMNOPQRSTUVWXYZÄÖÑÜ§¿abcdefghijklmnopqrstuvwxyzäöñüà';
const GSM_EXTENDED = '^{}\\[~]|€\f';

const basicSet = new Set(GSM_BASIC);
const extendedSet = new Set(GSM_EXTENDED);

export interface SegmentInfo {
  encoding: Encoding;
  /** Longitud en septetos (GSM-7, extendidos = 2) o en unidades UTF-16 (UCS-2). */
  length: number;
  segments: number;
  concatenated: boolean;
}

/**
 * Segmentos facturables de un mensaje (RF-23).
 * GSM-7: 160 (153 si es concatenado). UCS-2: 70 (67 si es concatenado).
 * Las letras con tilde (á, í, ó, ú) no existen en GSM-7, así que pasan a UCS-2.
 */
export function countSegments(text: string): SegmentInfo {
  let gsmLength = 0;
  let isGsm = true;
  for (const ch of text) {
    if (basicSet.has(ch)) gsmLength += 1;
    else if (extendedSet.has(ch)) gsmLength += 2;
    else {
      isGsm = false;
      break;
    }
  }
  if (isGsm) {
    const segments = gsmLength === 0 ? 0 : gsmLength <= 160 ? 1 : Math.ceil(gsmLength / 153);
    return { encoding: 'gsm7', length: gsmLength, segments, concatenated: segments > 1 };
  }
  const length = text.length; // unidades UTF-16: un emoji cuenta 2
  const segments = length <= 70 ? 1 : Math.ceil(length / 67);
  return { encoding: 'ucs2', length, segments, concatenated: segments > 1 };
}
