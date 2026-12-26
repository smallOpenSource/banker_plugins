// 투명 영상을 화면에 보일 때 한 번 재생하고 끝 그림에서 멈춘다. 영상을 못 틀면 첫 그림이 끝 그림으로 녹아든다.
(() => {
  'use strict';
  if (window.EMG) return; // 스크립트를 두 번 넣은 페이지에서 한 그래픽에 둘이 붙지 않게 한다

  const READ_LIMIT = 4; // 초. 영상을 읽는 시간
  const FRAME_LIMIT = 0.7; // 초. 읽은 뒤 첫 장이 나오는 시간
  const STALL_LIMIT = 4; // 초. 영상 길이에 더해 기다리는 시간
  const LONG = 5; // 초. 저절로 이보다 오래 움직이는 것은 멈출 수 있어야 한다
  const SHOWN = 0.25; // 그래픽이 이만큼 보이거나, 보이는 부분이 창 높이의 반을 채우면 시작한다
  const VIEWS = ['emg-see-first', 'emg-see-warm', 'emg-see-film', 'emg-see-last'];
  const players = new WeakMap();

  // 투명 영상을 못 푸는 브라우저는 투명한 구석을 불투명하게 그린다
  function isOpaque(film) {
    const canvas = document.createElement('canvas');
    canvas.width = 1;
    canvas.height = 1;
    const pen = canvas.getContext('2d', { willReadFrequently: true });
    try {
      pen.drawImage(film, 0, 0, 2, 2, 0, 0, 1, 1);
      return pen.getImageData(0, 0, 1, 1).data[3] > 250;
    } catch {
      return false; // file:// 이나 다른 출처의 화소는 읽을 수 없다. 판정하지 않고 재생한다
    }
  }

  // 아래 함수들의 me 는 그래픽 하나의 상태다. 무엇이 들었는지는 create 에 있다

  function tell(me, next, reason) {
    if (next === me.state) return;
    me.state = next;
    const detail = reason ? { state: next, reason } : { state: next };
    me.el.dispatchEvent(new CustomEvent('emg:state', { bubbles: true, detail }));
  }

  function show(me, view) {
    me.el.classList.remove(...VIEWS);
    me.el.classList.add('emg-on', `emg-see-${view}`);
    getComputedStyle(me.last).opacity; // 여기서 모양을 확정해야 곧바로 이어지는 녹아들기가 생략되지 않는다
  }

  // 단추를 보인다. 긴 영상에서는 하는 일과 함께 글도 바뀐다. 단추는 그대로라 키보드 초점을 잃지 않는다
  function offer(me, stop) {
    if (!me.button) return;
    if (me.long) me.button.replaceChildren(...(stop ? [me.button.dataset.stop || '멈춤'] : me.words));
    me.button.hidden = false;
  }

  function halt(me) {
    me.turn += 1;
    me.phase = 'idle';
    clearTimeout(me.timer);
    me.seen.disconnect();
    if (me.frame) me.film.cancelVideoFrameCallback(me.frame);
    me.frame = 0;
    me.film.pause();
  }

  function limit(me, seconds) {
    clearTimeout(me.timer);
    me.allowed = seconds;
    me.timer = setTimeout(() => {
      // 가려진 탭에서는 장이 나오지 않는다. 실패로 세지 않고 다시 기다린다
      if (document.hidden) limit(me, seconds);
      else settle(me, 'fallback', 'timeout');
    }, seconds * 1000);
  }

  function settle(me, next, reason) {
    halt(me);
    const mine = me.turn;
    // 끝 그림이 풀리기 전에 바꾸면 빈 화면이 보인다. 끝 그림이 없으면 지금 그림을 그대로 둔다
    const reveal = () => {
      if (mine === me.turn && me.last.naturalWidth) show(me, 'last');
    };
    me.last.decode().then(reveal, reveal);
    offer(me, false);
    tell(me, next, reason);
  }

  function start(me) {
    halt(me);
    const { film, turn: mine } = me;
    show(me, 'first');
    if (me.long) offer(me, true);
    tell(me, 'waiting');
    if (mine !== me.turn) return; // 알림을 받은 쪽이 destroy 나 replay 를 불렀다
    if (!film.requestVideoFrameCallback) {
      settle(me, 'fallback', 'no-frame-callback');
      return;
    }
    if (film.error) {
      settle(me, 'fallback', 'error');
      return;
    }
    me.phase = 'warm';
    show(me, 'warm');
    if (film.currentTime) film.currentTime = 0;
    me.frame = film.requestVideoFrameCallback(() => onFirstFrame(me));
    limit(me, film.readyState >= 2 && !film.seeking ? FRAME_LIMIT : READ_LIMIT);
    film.play().catch((error) => {
      // 그 밖의 까닭은 error 알림과 시간 제한이 맡는다
      if (mine === me.turn && error.name === 'NotAllowedError') settle(me, 'fallback', 'blocked');
    });
  }

  function onFirstFrame(me) {
    me.frame = 0;
    if (isOpaque(me.film)) {
      settle(me, 'fallback', 'no-alpha');
      return;
    }
    me.phase = 'film';
    show(me, 'film');
    limit(me, (Number(me.el.dataset.length) || 10) + STALL_LIMIT);
    tell(me, 'playing');
  }

  function replay(me) {
    if (me.listeners.signal.aborted) return;
    if (me.film.error) me.film.load();
    start(me);
  }

  function destroy(me) {
    if (me.listeners.signal.aborted) return;
    me.listeners.abort();
    halt(me);
    if (me.last.complete && me.last.naturalWidth) show(me, 'last'); // 없으면 지금 그림을 그대로 둔다
    if (me.button) {
      offer(me, false); // 다시 붙일 때 "멈춤" 을 원래 글로 알지 않게 한다
      me.button.hidden = true;
    }
    players.delete(me.el);
  }

  // 창보다 훨씬 긴 그래픽은 25% 가 한 번에 보일 수 없다. 그래서 창을 채운 정도도 본다
  function watch(me) {
    return new IntersectionObserver((entries) => {
      const enough = (entry) => entry.isIntersecting && (entry.intersectionRatio >= SHOWN
        || entry.intersectionRect.height >= innerHeight / 2);
      if (entries.some(enough)) start(me);
    }, { threshold: Array.from({ length: 26 }, (_, i) => i / 100) });
  }

  function listen(me) {
    const { film, button } = me;
    const { signal } = me.listeners;
    const onReady = () => {
      if (me.phase === 'warm') limit(me, FRAME_LIMIT);
    };
    film.addEventListener('loadeddata', onReady, { signal });
    film.addEventListener('seeked', onReady, { signal });
    film.addEventListener('ended', () => {
      if (me.phase !== 'idle') settle(me, 'ended');
    }, { signal });
    film.addEventListener('error', () => {
      if (me.phase !== 'idle') settle(me, 'fallback', 'error');
    }, { signal });
    if (button) {
      button.addEventListener('click', () => {
        if (me.long && me.phase !== 'idle') settle(me, 'ended');
        else replay(me);
      }, { signal });
    }
    // 가려져 멈춰 있던 시간은 세지 않는다. 돌아오면 지금 단계의 제한을 처음부터 잰다
    document.addEventListener('visibilitychange', () => {
      if (!document.hidden && me.phase !== 'idle') limit(me, me.allowed);
    }, { signal });
  }

  function create(el) {
    const button = el.querySelector('.emg-replay');
    const me = {
      el,
      film: el.querySelector('video'),
      last: el.querySelector('.emg-last'),
      button,
      words: button ? [...button.childNodes] : [], // 단추에 적혀 있던 글이나 그림
      long: Number(el.dataset.length) > LONG,
      listeners: new AbortController(),
      state: '',
      phase: 'idle', // idle, warm(첫 장을 기다림), film(영상이 보임)
      turn: 0, // 늦게 온 약속(promise)이 다음 재생을 건드리지 않게 하는 번호
      timer: 0,
      allowed: 0, // 지금 단계의 시간 제한(초)
      frame: 0,
    };
    el.classList.toggle('emg-long', me.long);
    me.seen = watch(me);
    listen(me);
    // 스크립트가 늦어 CSS 가 이미 끝 그림을 보였으면 되돌아가지 않는다
    const late = !el.classList.contains('emg-on') && Number(getComputedStyle(me.last).opacity) > 0;
    // 움직임 줄이기를 켠 사람에게는 저절로 틀지 않는다. 단추를 누르면 튼다
    const still = el.dataset.reduced !== 'play'
      && matchMedia('(prefers-reduced-motion: reduce)').matches;
    const player = {
      replay: () => replay(me),
      destroy: () => destroy(me),
      get state() {
        return me.state;
      },
    };
    players.set(el, player);
    if (late || still) {
      settle(me, 'ended');
    } else {
      show(me, 'first');
      me.seen.observe(el);
      tell(me, 'waiting');
    }
    return player;
  }

  function mount(el) {
    return players.get(el) || create(el);
  }

  window.EMG = { mount };
  document.querySelectorAll('[data-emg]').forEach((el) => {
    try {
      mount(el);
    } catch (error) {
      console.error('EMG', el, error); // 하나가 깨져도 나머지는 붙인다
    }
  });
})();
