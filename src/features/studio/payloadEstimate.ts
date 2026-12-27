import { compressPayload } from "@/core/shared/compress";

const UTF8 = new TextEncoder();

const SAMPLE_URL = "https://cosmac.dev/items/a49f2c8e";
const SAMPLE_TRACKED_URL =
  "https://www.example.com/catalog/item?id=8f91c2a7&ref=newsletter&campaign=winter";
const SAMPLE_VCARD =
  "BEGIN:VCARD\nVERSION:3.0\nFN:Aarav Mehta\nORG:COSMAC Studio\nTEL:+91-9876543210\nEMAIL:aarav@example.com\nURL:https://cosmac.dev/\nEND:VCARD";
const SAMPLE_JSON =
  '{"id":"ORD-4821","sku":"CSM-HEX-08","status":"shipped","paid":true,"priority":false,"note":"Handle with care and verify seal"}';
const SAMPLE_PROSE =
  "The quick brown fox jumps over the lazy dog while testing optical matrix capacity with mixed dictionary phrases and realistic English text from the specification document.";

function rawPayloadKind(bytes: number): string {
  if (bytes < 48) return "short link";
  if (bytes < 110) return "Wi-Fi login or link";
  if (bytes < 220) return "basic contact card";
  if (bytes < 480) return "event ticket or note";
  if (bytes < 1000) return "short message or bio";
  return "long note or article";
}

function compressedPayloadKind(chars: number): string {
  if (chars < 48) return "longer link or ID";
  if (chars < 110) return "web link + extra details";
  if (chars < 220) return "full contact card";
  if (chars < 480) return "receipt or full address";
  if (chars < 1000) return "multi-line note or menu";
  return "multi-paragraph page";
}

export interface PayloadEstimate {
  readonly rawChars: number;
  readonly rawKind: string;
  readonly compressedChars: number | null;
  readonly compressedKind: string | null;
}

export function describePayload(bytes: number): PayloadEstimate {
  let sample: string;

  if (bytes < 48) {
    sample = SAMPLE_URL;
  } else if (bytes < 110) {
    sample = SAMPLE_TRACKED_URL;
  } else if (bytes < 220) {
    sample = SAMPLE_VCARD;
  } else if (bytes < 480) {
    sample = SAMPLE_JSON;
  } else {
    sample = SAMPLE_PROSE;
  }

  const encoded = UTF8.encode(sample);
  const { data, compressed } = compressPayload(encoded);
  const compressedChars =
    bytes > 0 && compressed && data.length > 0 && data.length < encoded.length
      ? Math.floor((bytes * encoded.length) / data.length)
      : null;

  const rawKind = rawPayloadKind(bytes);
  const compressedKind =
    compressedChars !== null
      ? `+${Math.round(((compressedChars - bytes) / bytes) * 100)}% · ${compressedPayloadKind(compressedChars)}`
      : null;

  return {
    rawChars: bytes,
    rawKind,
    compressedChars,
    compressedKind,
  };
}
