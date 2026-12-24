// 데모 앱: 시험용 경로를 모두 한곳에서 호출한다.
(function () {
  var s = document.currentScript; // 별칭 꼴(extra.js 주소 계산에 씀)
  // 로그는 응답마다 정해진 칸에 씀. 병렬 응답이 도착하는 순서와 상관없이 같은 화면이 되게 함
  var SLOTS = ["seed", "extra", "items1", "item1", "items2", "unrecorded", "post", "config",
    "status#1", "status#2", "status#3", "status#4"];
  var lines = {};
  var log = function (key, m) {
    lines[key] = m;
    var el = document.getElementById("log");
    var rest = Object.keys(lines).filter(function (k) { return SLOTS.indexOf(k) < 0; });
    if (el) el.textContent = SLOTS.map(function (k) { return k + " " + (k in lines ? lines[k] : "대기"); })
      .concat(rest.map(function (k) { return k + " " + lines[k]; })).join("\n") + "\n";
  };
  var RISKY = "<!-- 주의 닫지 않는 주석 <script 글자";

  // 그림(currentScript 꼴)
  var logoUrl = new URL("../img/logo.png", document.currentScript.src);
  var logo = document.getElementById("logo");
  if (logo) logo.src = logoUrl.href;

  // 동적 script(currentScript.src 기준)
  var extra = document.createElement("script");
  extra.src = new URL("data/extra.js", s.src).href;
  extra.onload = function () { log("extra", "로드 " + JSON.stringify(window.DEMO_EXTRA)); };
  document.head.appendChild(extra);

  // style 속성
  var hero = document.getElementById("hero");
  if (hero) hero.style.backgroundImage = "url(img/logo.png)";

  // 인라인 JSON
  var seedEl = document.getElementById("seed");
  var seed = seedEl ? JSON.parse(seedEl.textContent) : null;
  log("seed", (seed && seed.note) + " / " + RISKY.length);

  function getJson(url) { return fetch(url).then(function (r) { return r.text(); }); }

  function calls() {
    getJson("/api/items?sort=name&page=1").then(function (t) { log("items1", t); });
    getJson("/api/items/1").then(function (t) { log("item1", t); });
    getJson("/api/items?page=2&sort=name").then(function (t) { log("items2", t); });
    getJson("/api/unrecorded").then(function (t) { log("unrecorded", t); }, function (e) { log("unrecorded", "실패 " + e); });
    fetch("/api/items", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ name: "gamma" }) })
      .then(function (r) { return r.text(); }).then(function (t) { log("post", t); });
    fetch("/api/items/1/avatar").then(function (r) { return r.blob(); }).then(function (b) {
      var av = document.getElementById("avatar");
      if (av) av.src = URL.createObjectURL(b);
    });
    var xhr = new XMLHttpRequest();
    xhr.open("GET", "/api/config");
    xhr.onload = function () { log("config", xhr.responseText); };
    xhr.send();
  }

  // 폴링 4회
  var polls = 0;
  function poll() {
    getJson("/api/status").then(function (t) { log("status#" + (++polls), t); if (polls < 4) setTimeout(poll, 50); });
  }

  // 소켓, 이벤트 소스, 비콘
  function sockets() {
    try { new WebSocket("wss://demo.example.test/socket"); } catch (e) { log("ws", String(e)); }
    try { new EventSource("/api/events"); } catch (e) { log("sse", String(e)); }
    try { navigator.sendBeacon("/api/beacon", "ping"); } catch (e) { log("beacon", String(e)); }
  }

  // 해시 라우팅
  function route() {
    var h = location.hash || "#/";
    var name = h.indexOf("#/detail/") === 0 ? "detail" : h === "#/list" ? "list" : "home";
    Array.prototype.forEach.call(document.querySelectorAll(".route"), function (el) {
      el.style.display = el.getAttribute("data-route") === name ? "block" : "none";
    });
  }
  window.addEventListener("hashchange", route);
  route();

  // 앱의 replaceState
  history.replaceState(null, "", location.pathname + location.search + location.hash);

  // 페이지 이동 단추
  function on(id, fn) { var el = document.getElementById(id); if (el) el.addEventListener("click", fn); }
  on("open-page", function () { window.open(new URL("sub/page.html", document.baseURI).href); });
  on("open-blank", function () { var w = window.open("about:blank"); if (w) w.location.replace("sub/page.html"); });
  on("go-about", function () { location.href = "about.html"; });

  calls();
  poll();
  sockets();
})();
