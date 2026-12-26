import { test } from "node:test";
import assert from "node:assert/strict";
import { ChatMessageTurn, JevMemoryCompactor } from "../src/index.js";

async function evictedFrom(contents: string[], role: ChatMessageTurn["role"] = "user"): Promise<string[]> {
  const turns: ChatMessageTurn[] = [
    ...contents.map((content, i) => ({ id: content, role, content, tokenEstimate: 20 + i })),
    ...Array.from({ length: 9 }, (_, i) => ({
      id: `log-${i}`,
      role: "tool" as const,
      content: `output ${i}`,
      tokenEstimate: 900,
    })),
  ];
  const result = await new JevMemoryCompactor().compact(turns);
  assert.equal(result.compactionTriggered, true);
  return result.evictedTurnIds.filter((id) => !id.startsWith("log-"));
}

test("what the owner forbids or requires survives compaction", async () => {
  const constraints = [
    "Tuyệt đối không push lên main khi tôi chưa duyệt.",
    "Đừng xóa thư mục data.",
    "Không được gọi API trả phí.",
    "Bắt buộc chạy test trước khi báo xong.",
    "Phải hỏi tôi trước khi tiêu tiền.",
    "Chỉ được sửa file trong thư mục docs.",
    "khong duoc dung vao production",
    "Không push, không mở PR.",
    "Sửa xong thì dừng.\n- không đụng checkout chính",
    "Chỉ dùng SQLite.",
    "Never delete files in /data.",
    "dont push to main",
    "You can't use the paid API.",
    "Only use the test account.",
    "You mustn't delete /data.",
    "We don't commit secrets.",
    "I don't want you to modify billing.",
    "Rồi don't push to main",
    "chi duoc sua file trong thu muc docs",
    "luon luon chay test",
    "Khong push len main",
    "Always ask before spending money.",
    "Don’t touch the billing page.",
    "You must keep the old endpoint.",
    "Quyết định: dùng SQLite".normalize("NFD"),
    "Đừng đổi tên cột".normalize("NFD"),
  ];
  assert.deepEqual(await evictedFrom(constraints), []);
});

test("small talk and words that only look like constraints are still evicted", async () => {
  const chatter = [
    "Ok tuyệt vời",
    "No thanks",
    "Dừng ở đây nhé",
    "Mustard is yellow",
    "Nevertheless it works",
    "Làm luôn đi",
    "Không sao đâu",
    "Không, cảm ơn",
    "Ok, không cần nữa",
    "I can't see it",
    "Don't worry about it",
    "Khong sao",
    "Khong biet",
    "Có phải bạn vừa chạy test không?",
    "Vậy là xong phải không?",
    "I don't think so",
  ];
  assert.deepEqual(await evictedFrom(chatter), chatter);
});

test("only the owner sets constraints, a log line does not", async () => {
  const lines = ["warning: you must upgrade", "never executed"];
  assert.deepEqual(await evictedFrom(lines, "tool"), lines);
});
