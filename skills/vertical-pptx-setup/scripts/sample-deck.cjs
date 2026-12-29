// 표본 덱 하나를 pptxgenjs 로 만들고 판을 찍는다. setup-check.sh 와 setup-check.ps1 이 부른다.
// 쓰기: node sample-deck.cjs <새 pptx 경로> <node_modules 폴더>...   종료 3 은 깔려 있지 않음
const { existsSync, readFileSync } = require("fs");
const { join } = require("path");

const [out, ...roots] = process.argv.slice(2);
const at = roots.map((r) => join(r, "pptxgenjs")).find((d) => existsSync(join(d, "package.json")));
if (!at) {
  console.log(`pptxgenjs not found in ${roots.join(", ")}`);
  process.exitCode = 3;
} else {
  // exports 가 package.json 을 막아 require 대신 파일로 읽음
  console.log(`pptxgenjs ${JSON.parse(readFileSync(join(at, "package.json"), "utf8")).version}`);
  const Deck = require(at), deck = new Deck();
  deck.addSlide().addText("ok", { x: 1, y: 1, w: 3, h: 1 });
  deck.writeFile({ fileName: out }).catch((e) => { console.log(`error: ${e.message}`); process.exitCode = 1; });
}
