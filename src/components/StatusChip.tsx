import { STATUS_LABEL } from "./labels.ts";

export function StatusChip({ status, text }: { status: string; text?: string }) {
  return <span className={`chip ${status}`}>{text ?? STATUS_LABEL[status] ?? status}</span>;
}
