// counted-voices.mjs: a problem or a reason that leans on how many opinions there were, or how many people.
//   countedVoices(docs)   a line for each such text of items.json and decisions-2.json
// An opinion of a made-up person is a hypothesis, so ten of them are no better a reason than one. A run still wrote "the
// opinion that nobody knows what to enter came up several times" as the problem and as the reason of a decision.
// Only the forms that count opinions or speakers are looked for. What the page makes a person do several times is a
// problem like any other, and whether a reason is a good one no pattern can tell.
const COUNT = '(?:여러|많|다수|대다수|대부분|절반|과반|반복|되풀이|거듭|잇따|잦|공통|\\d+\\s*(?:건|명|개|%|퍼센트)|\\d+\\s*번\\s*(?:나|반복|되)|(?:한|두|세|네|다섯|여섯|일곱|여덟|아홉|열)\\s*(?:건|명|개))';
const PEOPLE = '(?:(?:여러|몇|\\d+|두|세|네|다섯)\\s*명|(?:여러|몇|많은|다수의?|대다수의?|대부분의?|절반의?|과반의?|\\d+\\s*명의?|두|세|네|다섯)\\s*(?:합성\\s*)?(?:사람|사용자|이용자|참여자|응답자|페르소나|패널))';
/** The patterns, without the words that the page itself is about: on a board for complaints they mean the page. */
function patterns(onPage) {
  const words = ['의견', '지적', '불만', '언급'].filter((w) => !onPage.includes(w)), voice = `(?:${words.join('|')})`, spoke = `(?:${[...words, '말함', '말한', '말했', '꼽', '호소', '제기'].join('|')})`;
  const counted = [`${voice}(?:들)?(?:이|은|을|가|도|에서)?\\s*(?:가장\\s*|매우\\s*|특히\\s*|모두\\s*)?${COUNT}`, `(?:여러|많은|다수의?|대다수의?|대부분의?|공통된|반복된|\\d+\\s*(?:건|개|명)의?)\\s*${voice}`, `${voice}(?:의)?\\s*(?:수|빈도|비율|건수)(?:가|는|를|로|에|\\s|[.,]|$)`];
  return [...(words.length ? counted : []), `${PEOPLE}(?:들)?(?:이|은|가|도|만|에게서)?[^.\\n]{0,40}?${spoke}`, `(?:여러\\s*(?:번|차례)|반복해서?|되풀이해서?|거듭|자주|많이)\\s*${spoke}`].map((p) => new RegExp(p, 'u'));
}

/** Sentences that say the count is no reason, or that lower the confidence for having opinions alone, are right to name it. */
const ALLOWED = /(?:쓰|세|적|삼)지\s*(?:않|못)|낮춘|낮추/;
const sentences = (text) => text.split(/(?<=[.!?])\s+|\n/).filter((s) => !ALLOWED.test(s));

export function countedVoices(docs) {
  const of = (f) => docs.get(f)?.value, { items } = of('items.json'), { decisions } = of('decisions-2.json'), found = patterns((of('elements.json')?.items ?? []).map((e) => e.text ?? '').join('\n'));
  const texts = [...items.flatMap((x) => [[`${x.id} title`, x.title], ...x.problem.map((t) => [`${x.id} problem`, t]), ...x.fix.map((t) => [`${x.id} fix`, t])]),
    ...decisions.flatMap((d) => [[`${d.id} why`, d.why], [`${d.id} confidenceWhy`, d.confidenceWhy], ...d.options.map((o) => [`${d.id} 안 ${o.id}`, o.text])])];
  return texts.filter(([, text]) => sentences(text).some((s) => found.some((p) => p.test(s)))).map(([where, text]) => `의견이나 사람의 수를 근거로 쓴 글: ${where} "${text}". 몇 번 나왔는지를 빼고, 화면에서 본 것(글자, 크기, 자리, 동작)과 그래서 막히는 일을 적음`);
}
