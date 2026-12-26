/**
 * Recognises turns where the owner forbids or requires something, in English and Vietnamese.
 *
 * A false match only keeps one extra turn, a miss loses an instruction, so the
 * list leans towards matching.
 */

const PHRASES = [
  "never",
  "must",
  "always",
  "do not",
  "(?<!\\b(?:i|we|they|you) )don'?t",
  "(?<!\\b(?:i|we|they) )can(?:'t|not)",
  "only use",
  "not allowed",
  "forbidden",
  "prohibited",
  "required",
  "không được",
  "không bao giờ",
  "đừng",
  "cấm",
  "tuyệt đối",
  "bắt buộc",
  "luôn luôn",
  "chỉ (?:được|dùng)",
  "(?<!(?:có|không|bên|tay|vừa) )phải(?! (?:không|chăng))",
  // "Không push": an order when it opens the clause, unlike "không sao" or "không cần".
  "(?<=(?:^|\\n|[^\\p{L}\\p{N}\\s]) ?)không (?!(?:sao|biết|có|cần|hiểu|thể|cảm|đâu|ạ|nhé)(?!\\p{L}))\\p{L}+",
  "khong duoc",
  "khong bao gio",
  "tuyet doi",
  "bat buoc",
];

const OWNER_CONSTRAINT = new RegExp(`(?<![\\p{L}\\p{N}_])(?:${PHRASES.join("|")})(?![\\p{L}\\p{N}_])`, "u");

export function statesOwnerConstraint(text: string): boolean {
  const normalized = text
    .normalize("NFC")
    .toLowerCase()
    .replace(/[\u2018\u2019]/g, "'")
    .replace(/[^\S\n]+/g, " ")
    .replace(/ ?\n[ \n]*/g, "\n");
  return OWNER_CONSTRAINT.test(normalized);
}
