// 시험 도구: 시험이 쓰는 한글 몇 자를 CP949 바이트로 바꾼다. 값은 Python 의 cp949 코덱으로 얻었다.
// Node 에는 EUC-KR 로 쓰는 기능이 없고, 시험하는 해독기로 만들면 틀려도 서로 맞아떨어진다.
const BYTES = {
  실: "bdc7", 적: "c0fb", 한: "c7d1", 글: "b1db", 화: "c8ad", 면: "b8e9", 자: "c0da", 료: "b7e1", 제: "c1a6", 목: "b8f1",
  똠: "8c63", 방: "b9e6", 각: "b0a2", 하: "c7cf", 뷁: "94ee"
};

export function cp949(text) {
  return Buffer.concat(Array.from(text, (c) => {
    if (c < "\x80") return Buffer.from(c);
    if (!BYTES[c]) throw new Error("cp949-bytes.mjs 표에 없는 글자: " + c);
    return Buffer.from(BYTES[c], "hex");
  }));
}
