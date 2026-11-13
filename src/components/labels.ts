export const STATUS_LABEL: Record<string, string> = {
  current: "Current",
  due_soon: "Due soon",
  overdue: "Overdue",
  demo: "Demo data",
  none: "Not recorded",
  gap: "Not covered",
  replaced: "Replaced"
};

export const PEST_LABEL: Record<string, string> = {
  heartworm: "Heartworm",
  intestinalWorms: "Intestinal worms",
  tapeworms: "Tapeworms",
  fleaEggsLarvae: "Flea eggs & larvae",
  adultFleas: "Adult fleas",
  ticks: "Ticks"
};

export const SEX_LABEL: Record<string, string> = {
  intact_male: "Intact male",
  intact_female: "Intact female",
  neutered_male: "Neutered male",
  spayed_female: "Spayed female",
  unknown: "Unknown"
};

export function fmtDate(iso: string): string {
  const [y, m, d] = iso.split("-");
  return `${m}/${d}/${y.slice(2)}`;
}

export function ageFrom(dob: string, today: string): string {
  const [y1, m1, d1] = dob.split("-").map(Number);
  const [y2, m2, d2] = today.split("-").map(Number);
  let months = (y2 - y1) * 12 + (m2 - m1) - (d2 < d1 ? 1 : 0);
  const years = Math.floor(months / 12);
  months -= years * 12;
  return months ? `${years} yr ${months} mo` : `${years} yr`;
}
