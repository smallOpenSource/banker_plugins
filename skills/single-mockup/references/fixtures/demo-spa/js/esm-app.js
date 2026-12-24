// ESM 데모: 현대 번들러 기본 출력 꼴(type="module" 단일 청크). data/items.json 을 받아 목록을 그림
const logo = new URL("../img/logo.png", import.meta.url);

function render(data) {
  const list = document.getElementById("esm-list");
  for (const item of data.items) {
    const li = document.createElement("li");
    li.textContent = `${item.id} ${item.name}`;
    list.appendChild(li);
  }
  list.dataset.count = String(data.items.length);
  const done = document.createElement("p");
  done.id = "esm-ready";
  done.textContent = "그림 완료";
  list.after(done);
}

document.getElementById("esm-logo").src = logo.href;
fetch("data/items.json").then((r) => r.json()).then(render);

export { render };
